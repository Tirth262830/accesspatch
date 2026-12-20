import { describe, expect, it } from "vitest";
import { copyFile, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { assertNoClaims, findClaimViolations, DISCLAIMER } from "../src/report/claims.js";
import { scorePage, scoreSite, IMPACT_WEIGHT, ZERO_AT_PENALTY } from "../src/report/score.js";
import { dedupeFindings } from "../src/report/dedupe.js";
import { buildReportModel } from "../src/report/model.js";
import { renderMarkdown } from "../src/report/markdown.js";
import { renderHtml } from "../src/report/html.js";
import { writePatches } from "../src/report/patches.js";
import type { Finding, PageSnapshot, ScanResult } from "../src/types.js";

const emptySnapshot: PageSnapshot = {
  url: "https://example.test/",
  title: "Example store",
  lang: "en",
  headings: [],
  focusables: [],
  texts: [],
  controls: [],
  images: [],
  viewport: { width: 1280, height: 900 },
};

function finding(partial: Partial<Finding> & { ruleId: string; criterion: string }): Finding {
  return {
    id: `${partial.ruleId}-${partial.selector ?? "#x"}`,
    auditorId: partial.auditorId ?? "image-alt",
    ruleId: partial.ruleId,
    title: partial.title ?? "Image has no alt attribute",
    criterion: partial.criterion,
    level: "A",
    impact: partial.impact ?? "critical",
    selector: partial.selector ?? "#x",
    html: "<img src=\"a.png\">",
    evidence: ["no alt attribute"],
    fixHint: "Add alt text",
    screenshot: partial.screenshot,
  };
}

function scanResult(findings: Finding[], screenshot?: string): ScanResult {
  return {
    entryUrl: "https://example.test/",
    pages: [{ url: "https://example.test/", title: "Example store", snapshot: emptySnapshot, findings, errors: [], fullScreenshot: screenshot }],
    findings,
    errors: [],
    startedAt: new Date().toISOString(),
    durationMs: 1234,
    toolVersion: "0.1.0",
    options: { maxPages: 1, concurrency: 1, fixer: "fake" },
  };
}

describe("the product rule: sell the fix, never the certificate", () => {
  it("blocks a compliance claim", () => {
    expect(() => assertNoClaims("This store is now WCAG 2.2 AA compliant.")).toThrow(/must never use/);
    expect(() => assertNoClaims("The site is ADA compliant after our fixes.")).toThrow();
    expect(() => assertNoClaims("We guarantee compliance.")).toThrow();
    expect(() => assertNoClaims("An accessibility certificate is included.")).toThrow();
  });

  it("blocks calling the product an overlay", () => {
    expect(findClaimViolations("Our accessibility overlay fixes everything.")).toHaveLength(1);
  });

  it("allows the negated forms the report actually uses", () => {
    expect(findClaimViolations(DISCLAIMER)).toEqual([]);
    expect(findClaimViolations("This is not an overlay, and it does not claim compliance.")).toEqual([]);
    expect(findClaimViolations("Not a statement that any page is accessible.")).toEqual([]);
  });

  it("stops a report that would carry a claim, wherever the words came from", () => {
    const findings = [finding({ ruleId: "img-missing-alt", criterion: "1.1.1", title: "Site is WCAG 2.2 AA compliant" })];
    const model = buildReportModel({
      scan: scanResult(findings),
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir: "/tmp",
    });
    expect(() => assertNoClaims(renderMarkdown(model))).toThrow(/must never use/);
  });
});

describe("score", () => {
  it("weights each impact level and caps at zero", () => {
    expect(IMPACT_WEIGHT.critical).toBeGreaterThan(IMPACT_WEIGHT.serious);
    expect(IMPACT_WEIGHT.serious).toBeGreaterThan(IMPACT_WEIGHT.moderate);
    expect(IMPACT_WEIGHT.moderate).toBeGreaterThan(IMPACT_WEIGHT.minor);
  });

  it("counts a rule once per page however many elements fail it", () => {
    const many = Array.from({ length: 20 }, (_, i) => finding({ ruleId: "img-missing-alt", criterion: "1.1.1", selector: `#img-${i}` }));
    const one = [finding({ ruleId: "img-missing-alt", criterion: "1.1.1" })];
    expect(scorePage({ url: "u", title: "t", findings: many }).score).toBe(scorePage({ url: "u", title: "t", findings: one }).score);
    expect(scorePage({ url: "u", title: "t", findings: one }).failures).toBe(1);
    expect(scorePage({ url: "u", title: "t", findings: many }).failures).toBe(20);
  });

  it("reaches zero at the documented penalty", () => {
    const heavy = Array.from({ length: 12 }, (_, i) => finding({ ruleId: `rule-${i}`, criterion: "1.1.1" }));
    expect(scorePage({ url: "u", title: "t", findings: heavy }).score).toBe(0);
    expect(ZERO_AT_PENALTY).toBeGreaterThan(0);
  });

  it("is 100 for a page with nothing found", () => {
    expect(scorePage({ url: "u", title: "t", findings: [] }).score).toBe(100);
    expect(scoreSite([]).site).toBe(100);
  });
});

describe("dedupe", () => {
  it("collapses two engines reporting the same element and criterion", () => {
    const axe = finding({ ruleId: "axe:image-alt", criterion: "1.1.1", auditorId: "axe" });
    const mine = finding({ ruleId: "img-missing-alt", criterion: "1.1.1", auditorId: "image-alt" });
    const { findings, collapsed } = dedupeFindings([axe, mine]);
    expect(findings).toHaveLength(1);
    expect(collapsed).toBe(1);
    // The purpose-built check wins the wording, and records the corroboration.
    expect(findings[0].auditorId).toBe("image-alt");
    expect(findings[0].alsoReportedBy).toContain("axe");
  });

  it("keeps findings that share a selector but fail different criteria", () => {
    const a = finding({ ruleId: "r1", criterion: "1.1.1" });
    const b = finding({ ruleId: "r2", criterion: "4.1.2" });
    expect(dedupeFindings([a, b]).findings).toHaveLength(2);
  });
});

describe("report rendering", () => {
  it("renders a self-contained HTML file with the screenshot embedded", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-report-"));
    await mkdir(join(outDir, "evidence"), { recursive: true });
    await copyFile(resolve(process.cwd(), "fixtures/broken-store/images/hero.png"), join(outDir, "evidence", "shot.png"));

    const findings = [finding({ ruleId: "img-missing-alt", criterion: "1.1.1", screenshot: "evidence/shot.png" })];
    const model = buildReportModel({
      scan: scanResult(findings, "evidence/shot.png"),
      proposals: [],
      fixer: { name: "fake", requiresModel: false, available: true, detail: "deterministic" },
      outDir,
    });
    const html = renderHtml(model, outDir);

    expect(html).toContain("data:image/png;base64,");
    expect(html).not.toMatch(/src="https?:\/\//);
    expect(html).not.toMatch(/<link[^>]+href="https?:\/\//);
    expect(html).toContain("<!doctype html>");
    expect(html).toContain(DISCLAIMER);
    expect(assertNoClaims(html)).toBeUndefined();
  });

  it("groups failures by WCAG criterion and states the method", () => {
    const findings = [
      finding({ ruleId: "img-missing-alt", criterion: "1.1.1" }),
      finding({ ruleId: "contrast-below-minimum", criterion: "1.4.3", auditorId: "color-contrast", impact: "serious" }),
    ];
    const model = buildReportModel({
      scan: scanResult(findings),
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir: "/tmp",
    });
    const md = renderMarkdown(model);
    expect(md).toContain("### 1.1.1 Non-text Content");
    expect(md).toContain("### 1.4.3 Contrast (Minimum)");
    expect(md).toContain("not a compliance score");
    expect(md).toContain("## What automated checking cannot catch");
    expect(md).toContain("## What this is not");
  });

  it("says plainly when nothing was found, without claiming the site is fine", () => {
    const model = buildReportModel({
      scan: scanResult([]),
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir: "/tmp",
    });
    const md = renderMarkdown(model);
    expect(md).toContain("No failures were found by these checks on these pages");
    expect(md).toContain("not a statement that the site is accessible");
    expect(assertNoClaims(md)).toBeUndefined();
  });
});

describe("patches", () => {
  it("writes a patch file and an apply instruction", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-patches-"));
    const written = await writePatches(outDir, [
      {
        id: "p1",
        fixerId: "fake",
        status: "proposed",
        summary: "two fixes",
        files: ["index.html"],
        diff: "diff --git a/index.html b/index.html\n--- a/index.html\n+++ b/index.html\n@@ -1 +1 @@\n-a\n+b\n",
        notes: [],
      },
    ]);
    expect(written.files).toEqual(["patches/0001-fake.patch"]);
    expect(written.combined).toBe("patches/all.patch");
    const readme = await readFile(join(outDir, "patches", "README.md"), "utf8");
    expect(readme).toContain("git apply");
  });
});
