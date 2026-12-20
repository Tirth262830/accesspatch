import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import type { Finding } from "../types.js";

const INTERACTIVE = new Set(["a", "button", "summary"]);

/**
 * Links and buttons need a name that makes sense out of context. This is the
 * check that catches the icon-only cart button and the "Read more" wall.
 */
export default defineAuditor({
  id: "link-names",
  title: "Links and buttons have accessible names",
  kind: "snapshot",
  criteria: ["2.4.4", "4.1.2"],
  async run({ snapshot }): Promise<Finding[]> {
    const findings: Finding[] = [];
    const targets = snapshot.focusables.filter((f) => INTERACTIVE.has(f.tag) || f.role === "button" || f.role === "link");

    for (const target of targets) {
      const label = target.tag === "a" ? "Link" : "Button";
      const html =
        target.tag === "a" ? `<a href="${target.href}">` : `<${target.tag}${target.role !== target.tag ? ` role="${target.role}"` : ""}>`;

      if (!target.name.trim()) {
        findings.push(
          makeFinding({
            auditorId: "link-names",
            ruleId: "control-empty-name",
            title: `${label} has no accessible name`,
            criterion: "4.1.2",
            impact: "critical",
            selector: target.selector,
            html,
            evidence: [
              "no text, aria-label, aria-labelledby, title or image alt to name it",
              `assistive tech announces it as just "${target.role}"`,
            ],
            fixHint:
              "Add an aria-label describing the destination or action, or visible text. If it is an icon, the label is what the icon means, not what it looks like.",
          }),
        );
      }
    }

    // Same words, different destinations: "Read more" links are the classic case.
    const byName = new Map<string, { hrefs: Set<string>; selectors: string[] }>();
    for (const target of targets) {
      if (target.tag !== "a" || !target.href) continue;
      const name = target.name.trim().toLowerCase();
      if (name.length < 3) continue;
      const entry = byName.get(name) ?? { hrefs: new Set<string>(), selectors: [] };
      entry.hrefs.add(target.href);
      entry.selectors.push(target.selector);
      byName.set(name, entry);
    }

    for (const [name, entry] of byName) {
      if (entry.hrefs.size < 2) continue;
      findings.push(
        makeFinding({
          auditorId: "link-names",
          ruleId: "link-ambiguous-text",
          title: `"${name}" links to ${entry.hrefs.size} different pages`,
          criterion: "2.4.4",
          impact: "moderate",
          selector: entry.selectors[0],
          html: `<a>${name}</a>`,
          evidence: [
            `${entry.hrefs.size} distinct destinations share the link text "${name}"`,
            ...[...entry.hrefs].slice(0, 4).map((h) => `destination: ${h}`),
          ],
          fixHint:
            "Make the link text name its destination (\"Read the returns policy\"), or add aria-label text that distinguishes them. Screen reader users navigate by link list, out of context.",
        }),
      );
    }

    return findings;
  },
});
