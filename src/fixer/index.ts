import { ClaudeCodeFixer, claudeBinaryStatus } from "./claude-code.fixer.js";
import { FakeFixer } from "./fake.fixer.js";
import type { Fixer } from "./types.js";

export type FixerName = "fake" | "claude-code";

export function createFixer(name: FixerName, options: { bin?: string } = {}): Fixer {
  if (name === "claude-code") return new ClaudeCodeFixer(options);
  return new FakeFixer();
}

export function fixerAvailability(name: FixerName, bin?: string): { available: boolean; detail: string } {
  if (name === "fake") return { available: true, detail: "deterministic fixer, no model, no key" };
  const status = claudeBinaryStatus(bin);
  return status.found
    ? { available: true, detail: `Claude Code CLI at ${status.path}` }
    : { available: false, detail: "Claude Code CLI not found on PATH (set ACCESS_PATCH_CLAUDE_BIN)" };
}

export { ClaudeCodeFixer, FakeFixer, claudeBinaryStatus };
export type { Fixer } from "./types.js";
