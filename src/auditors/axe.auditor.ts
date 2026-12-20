import { AxeBuilder } from "@axe-core/playwright";
import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";
import { criteriaFromAxeTags } from "../wcag.js";
import type { Finding, Impact } from "../types.js";

/** Restricted to WCAG A/AA rules; best-practice rules are not failures of a criterion. */
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const MAX_NODES_PER_RULE = 8;

/**
 * Runs the unmodified axe-core engine in the page and turns each failing node
 * into a finding. axe is the industry's baseline automated engine; everything
 * it reports here is a specific rule failure with a selector, not a verdict.
 */
export default defineAuditor({
  id: "axe",
  title: "axe-core automated rules",
  kind: "browser",
  criteria: [
    "1.1.1",
    "1.3.1",
    "1.4.1",
    "1.4.3",
    "1.4.4",
    "1.4.10",
    "1.4.11",
    "1.4.12",
    "2.1.1",
    "2.1.2",
    "2.2.1",
    "2.2.2",
    "2.4.1",
    "2.4.2",
    "2.4.4",
    "2.4.6",
    "2.4.7",
    "2.5.3",
    "2.5.8",
    "3.1.1",
    "3.2.1",
    "3.2.2",
    "3.3.1",
    "3.3.2",
    "3.3.4",
    "4.1.2",
  ],
  async run({ page }): Promise<Finding[]> {
    const results = await new AxeBuilder({ page }).withTags(TAGS).analyze();
    const findings: Finding[] = [];

    for (const violation of results.violations) {
      const criteria = criteriaFromAxeTags(violation.tags);
      const criterion = criteria[0];
      if (!criterion) continue;

      for (const node of violation.nodes.slice(0, MAX_NODES_PER_RULE)) {
        findings.push(
          makeFinding({
            auditorId: "axe",
            ruleId: `axe:${violation.id}`,
            title: violation.help,
            criterion,
            impact: (violation.impact ?? "moderate") as Impact,
            selector: node.target.join(" >>> "),
            html: node.html,
            evidence: [
              `axe rule "${violation.id}" (${violation.impact ?? "moderate"})`,
              ...(node.failureSummary ?? "")
                .split("\n")
                .map((l) => l.replace(/^[•\s-]+/, "").trim())
                .filter((l) => l && !/^fix any of the following/i.test(l))
                .slice(0, 4),
            ],
            fixHint: violation.description,
          }),
        );
      }
    }
    return findings;
  },
});
