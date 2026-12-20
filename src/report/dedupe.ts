import type { Finding } from "../types.js";
import { IMPACT_WEIGHT } from "./score.js";

export interface DedupeResult {
  findings: Finding[];
  collapsed: number;
}

/**
 * axe and our own auditors can both catch the same element failing the same
 * criterion. Count it once, keep the heavier finding, and record who else saw it
 * so the report can say the two engines agreed.
 */
export function dedupeFindings<T extends Finding>(findings: T[]): { findings: T[]; collapsed: number } {
  const byKey = new Map<string, T>();
  let collapsed = 0;

  for (const finding of findings) {
    const key = `${finding.criterion}::${finding.selector}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, finding);
      continue;
    }
    collapsed++;
    const existingWeight = IMPACT_WEIGHT[existing.impact];
    const nextWeight = IMPACT_WEIGHT[finding.impact];
    // On a tie prefer the purpose-built check over the general engine: its
    // wording and fix hint are written for this specific failure.
    const rank = (auditorId: string) => (auditorId === "axe" ? 1 : 0);
    const winner =
      nextWeight > existingWeight ||
      (nextWeight === existingWeight && rank(finding.auditorId) < rank(existing.auditorId)) ||
      (nextWeight === existingWeight && rank(finding.auditorId) === rank(existing.auditorId) && finding.auditorId < existing.auditorId)
        ? finding
        : existing;
    const loser = winner === finding ? existing : finding;
    const also = new Set([...(winner.alsoReportedBy ?? []), loser.auditorId, ...(loser.alsoReportedBy ?? [])]);
    also.delete(winner.auditorId);
    byKey.set(key, { ...winner, alsoReportedBy: [...also] });
  }

  return { findings: [...byKey.values()], collapsed };
}
