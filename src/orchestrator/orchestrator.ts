import type { Auditor, AuditContext } from "./auditor.js";
import { listAuditors } from "./auditor.js";
import { runPool } from "./pool.js";
import type { Finding, RunError } from "../types.js";

export interface OrchestratorOptions {
  /** How many auditors may hold the page at once. */
  concurrency?: number;
  /** Restrict the run to these auditor ids. */
  auditorIds?: string[];
  /** Progress callback, used by the CLI for a readable run log. */
  onEvent?: (event: OrchestratorEvent) => void;
}

export type OrchestratorEvent =
  | { type: "auditor:start"; auditorId: string; url: string }
  | { type: "auditor:done"; auditorId: string; url: string; findings: number; ms: number }
  | { type: "auditor:error"; auditorId: string; url: string; message: string };

/**
 * The orchestrator dispatches auditor agents against one page at a time with a
 * bounded pool, and collects findings. It owns nothing else: it does not know
 * what a check means, and a crashing auditor is recorded, not swallowed.
 */
export class Orchestrator {
  private readonly concurrency: number;
  private readonly auditorIds?: string[];
  private readonly onEvent?: (event: OrchestratorEvent) => void;

  constructor(options: OrchestratorOptions = {}) {
    this.concurrency = Math.max(1, options.concurrency ?? 3);
    this.auditorIds = options.auditorIds;
    this.onEvent = options.onEvent;
  }

  auditors(): Auditor[] {
    const all = listAuditors();
    if (!this.auditorIds?.length) return all;
    const wanted = new Set(this.auditorIds);
    return all.filter((a) => wanted.has(a.id));
  }

  async auditPage(ctx: Omit<AuditContext, "pageIndex"> & { pageIndex: number }): Promise<{
    findings: Finding[];
    errors: RunError[];
  }> {
    const auditors = this.auditors();
    const errors: RunError[] = [];

    const batches = await runPool(auditors, this.concurrency, async (auditor) => {
      const started = Date.now();
      this.onEvent?.({ type: "auditor:start", auditorId: auditor.id, url: ctx.url });
      try {
        const findings = await auditor.run(ctx);
        this.onEvent?.({
          type: "auditor:done",
          auditorId: auditor.id,
          url: ctx.url,
          findings: findings.length,
          ms: Date.now() - started,
        });
        return findings;
      } catch (error) {
        const message = (error as Error)?.message ?? String(error);
        errors.push({ scope: ctx.url, auditorId: auditor.id, message });
        this.onEvent?.({ type: "auditor:error", auditorId: auditor.id, url: ctx.url, message });
        return [] as Finding[];
      }
    });

    return { findings: batches.flat(), errors };
  }
}
