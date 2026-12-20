/**
 * The product rule, enforced in code: sell the fix, never the certificate.
 *
 * Every generated report is scanned before it is written. If any sentence
 * claims compliance, accessibility, certification or an overlay, report
 * generation fails loudly instead of shipping a claim AccessPatch cannot back.
 */

export const DISCLAIMER =
  "AccessPatch finds specific WCAG 2.2 AA failures, shows the evidence, and proposes code. " +
  "It does not certify compliance, does not call a site accessible, and is not an overlay. " +
  "No automated tool can certify a site.";

const CLAIM_PATTERNS: { pattern: RegExp; what: string }[] = [
  { pattern: /\bwcag\s*2\.2\s*(aa\s*)?(compliant|certified|conformant)\b/i, what: "WCAG compliance claim" },
  { pattern: /\bada[\s-]*compliant\b/i, what: "ADA compliance claim" },
  { pattern: /\b(is|are|now|becomes?)\s+(fully\s+|100%\s+)?(wcag\s*2\.2\s*(aa\s*)?)?(compliant|accessible)\b/i, what: "compliance claim" },
  { pattern: /\b(fully|100%)\s+accessible\b/i, what: "full accessibility claim" },
  { pattern: /\bcompliance\s+(certificate|certification|certified)\b/i, what: "certificate claim" },
  { pattern: /\baccessibility\s+certificate\b/i, what: "certificate claim" },
  { pattern: /\bguarantee[sd]?\s+(compliance|accessibility|conformance)\b/i, what: "guarantee claim" },
  { pattern: /\boverlay\b/i, what: "overlay claim" },
];

const NEGATION = /(?:\b(?:not|no|never|without|isn't|aren't|doesn't|don't|zero|neither|nor|rather than|instead of|nothing like)\b[^.]{0,30})$/i;

export interface ClaimViolation {
  what: string;
  line: string;
}

/** Finds sentences that make a claim the product must not make. */
export function findClaimViolations(text: string): ClaimViolation[] {
  const violations: ClaimViolation[] = [];
  for (const line of text.split("\n")) {
    for (const { pattern, what } of CLAIM_PATTERNS) {
      const match = pattern.exec(line);
      if (!match) continue;
      const before = line.slice(Math.max(0, match.index - 40), match.index);
      if (NEGATION.test(before)) continue;
      violations.push({ what, line: line.trim().slice(0, 200) });
    }
  }
  return violations;
}

export function assertNoClaims(text: string): void {
  const violations = findClaimViolations(text);
  if (violations.length > 0) {
    const detail = violations.map((v) => `- [${v.what}] ${v.line}`).join("\n");
    throw new Error(
      `Report blocked: it contains wording AccessPatch must never use.\n${detail}\n` +
        "Rewrite as a specific finding with evidence, not a claim about the site as a whole.",
    );
  }
}
