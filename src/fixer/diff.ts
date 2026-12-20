import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

/** Snapshot the untouched copy so a later `git diff` is exactly the fix. */
export function initBaseline(workDir: string): void {
  git(["init", "-q"], workDir);
  git(["config", "user.email", "accesspatch@local"], workDir);
  git(["config", "user.name", "AccessPatch"], workDir);
  git(["add", "-A"], workDir);
  git(["commit", "-qm", "baseline"], workDir);
}

export function collectDiff(workDir: string): { diff: string; files: string[] } {
  git(["add", "-A"], workDir);
  const diff = git(["diff", "--cached", "--no-color", "--binary"], workDir);
  const files = git(["diff", "--cached", "--name-only"], workDir)
    .split("\n")
    .map((f) => f.trim())
    .filter(Boolean);
  return { diff, files };
}

export function isGitAvailable(): boolean {
  try {
    execFileSync("git", ["--version"], { encoding: "utf8" });
    return true;
  } catch {
    return false;
  }
}

export function pathExists(p: string): boolean {
  return existsSync(p);
}
