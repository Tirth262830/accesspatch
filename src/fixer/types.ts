import type { Finding } from "../types.js";

export interface FixRequest {
  findings: Finding[];
  /** Local checkout of the store's source. The fixer only ever writes inside workDir. */
  siteDir: string;
  /** Where the fixer may work. A copy of siteDir. */
  workDir: string;
  pages: { url: string; sourcePath?: string }[];
}

export type FixStatus = "proposed" | "skipped" | "failed";

export interface FixProposal {
  id: string;
  fixerId: string;
  status: FixStatus;
  summary: string;
  files: string[];
  /** Unified diff against the untouched site source. */
  diff: string;
  /** Decisions a human still has to make, in plain words. */
  notes: string[];
  error?: string;
}

export interface Fixer {
  readonly id: string;
  /** True when this fixer needs a model. The scanner never does. */
  readonly requiresModel: boolean;
  propose(request: FixRequest): Promise<FixProposal>;
}

export class FixerUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FixerUnavailableError";
  }
}
