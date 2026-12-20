import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";

const FILE_LIKE = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const CAMERA_LIKE = /^(img|dsc|dcim|image|photo|screenshot)[-_ ]?\d+/i;
const GENERIC = new Set(["image", "photo", "picture", "graphic", "logo", "icon", "banner", "product", "banner image", "product photo", "product image", "photo of product"]);

/**
 * Alt text quality, not just alt text presence. A file name is not alt text:
 * it is what a screen reader would read out instead of the product.
 */
export default defineAuditor({
  id: "image-alt",
  title: "Image alt text present and meaningful",
  kind: "snapshot",
  criteria: ["1.1.1"],
  async run({ snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];

    for (const image of snapshot.images) {
      const decorative = image.ariaHidden || image.role === "presentation" || image.role === "none";
      if (decorative) continue;

      if (image.alt === null) {
        findings.push(
          makeFinding({
            auditorId: "image-alt",
            ruleId: "img-missing-alt",
            title: "Image has no alt attribute",
            criterion: "1.1.1",
            impact: "critical",
            selector: image.selector,
            html: `<img src="${image.src}">`,
            evidence: [
              "no alt attribute at all",
              "a screen reader falls back to announcing the file name",
              `source: ${image.src || "(no src)"}`,
            ],
            fixHint:
              'Add alt text that says what the image shows in this context. If the image is purely decorative, use alt="" so assistive tech skips it.',
          }),
        );
        continue;
      }

      const alt = image.alt.trim();
      if (alt === "") continue; // explicitly decorative, valid

      if (FILE_LIKE.test(alt) || CAMERA_LIKE.test(alt)) {
        findings.push(
          makeFinding({
            auditorId: "image-alt",
            ruleId: "img-alt-is-filename",
            title: "Alt text is a file name, not a description",
            criterion: "1.1.1",
            impact: "moderate",
            selector: image.selector,
            html: `<img src="${image.src}" alt="${alt}">`,
            evidence: [`alt="${alt}" reads as a file name`, `source: ${image.src}`],
            fixHint: "Replace the alt text with what the image shows and why it matters here.",
          }),
        );
        continue;
      }

      if (GENERIC.has(alt.toLowerCase())) {
        findings.push(
          makeFinding({
            auditorId: "image-alt",
            ruleId: "img-alt-generic",
            title: "Alt text is generic",
            criterion: "1.1.1",
            impact: "minor",
            selector: image.selector,
            html: `<img src="${image.src}" alt="${alt}">`,
            evidence: [`alt="${alt}" tells the shopper nothing`, `source: ${image.src}`],
            fixHint: "Describe the specific product or content in the image.",
          }),
        );
      }
    }
    return findings;
  },
});
