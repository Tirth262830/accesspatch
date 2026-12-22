import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanSite } from "../scanner/scanner.js";
import type { ScanResult } from "../types.js";
import type { VerificationSummary } from "./model.js";

function key(f: { ruleId: string; criterion: string; selector: string }): string {
  return `${f.ruleId}::${f.criterion}::${f.selector}`;
}

/**
 * The before-and-after half of the promise: apply the patch to a throwaway copy
 * of the site, rescan it, and report which failures no longer reproduce. This is
 * a re-measurement, not a claim.
 */
export async function verifyPatch(options: {
  sourceDir: string;
  patchPath: string;
  before: ScanResult;
  maxPages?: number;
  /**
   * Where to keep the after-screenshots. The rescan runs in a scratch copy that
   * is deleted, so without this the "after" evidence would be gone by the time a
   * pull request needs it.
   */
  evidenceDir?: string;
}): Promise<VerificationSummary> {
  const scratch = await mkdtemp(join(tmpdir(), "accesspatch-verify-"));
  const siteCopy = join(scratch, "site");
  try {
    await cp(options.sourceDir, siteCopy, { recursive: true });
    try {
      execFileSync("git", ["apply", "--check", options.patchPath], { cwd: siteCopy, encoding: "utf8" });
      execFileSync("git", ["apply", options.patchPath], { cwd: siteCopy, encoding: "utf8" });
    } catch (error) {
      return {
        applied: false,
        patchLabel: options.patchPath,
        before: options.before.findings.length,
        after: options.before.findings.length,
        cleared: [],
        remaining: options.before.findings.map((f) => ({ ruleId: f.ruleId, criterion: f.criterion, selector: f.selector, title: f.title })),
        note: `Patch did not apply cleanly to a fresh copy: ${(error as Error).message.split("\n")[0]}`,
      };
    }

    const after = await scanSite({
      target: siteCopy,
      outDir: join(scratch, "report"),
      maxPages: options.maxPages ?? 3,
    });

    const afterKeys = new Set(after.findings.map(key));
    const beforeKeys = new Set(options.before.findings.map(key));
    const cleared = options.before.findings
      .filter((f) => !afterKeys.has(key(f)))
      .map((f) => ({ ruleId: f.ruleId, criterion: f.criterion, selector: f.selector, title: f.title }));
    const remaining = options.before.findings
      .filter((f) => afterKeys.has(key(f)))
      .map((f) => ({ ruleId: f.ruleId, criterion: f.criterion, selector: f.selector, title: f.title }));
    const introduced = after.findings.filter((f) => !beforeKeys.has(key(f)));

    const afterScreenshots = await keepAfterScreenshots(options.evidenceDir, scratch, after);

    const note = introduced.length
      ? `${introduced.length} finding(s) appeared only after the patch. That is a regression and should block the merge: ${introduced
          .slice(0, 3)
          .map((f) => f.title)
          .join("; ")}`
      : undefined;

    return {
      applied: true,
      patchLabel: options.patchPath,
      before: options.before.findings.length,
      after: after.findings.length,
      cleared,
      remaining,
      afterScreenshots,
      note,
    };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Copies the rescan's full-page screenshots somewhere that outlives the scratch copy. */
async function keepAfterScreenshots(
  evidenceDir: string | undefined,
  scratch: string,
  after: ScanResult,
): Promise<{ pageUrl: string; path: string }[]> {
  if (!evidenceDir) return [];
  await mkdir(evidenceDir, { recursive: true });
  const kept: { pageUrl: string; path: string }[] = [];
  for (let index = 0; index < after.pages.length; index++) {
    const shot = after.pages[index].fullScreenshot;
    if (!shot) continue;
    const from = join(scratch, "report", shot);
    const name = `after-page-${index + 1}.png`;
    try {
      const info = await stat(from);
      if (!info.isFile() || info.size === 0) continue;
      await cp(from, join(evidenceDir, name));
      kept.push({ pageUrl: after.pages[index].url, path: name });
    } catch {
      /* a page that could not be screenshotted simply has no after image */
    }
  }
  return kept;
}
