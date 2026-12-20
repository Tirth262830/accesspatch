import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";
import { contrastRatio, parseRgb, requiredRatio } from "./contrast-math.js";

/**
 * Contrast measured on the styles the browser actually painted, not on the
 * stylesheet's intent. Inherited colour, alpha backgrounds and an ancestor's
 * background colour are all resolved by the snapshot.
 *
 * Text over a background image is skipped and counted as "could not measure",
 * because a screenshot pixel sample would be a guess, not a measurement.
 */
export default defineAuditor({
  id: "color-contrast",
  title: "Colour contrast on rendered text",
  kind: "snapshot",
  criteria: ["1.4.3"],
  async run({ snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];
    const worstBySelector = new Map<string, { ratio: number; required: number; fg: string; bg: string; size: number; weight: number; text: string }>();

    for (const text of snapshot.texts) {
      if (text.overImage) continue;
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
