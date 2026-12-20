import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";
import { FOCUS_ACTIVE_SCRIPT, FOCUS_BASELINE_SCRIPT, RESET_FOCUS_SCRIPT, SELECTORS_TOKEN } from "../scanner/page-scripts.js";

/**
 * Drives the real keyboard: presses Tab and watches what actually receives
 * focus and what visibly changes. Programmatic .focus() would skip
 * :focus-visible styling and lie, so this walks the page the way a shopper with
 * a keyboard does.
 */
const MAX_STEPS = 20;
const MAX_FOCUS_FINDINGS = 3;

export default defineAuditor({
  id: "keyboard-focus",
  title: "Keyboard focus order and visible focus",
  kind: "browser",
  criteria: ["2.4.3", "2.4.7"],
  async run({ page, snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];

    for (const item of snapshot.focusables) {
      if (item.tabIndex > 0) {
        findings.push(
          makeFinding({
            auditorId: "keyboard-focus",
            ruleId: "positive-tabindex",
            title: "Positive tabindex overrides the natural focus order",
            criterion: "2.4.3",
            impact: "moderate",
            selector: item.selector,
            html: `<${item.tag} tabindex="${item.tabIndex}">`,
            evidence: [
              `tabindex="${item.tabIndex}" moves this element ahead of everything with tabindex 0`,
              `it sits at DOM position ${item.domOrder}`,
            ],
            fixHint:
              "Remove the positive tabindex and put the element in the right place in the DOM. Focus order should follow reading order, not a number.",
          }),
        );
      }
    }

    const candidates = snapshot.focusables.filter((f) => f.tabIndex >= 0).slice(0, 40);
    if (candidates.length === 0) return findings;

    const baselineScript = FOCUS_BASELINE_SCRIPT.replace(SELECTORS_TOKEN, JSON.stringify(candidates.map((c) => c.selector)));
    const baseline = (await page.evaluate(baselineScript)) as Record<string, string>;
    await page.evaluate(RESET_FOCUS_SCRIPT);

    const walked: { selector: string; tag: string; signature: string; name: string }[] = [];
    for (let step = 0; step < Math.min(MAX_STEPS, candidates.length); step++) {
      await page.keyboard.press("Tab");
      const active = (await page.evaluate(FOCUS_ACTIVE_SCRIPT)) as { selector: string; tag: string; signature: string; name: string } | null;
      if (!active) break;
      if (walked.some((w) => w.selector === active.selector)) break; // focus wrapped
      walked.push(active);
    }

    // Focus order: compare the Tab sequence against DOM order.
    const domIndex = new Map(snapshot.focusables.map((f, i) => [f.selector, i]));
    for (let i = 1; i < walked.length; i++) {
      const prev = domIndex.get(walked[i - 1].selector);
      const curr = domIndex.get(walked[i].selector);
      if (prev === undefined || curr === undefined) continue;
      if (curr < prev) {
        findings.push(
          makeFinding({
            auditorId: "keyboard-focus",
            ruleId: "focus-order-mismatch",
            title: "Tab order does not follow the visual order",
            criterion: "2.4.3",
            impact: "moderate",
            selector: walked[i].selector,
            html: `<${walked[i].tag}>`,
            evidence: [
              `Tab reaches <${walked[i].tag}> (DOM position ${curr}) after <${walked[i - 1].tag}> (DOM position ${prev})`,
              "a keyboard user is taken backwards up the page",
            ],
            fixHint:
              "Reorder the DOM, or use a positive tabindex only if the layout cannot be fixed. Reading order should match focus order.",
          }),
        );
        break; // one order finding per page is enough to act on
      }
    }

    // Visible focus: did anything about the element's appearance change on focus?
    const seen = new Set<string>();
    const noIndicator: { selector: string; tag: string }[] = [];
    for (const step of walked) {
      if (seen.has(step.selector)) continue;
      seen.add(step.selector);
      const before = baseline[step.selector];
      if (before === undefined) continue;
      if (before === step.signature) noIndicator.push({ selector: step.selector, tag: step.tag });
    }

    for (const item of noIndicator.slice(0, MAX_FOCUS_FINDINGS)) {
      const more = noIndicator.length - MAX_FOCUS_FINDINGS;
      findings.push(
        makeFinding({
          auditorId: "keyboard-focus",
          ruleId: "focus-not-visible",
          title: "Focused element shows no visible focus indicator",
          criterion: "2.4.7",
          impact: "serious",
          selector: item.selector,
          html: `<${item.tag}>`,
          evidence: [
            "outline, box-shadow, border, background and text-decoration are identical focused and unfocused",
            "a keyboard user cannot tell where they are on the page",
            ...(more > 0 ? [`${more} more element(s) on this page show no focus indicator`] : []),
          ],
          fixHint:
            "Add a :focus-visible style with a clear outline (2px solid, offset 2px) on every interactive element. Do not remove outlines without replacing them.",
        }),
      );
    }

    return findings;
  },
});
