import type { Page } from "playwright";
import type { Finding, PageSnapshot } from "../types.js";

/**
 * Everything an auditor is allowed to see. Auditors cannot reach the network,
 * the filesystem or a model: they get one rendered page and its snapshot.
 */
export interface AuditContext {
  url: string;
  page: Page;
  snapshot: PageSnapshot;
  pageIndex: number;
}

/**
 * The auditor contract. One file, one check.
 *
 * To add a check: create src/auditors/<name>.auditor.ts, call defineAuditor()
 * with an object matching this interface, and do nothing else. The registry
 * picks the file up on load (see src/auditors/index.ts).
 */
export interface Auditor {
  /** Stable id, used in finding ids and report grouping. */
  id: string;
  /** Human label shown in the report. */
  title: string;
  /** "snapshot" auditors are pure functions of the snapshot; "browser" ones drive the live page. */
  kind: "snapshot" | "browser";
  /** WCAG criteria this auditor may cite. */
  criteria: string[];
  run(ctx: AuditContext): Promise<Finding[]>;
}

const registry = new Map<string, Auditor>();

export function defineAuditor(auditor: Auditor): Auditor {
  if (registry.has(auditor.id)) {
    throw new Error(`Duplicate auditor id "${auditor.id}"`);
  }
  registry.set(auditor.id, auditor);
  return auditor;
}

export function listAuditors(): Auditor[] {
  return [...registry.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export function getAuditor(id: string): Auditor | undefined {
  return registry.get(id);
}

/** Test helper: forget everything registered so a test can start clean. */
export function resetRegistry(): void {
  registry.clear();
}
