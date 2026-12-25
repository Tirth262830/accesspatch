import { describe, expect, it } from "vitest";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeQuietly, evidencePolicy, scanSite } from "../src/scanner/scanner.js";
import { decodePng, type RgbaImage } from "../src/scanner/png.js";
import { samplePixels, validateContrast } from "../src/scanner/pixel-contrast.js";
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

describe("the screenshot decides the contrast claim", () => {
  it("withdraws a white-on-white claim the picture disproves, and keeps the real one", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-pixels-"));
    const scan = await scanSite({ target: "fixtures/contrast-pixels", outDir, maxPages: 1 });
    const contrast = scan.findings.filter((finding) => finding.ruleId === "contrast-below-minimum");

    // The styles really do say white on white here: the plate is opaque white and
    // the picture is painted by a pseudo-element the walk cannot see. So the
    // finding below is withdrawn by the screenshot, not skipped before it.
    const styles = scan.pages[0].snapshot.texts.find((text) => text.selector === "#dark-caption");
    expect(styles?.backgroundMeasurable).toBe(true);
    expect(styles?.color).toBe("rgb(255, 255, 255)");
    expect(styles?.backgroundColor).toBe("rgb(255, 255, 255)");

    // The crop shows white on #111, so the white-on-white claim is withdrawn.
    expect(contrast.filter((finding) => finding.selector.includes("dark-caption"))).toHaveLength(0);

    // Same story for text the stylesheet calls white and the paint renders dark.
    const painted = scan.pages[0].snapshot.texts.find((text) => text.selector === "#painted-dark");
    expect(painted?.color).toBe("rgb(255, 255, 255)");
    expect(painted?.backgroundMeasurable).toBe(true);
    expect(contrast.filter((finding) => finding.selector.includes("painted-dark"))).toHaveLength(0);

    // Several surfaces behind the text: no ratio to state, so not measured.
    expect(contrast.filter((finding) => finding.selector.includes("photo-caption"))).toHaveLength(0);
    const photoNote = scan.pages[0].unmeasured?.find((entry) => entry.selector.includes("photo-caption"));
    expect(photoNote?.reason).toContain("more than one colour");

    // The real one survives, and says where its number came from.
    const grey = contrast.find((finding) => finding.selector.includes("grey-note"));
    expect(grey).toBeDefined();
    expect(grey?.evidence.join(" ")).toContain("from the screenshot");
    expect(grey?.evidence.join(" ")).toContain("2.85:1");
    expect(grey?.evidence.join(" ")).toContain("rgb(153, 153, 153)");

    for (const finding of contrast) {
      expect(finding.screenshot, `${finding.selector} has no screenshot`).toMatch(/^evidence\/.+\.png$/);
      expect(finding.evidence.join(" "), `${finding.selector} states a ratio from nowhere`).toContain("from the screenshot");
    }
  });

  it("counts the claims the picture withdrew, and says so in the report", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-pixels-"));
    const scan = await scanSite({ target: "fixtures/contrast-pixels", outDir, maxPages: 1 });
    expect(scan.pages[0].contrastWithdrawn).toBeGreaterThanOrEqual(2);

    const model = buildReportModel({
      scan,
      proposals: [],
      fixer: { name: "none", requiresModel: false, available: false, detail: "not run" },
      outDir,
    });
    expect(model.withdrawnContrast).toBe(scan.pages[0].contrastWithdrawn);
    expect(renderMarkdown(model)).toContain("were withdrawn because the screenshot of the element showed the text was legible");
  });

  it("reads a real screenshot the scanner wrote", async () => {
    const outDir = await mkdtemp(join(tmpdir(), "accesspatch-pixels-"));
    const scan = await scanSite({ target: "fixtures/contrast-pixels", outDir, maxPages: 1 });
    const grey = scan.findings.find((finding) => finding.selector.includes("grey-note"));
    const image = decodePng(await readFile(join(outDir, grey!.screenshot!)));
    expect(image.width).toBeGreaterThan(10);
    expect(image.height).toBeGreaterThan(10);
    expect(image.data.length).toBe(image.width * image.height * 4);
  });
});

describe("sampling a crop", () => {
  function image(width: number, height: number, paint: (x: number, y: number) => [number, number, number]): RgbaImage {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const [r, g, b] = paint(x, y);
        const i = (y * width + x) * 4;
        data[i] = r;
        data[i + 1] = g;
        data[i + 2] = b;
        data[i + 3] = 255;
      }
    }
    return { width, height, data };
  }

  function contrastFinding(textColour: string): Finding {
    return {
      id: "contrast-pixels",
      auditorId: "color-contrast",
      ruleId: "contrast-below-minimum",
      title: "Text contrast is below the WCAG 2.2 AA minimum",
      criterion: "1.4.3",
      level: "AA",
      impact: "serious",
      selector: "#x",
      html: '"Some text"',
      evidence: ["measured contrast 1:1, required 4.5:1", `text colour ${textColour} on background rgb(255, 255, 255)`, "font 16px at weight 400"],
      fixHint: "Darken the text or lighten the surface.",
      screenshot: "evidence/contrast-pixels.png",
    };
  }

  it("finds the surface the text actually sits on", () => {
    const flat = image(40, 20, () => [255, 255, 255]);
    expect(samplePixels(flat).background).toEqual({ r: 255, g: 255, b: 255 });

    const dark = image(40, 20, () => [17, 17, 17]);
    expect(samplePixels(dark).background).toEqual({ r: 17, g: 17, b: 17 });
  });

  it("refuses to name a surface a photograph does not have", () => {
    const busy = image(40, 20, (x, y) => [(x * 37) % 256, (y * 91) % 256, (x * y * 7) % 256]);
    const verdict = samplePixels(busy);
    expect(verdict.defensible).toBe(false);
    expect(verdict.reason).toContain("more than one colour");
  });

  it("says nothing about a crop too small to read", () => {
    const tiny = image(4, 4, () => [255, 255, 255]);
    expect(samplePixels(tiny).defensible).toBe(false);
    expect(samplePixels(tiny).reason).toContain("too small");
  });

  it("does not claim a ratio for a crop with no text in it", () => {
    const dark = image(60, 30, () => [17, 17, 17]);
    const decided = validateContrast(contrastFinding("rgb(255, 255, 255)"), dark);
    expect(decided.finding).toBeUndefined();
    expect(decided.unmeasured?.reason).toContain("the text itself is not visible in it");
  });

  it("withdraws a claim the pixels disprove", () => {
    // White text, solid dark surface: the crop shows plenty of contrast.
    const whiteOnDark = image(120, 60, (x, y) => (y > 20 && y < 40 && x > 10 && x < 110 && x % 6 < 3 ? [255, 255, 255] : [17, 17, 17]));
    expect(validateContrast(contrastFinding("rgb(255, 255, 255)"), whiteOnDark)).toEqual({});
  });

  it("withdraws a white-on-white claim when the crop shows dark ink on white", () => {
    // The shape a real store had: the stylesheet said white text on a white
    // surface, the crop showed legible dark words.
    const withInk = image(120, 60, (x, y) => (y > 20 && y < 40 && x > 10 && x < 110 && x % 6 < 3 ? [34, 34, 34] : [255, 255, 255]));
    const verdict = samplePixels(withInk);
    expect(verdict.defensible).toBe(true);
    expect(verdict.ink).toEqual({ r: 34, g: 34, b: 34 });
    expect(validateContrast(contrastFinding("rgb(255, 255, 255)"), withInk)).toEqual({});
  });

  it("keeps a flat crop as the one finding it can defend", () => {
    const flat = image(60, 30, () => [255, 255, 255]);
    const decided = validateContrast(contrastFinding("rgb(255, 255, 255)"), flat);
    expect(decided.finding?.evidence[0]).toContain("1:1 from the screenshot");
    expect(decided.finding?.evidence[1]).toContain("single colour");
    expect(decided.finding?.evidence[1]).toContain("rgb(255, 255, 255)");
  });

  it("restates a real failure with the ratio it read from the picture", () => {
    const greyOnWhite = image(120, 60, (x, y) => (y > 20 && y < 40 && x > 10 && x < 110 && x % 6 < 3 ? [153, 153, 153] : [255, 255, 255]));
    const decided = validateContrast(contrastFinding("rgb(153, 153, 153)"), greyOnWhite);
    expect(decided.unmeasured).toBeUndefined();
    expect(decided.finding?.evidence[0]).toContain("2.85:1 from the screenshot");
    expect(decided.finding?.evidence[1]).toContain("rgb(153, 153, 153)");
  });

  it("turns an unreadable surface into a note with the reason, not a number", () => {
    const busy = image(40, 20, (x) => [(x * 37) % 256, (x * 91) % 256, 128]);
    const decided = validateContrast(contrastFinding("rgb(255, 255, 255)"), busy);
    expect(decided.finding).toBeUndefined();
    expect(decided.unmeasured?.reason).toContain("more than one colour");
    expect(decided.unmeasured?.text).toBe("Some text");
  });
});
