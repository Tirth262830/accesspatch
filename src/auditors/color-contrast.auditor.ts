import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";
import { contrastRatio, parseRgb, requiredRatio } from "./contrast-math.js";

/**
 * Contrast measured on the styles the browser actually painted, not on the
 * stylesheet's intent. Inherited colour, alpha backgrounds and an ancestor's
 * background colour are all resolved by the snapshot.
 *
 * Text whose background cannot be determined — an image, a video, a canvas or a
 * CSS background image paints behind it — is skipped and reported as not
 * measured, with the reason. A guessed background would produce a ratio nobody
 * can reproduce, and a finding a developer disproves by looking at the
 * screenshot beside it costs more trust than the finding is worth.
 */
const NOT_TEXT_TAGS = new Set(["script", "style", "noscript", "template", "title", "head", "meta", "link", "svg", "path", "textarea", "select", "option", "iframe", "object"]);

export default defineAuditor({
  id: "color-contrast",
  title: "Colour contrast on rendered text",
  kind: "snapshot",
  criteria: ["1.4.3"],
  async run({ snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];
    const worstBySelector = new Map<string, { ratio: number; required: number; fg: string; bg: string; size: number; weight: number; text: string }>();

    for (const text of snapshot.texts) {
      // A style or script block is source code, not writing on the page.
      if (text.tag && NOT_TEXT_TAGS.has(text.tag)) continue;
      // Not measured, not a failure: the report lists these separately with the reason.
      if (!text.backgroundMeasurable) continue;
      const fg = parseRgb(text.color);
      const bg = parseRgb(text.backgroundColor);
      if (!fg || !bg) continue;
      const ratio = contrastRatio(fg, bg);
      const required = requiredRatio(text.fontSizePx, text.fontWeight);
      if (ratio >= required) continue;
      const existing = worstBySelector.get(text.selector);
      if (!existing || ratio < existing.ratio) {
        worstBySelector.set(text.selector, {
          ratio,
          required,
          fg: text.color,
          bg: text.backgroundColor,
          size: text.fontSizePx,
          weight: text.fontWeight,
          text: text.text,
        });
      }
    }

    for (const [selector, m] of worstBySelector) {
      findings.push(
        makeFinding({
          auditorId: "color-contrast",
          ruleId: "contrast-below-minimum",
          title: "Text contrast is below the WCAG 2.2 AA minimum",
          criterion: "1.4.3",
          impact: m.ratio < 3 ? "serious" : "moderate",
          selector,
          html: `"${m.text}"`,
          evidence: [
            `measured contrast ${m.ratio}:1, required ${m.required}:1`,
            `text colour ${m.fg} on background ${m.bg}`,
            `font ${m.size}px at weight ${m.weight}`,
          ],
          fixHint:
            "Darken the text colour or lighten the surface it sits on until the measured ratio clears the threshold. Change the design token, not this one element, or the same failure returns on the next page.",
        }),
      );
    }
    return findings;
  },
});
