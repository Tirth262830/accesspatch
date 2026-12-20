import type { Finding, ScannedPage } from "../types.js";

/**
 * The score is a severity-weighted count of distinct failing rules per page.
 * It is deliberately not called a compliance score, and it is not comparable
 * with any other tool's number. SPEC.md states the formula and the reason.
 */
export const IMPACT_WEIGHT: Record<Finding["impact"], number> = {
  critical: 8,
  serious: 5,
  moderate: 2,
  minor: 1,
};

/** Weight at which a single page reaches zero. */
export const ZERO_AT_PENALTY = 80;

export interface PageScore {
  url: string;
  title: string;
  score: number;
  penalty: number;
  distinctRules: number;
  failures: number;
}

export interface ScoreSummary {
  site: number;
  pages: PageScore[];
  totalFailures: number;
  distinctRules: number;
}

export function scorePage(page: Pick<ScannedPage, "url" | "title" | "findings">): PageScore {
  const heaviest = new Map<string, number>();
  for (const finding of page.findings) {
    const key = `${finding.ruleId}::${finding.criterion}`;
    const weight = IMPACT_WEIGHT[finding.impact];
    heaviest.set(key, Math.max(heaviest.get(key) ?? 0, weight));
  }
  const penalty = [...heaviest.values()].reduce((sum, w) => sum + w, 0);
  const score = Math.max(0, Math.round(100 * (1 - penalty / ZERO_AT_PENALTY)));
  return {
    url: page.url,
    title: page.title,
    score,
    penalty,
    distinctRules: heaviest.size,
    failures: page.findings.length,
  };
}

export function scoreSite(pages: ScannedPage[]): ScoreSummary {
  const scored = pages.map(scorePage);
  const site = scored.length ? Math.round(scored.reduce((s, p) => s + p.score, 0) / scored.length) : 100;
  const distinct = new Set<string>();
  for (const page of pages) for (const finding of page.findings) distinct.add(`${finding.ruleId}::${finding.criterion}`);
  return {
    site,
    pages: scored,
    totalFailures: pages.reduce((sum, p) => sum + p.findings.length, 0),
    distinctRules: distinct.size,
  };
}
