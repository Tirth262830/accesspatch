import { describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { scanSite } from "../src/scanner/scanner.js";
import { CRITERIA } from "../src/wcag.js";
import type { ScanResult } from "../src/types.js";

const BROKEN = resolve(process.cwd(), "fixtures/broken-store");
const CLEAN = resolve(process.cwd(), "fixtures/clean-store");

async function scanWithDir(target: string, maxPages = 3): Promise<{ result: ScanResult; outDir: string }> {
  const outDir = await mkdtemp(join(tmpdir(), "accesspatch-test-"));
  const result = await scanSite({ target, outDir, maxPages, concurrency: 3 });
  return { result, outDir };
}

async function scan(target: string, maxPages = 3): Promise<ScanResult> {
  return (await scanWithDir(target, maxPages)).result;
}

function rules(result: ScanResult): Set<string> {
  return new Set(result.findings.map((f) => f.ruleId));
}

function criteria(result: ScanResult): Set<string> {
  return new Set(result.findings.map((f) => f.criterion));
}

describe("deliberately broken store fixture", () => {
  let result: ScanResult;

  it("scans the entry page and two more pages", async () => {
    result = await scan(BROKEN);
    expect(result.pages.length).toBe(3);
    expect(result.pages.every((p) => p.findings.length >= 0)).toBe(true);
  }, 120_000);

  it("finds the known set of failing criteria", async () => {
    const found = criteria(result);
    // Each of these is planted in the fixture on purpose.
    for (const expected of ["1.1.1", "1.4.3", "2.4.3", "2.4.4", "2.4.7", "3.1.1", "3.3.2", "4.1.2"]) {
      expect(found, `expected a failure of WCAG ${expected}`).toContain(expected);
    }
  });

  it("finds them with the checks that own them", async () => {
    const found = rules(result);
    expect(found).toContain("img-missing-alt"); // image with no alt attribute
    expect(found).toContain("img-alt-is-filename"); // alt="shirt.png"
    expect(found).toContain("contrast-below-minimum"); // #999 on white
    expect(found).toContain("control-placeholder-only"); // search input
    expect(found).toContain("control-no-name"); // quantity input
    expect(found).toContain("control-empty-name"); // icon-only cart link
    expect(found).toContain("positive-tabindex"); // tabindex="1"
    expect(found).toContain("focus-not-visible"); // outline: none
    expect(found).toContain("link-ambiguous-text"); // two "Read more" links
    expect(found).toContain("axe:html-has-lang"); // <html> with no lang
  });

  it("gives every finding a selector, evidence and a screenshot", async () => {
    for (const finding of result.findings) {
      expect(finding.selector.length, `${finding.ruleId} selector`).toBeGreaterThan(0);
      expect(finding.html.length, `${finding.ruleId} html`).toBeGreaterThan(0);
      expect(finding.evidence.length, `${finding.ruleId} evidence`).toBeGreaterThan(0);
      expect(finding.fixHint.length, `${finding.ruleId} fix hint`).toBeGreaterThan(0);
      expect(finding.screenshot, `${finding.ruleId} screenshot`).toMatch(/^evidence\/.+\.png$/);
      expect(CRITERIA[finding.criterion], `${finding.ruleId} cites a real criterion`).toBeDefined();
    }
  });

  it("wrote real screenshot files to disk", async () => {
    const { statSync } = await import("node:fs");
    const { result: fresh, outDir } = await scanWithDir(BROKEN, 1);
    const shot = fresh.findings.find((f) => f.screenshot);
    expect(shot?.screenshot).toBeDefined();
    const file = join(outDir, shot!.screenshot!);
    expect(statSync(file).size, "screenshot should be a real PNG").toBeGreaterThan(500);
    expect(fresh.pages[0].fullScreenshot).toMatch(/^evidence\/page-1-/);
    expect(statSync(join(outDir, fresh.pages[0].fullScreenshot!)).size).toBeGreaterThan(1000);
  }, 120_000);
});

describe("clean store fixture", () => {
  it("produces no findings at all", async () => {
    const result = await scan(CLEAN, 2);
    const summary = result.findings.map((f) => `${f.auditorId}/${f.ruleId} on ${f.selector}`).join("\n");
    expect(result.pages.length).toBeGreaterThan(0);
    expect(summary, "a clean page must not produce findings").toBe("");
    expect(result.errors).toEqual([]);
  }, 120_000);
});

describe("determinism", () => {
  it("gives the same findings twice on the same page", async () => {
    const first = await scan(BROKEN, 1);
    const second = await scan(BROKEN, 1);
    const ids = (r: ScanResult) => r.findings.map((f) => f.id).sort();
    expect(ids(second)).toEqual(ids(first));
  }, 120_000);
});
