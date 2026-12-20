import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";

/**
 * Form controls need a programmatic name and a visible label. A placeholder is
 * not a label: it disappears as soon as the shopper types, and it is not read
 * as a name by every screen reader.
 */
export default defineAuditor({
  id: "form-labels",
  title: "Form controls have labels",
  kind: "snapshot",
  criteria: ["1.3.1", "3.3.2", "4.1.2"],
  async run({ snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];

    for (const control of snapshot.controls) {
      const describe = `<${control.tag}${control.type && control.tag === "input" ? ` type="${control.type}"` : ""}>`;

      if (control.nameSource === "none") {
        findings.push(
          makeFinding({
            auditorId: "form-labels",
            ruleId: "control-no-name",
            title: "Form control has no accessible name",
            criterion: "4.1.2",
            impact: "critical",
            selector: control.selector,
            html: describe,
            evidence: [
              "no label element, aria-label, aria-labelledby or title",
              "assistive tech announces this as an unlabelled field",
            ],
            fixHint: "Give it a real <label for> (preferred) or an aria-label. Say what the field is for.",
          }),
        );
        continue;
      }

      if (control.nameSource === "placeholder") {
        findings.push(
          makeFinding({
            auditorId: "form-labels",
            ruleId: "control-placeholder-only",
            title: "Form control is labelled by its placeholder only",
            criterion: "3.3.2",
            impact: "serious",
            selector: control.selector,
            html: describe,
            evidence: [
              `only name available is the placeholder "${control.name}"`,
              "the label vanishes once the shopper starts typing",
            ],
            fixHint: "Add a visible <label>. Keep the placeholder as a hint, not as the label.",
          }),
        );
        continue;
      }

      if (control.nameSource === "title") {
        findings.push(
          makeFinding({
            auditorId: "form-labels",
            ruleId: "control-title-only",
            title: "Form control is labelled by a title attribute only",
            criterion: "3.3.2",
            impact: "moderate",
            selector: control.selector,
            html: describe,
            evidence: [`name comes from title="${control.name}"`, "no visible label is present"],
            fixHint: "Add a visible <label>. Tooltips do not satisfy a visible label.",
          }),
        );
      }
    }
    return findings;
  },
});
