import { describe, expect, it } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeQuietly, evidencePolicy, scanSite } from "../src/scanner/scanner.js";
import type { Finding } from "../src/types.js";
import { buildReportModel } from "../src/report/model.js";
import { renderMarkdown } from "../src/report/markdown.js";

/**
 * Two bugs a real storefront found that the fixtures never could.
 *
 * 1. Contrast was measured against an invented background: the walk up the tree
 *    only looked for a CSS colour or background-image, so white text over a
 *    photograph came out as white on white at 1:1 — 57 of 73 findings on one
 *    real homepage, every one of them disproved by the screenshot beside it.
 * 2. Teardown could lose a finished run: on a heavy page `close()` rejected or
 *    hung, and the process exited with no report.
 */

describe("contrast over a background it cannot measure", () => {
  it("does not invent a ratio, reports the element as not measured, and still catches the real one", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-image-bg-"));
    const scan = await scanSite({ target: "fixtures/image-hero", outDir, maxPages: 1 });
    const model = buildReportModel({
      scan,
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir,
    });

    const contrast = scan.findings.filter((finding) => finding.ruleId === "contrast-below-minimum");

    // The heading sits over a photograph. Nothing is claimed about it.
    expect(contrast.filter((finding) => finding.selector.includes("h1"))).toHaveLength(0);

    // A label whose picture is a sibling, with a transparent chain of its own:
    // the shape that used to come out as white on white.
    expect(contrast.filter((finding) => finding.selector.includes("tile-label"))).toHaveLength(0);

    // White on white, with no image anywhere behind it, is still a measured failure.
    const flat = contrast.find((finding) => finding.selector.includes("p"));
    expect(flat).toBeDefined();
    expect(flat?.evidence.join(" ")).toContain("1:1");
    expect(flat?.evidence.join(" ")).toContain("rgb(255, 255, 255)");

    // Grey on white at 16px is 5.3:1, so it must not be flagged either.
    expect(contrast.some((finding) => finding.evidence.join(" ").includes("#6b6b6b"))).toBe(false);
  });

  it("lists what it could not measure, with the reason, and keeps it out of the failures", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-image-bg-"));
    const scan = await scanSite({ target: "fixtures/image-hero", outDir, maxPages: 1 });
    const model = buildReportModel({
      scan,
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir,
    });

    expect(model.unmeasurable.total).toBeGreaterThan(0);
    expect(model.unmeasurable.reasons.map((entry) => entry.reason).join(" ")).toContain("image paints behind it");
    // Counted as unmeasured, which is why it is absent from the findings above.
    expect(model.unmeasurable.total).toBeGreaterThan(0);
    const hero = model.unmeasurable.samples.find((sample) => sample.selector.includes("h1"));
    expect(hero).toBeDefined();
    expect(hero?.text).toContain("Text over a photograph");

    // Not a failure, so not in the count the score is built from.
    const heroFindings = model.findings.filter((finding) => finding.selector.includes("h1"));
    expect(heroFindings).toHaveLength(0);
    expect(model.score.totalFailures).toBe(model.findings.length);

    const markdown = renderMarkdown(model);
    expect(markdown).toContain("## Not measured");
    expect(markdown).toContain("not counted as failures and not scored");
    expect(markdown).toContain("image paints behind it");
  });

  it("writes findings.json even though the run is torn down afterwards", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-image-bg-"));
    await scanSite({ target: "fixtures/image-hero", outDir, maxPages: 1 });
    const written = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as { pages: unknown[] };
    expect(written.pages.length).toBe(1);
  });
});

describe("teardown", () => {
  it("swallows a close that rejects, which is what a heavy page does", async () => {
    await expect(
      closeQuietly({
        close: async () => {
          throw new Error("browserContext.close: Target page, context or browser has been closed");
        },
      }),
    ).resolves.toBeUndefined();
  });

  it("does not wait forever for a close that never resolves", async () => {
    const started = Date.now();
    await closeQuietly({ close: () => new Promise<void>(() => undefined) }, 60);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("copes with nothing to close", async () => {
    await expect(closeQuietly(undefined)).resolves.toBeUndefined();
  });
});

describe("text a shopper cannot see", () => {
  it("ignores a drawer parked off-screen and a popup faded to nothing", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-overlay-"));
    const scan = await scanSite({ target: "fixtures/image-hero", outDir, maxPages: 1 });

    const flagged = scan.findings.filter(
      (finding) => finding.selector.includes("cart-drawer") || finding.selector.includes("newsletter-popup"),
    );
    expect(flagged).toHaveLength(0);
    expect(scan.findings.some((finding) => finding.ruleId === "contrast-below-minimum")).toBe(true);
  });

  it("ships no contrast finding without a screenshot of the element", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-overlay-"));
    const scan = await scanSite({ target: "fixtures/image-hero", outDir, maxPages: 1 });
    const contrast = scan.findings.filter((finding) => finding.ruleId === "contrast-below-minimum");
    expect(contrast.length).toBeGreaterThan(0);
    for (const finding of contrast) {
      expect(finding.screenshot, `contrast finding on ${finding.selector} has no screenshot`).toBeTruthy();
    }
  });
});

describe("evidence policy for contrast", () => {
  const finding: Finding = {
    id: "contrast-x",
    auditorId: "color-contrast",
    ruleId: "contrast-below-minimum",
    title: "Text contrast is below the WCAG 2.2 AA minimum",
    criterion: "1.4.3",
    level: "AA",
    impact: "serious",
    selector: "#x",
    html: '"Some text"',
    evidence: ["measured contrast 1:1, required 4.5:1"],
    fixHint: "Darken the text",
  };

  it("turns a contrast finding with no screenshot into an unmeasured note", () => {
    const decided = evidencePolicy(finding, false, "evidence/x.png");
    expect(decided.finding).toBeUndefined();
    expect(decided.unmeasured?.selector).toBe("#x");
    expect(decided.unmeasured?.text).toBe("Some text");
    expect(decided.unmeasured?.reason).toContain("no evidence screenshot");
  });

  it("keeps the finding when the screenshot was captured", () => {
    const decided = evidencePolicy(finding, true, "evidence/x.png");
    expect(decided.unmeasured).toBeUndefined();
    expect(decided.finding?.screenshot).toBe("evidence/x.png");
  });

  it("leaves other rules alone when their crop fails, because their evidence is the measurement", () => {
    const other = { ...finding, ruleId: "img-missing-alt", auditorId: "image-alt", criterion: "1.1.1" };
    const decided = evidencePolicy(other, false, "evidence/y.png");
    expect(decided.unmeasured).toBeUndefined();
    expect(decided.finding?.selector).toBe("#x");
  });
});
