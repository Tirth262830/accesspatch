import { criterionLabel } from "../wcag.js";
import type { LocatedFinding, ReportModel, VerificationSummary } from "../report/model.js";
import { assertNoClaims } from "../report/claims.js";
import { describeChange, parseUnifiedDiff, type FileDiff, escapeTableText } from "./diff-summary.js";
import { rawImageUrl, type EvidenceImage } from "./evidence.js";

/**
 * The pull request body is the product. A reviewer reads it and decides whether
 * the diff deserves an hour of their time, so it has to say five things in this
 * order and nothing that is not true:
 *
 *   1. what the scan found, in one line;
 *   2. each failure this patch addresses, with its WCAG criterion, its impact,
 *      and the change taken from the patch itself;
 *   3. the before and after screenshots, inline;
 *   4. what the re-scan showed: which failures stopped reproducing, which did
 *      not, and anything the patch introduced;
 *   5. that this is not a certification and a person has to review it.
 *
 * Every string below goes through `assertNoClaims()`, so the body cannot ship a
 * compliance claim even if a finding's title arrived from a page or a model and
 * contains one. That is a throw, not a warning: a pull request is public.
 */

export interface PullRequestBodyInput {
  model: ReportModel;
  owner: string;
  repo: string;
  branch: string;
  base: string;
  headSha: string;
  /** Where the site source lives inside the repository. Empty means the root. */
  repoPath?: string;
  images: EvidenceImage[];
  /** The patch, so "what changed" comes from the diff rather than from prose. */
  diff: string;
  toolVersion?: string;
}

function pageLabel(finding: { pageSource?: string; pageUrl: string }): string {
  if (finding.pageSource) return finding.pageSource.split("/").pop() ?? finding.pageSource;
  try {
    const url = new URL(finding.pageUrl);
    return url.pathname && url.pathname !== "/" ? url.pathname : url.host;
  } catch {
    return finding.pageUrl;
  }
}

function criterionCell(criterion: string, level: string): string {
  const label = criterionLabel(criterion);
  return `${escapeTableText(label)} (level ${level})`;
}

function addressOf(finding: { pageSource?: string; pageUrl: string }, repoPath?: string): string {
  const label = pageLabel(finding);
  if (!repoPath) return label;
  const clean = repoPath.replace(/^\.?\/?/, "").replace(/\/+$/, "");
  return clean ? `${clean}/${label}` : label;
}

function summaryLine(model: ReportModel, verification: VerificationSummary): string {
  return (
    `The scan covered ${model.pages.length} page(s) and found ${verification.before} failure(s); ` +
    `this patch clears ${verification.cleared.length} of them and leaves ${verification.remaining.length} for a person.`
  );
}

function buildTitle(input: PullRequestBodyInput, addressed: number): string {
  const pages = input.model.pages.length;
  return `AccessPatch: ${addressed} accessibility failure(s) addressed on ${pages} page(s) (draft, needs review)`;
}

export function buildPullRequestTitle(input: PullRequestBodyInput): string {
  const addressed = input.model.verification?.cleared.length ?? 0;
  const title = buildTitle(input, addressed);
  assertNoClaims(title);
  return title;
}

function addressedFindings(model: ReportModel): LocatedFinding[] {
  const cleared = model.verification?.cleared ?? [];
  const wanted = new Set(cleared.map((c) => `${c.ruleId}::${c.criterion}::${c.selector}`));
  return model.findings.filter((f) => wanted.has(`${f.ruleId}::${f.criterion}::${f.selector}`));
}

function remainingFindings(model: ReportModel): LocatedFinding[] {
  const remaining = model.verification?.remaining ?? [];
  const wanted = new Set(remaining.map((c) => `${c.ruleId}::${c.criterion}::${c.selector}`));
  return model.findings.filter((f) => wanted.has(`${f.ruleId}::${f.criterion}::${f.selector}`));
}

export function buildPullRequestBody(input: PullRequestBodyInput): string {
  const { model } = input;
  const verification = model.verification;
  if (!verification || !verification.applied) {
    throw new Error(
      "A pull request body needs the before and after re-scan: the patch has to apply to a clean copy and be measured again before anything is opened. Run without --no-verify.",
    );
  }

  const files: Map<string, FileDiff> = parseUnifiedDiff(input.diff);
  const addressed = addressedFindings(model);
  const remaining = remainingFindings(model);
  const out: string[] = [];

  // 1. One line about what the scan found.
  out.push(summaryLine(model, verification));
  out.push("");

  // 2. The table: criterion, impact, element, and the change from the diff.
  out.push("## Failures this patch addresses");
  out.push("");
  if (addressed.length === 0) {
    out.push("The patch did not clear any of the failures this scan found, so there is nothing to list here. Read the diff before trusting it.");
    out.push("");
  } else {
    out.push("| WCAG criterion | Impact | Element | What changed |");
    out.push("| --- | --- | --- | --- |");
    for (const finding of addressed) {
      const change = escapeTableText(describeChange(finding, files));
      const element = `\`${escapeTableText(finding.selector)}\` on \`${escapeTableText(addressOf(finding, input.repoPath))}\``;
      out.push(`| ${criterionCell(finding.criterion, finding.level)} | ${finding.impact} | ${element} | ${change} |`);
    }
    out.push("");
    out.push(
      `Each row is a failure that was reproduced before the patch and did not reproduce after it. There is one row per element and criterion, so ${verification.cleared.length} cleared findings come to ${addressed.length} rows: two engines can report the same element, and the same element can sit on more than one page. Where a row shows a line from the diff, that line is the change itself; where it shows a sentence, the change is a rule added to a stylesheet rather than an edit to this element.`,
    );
    out.push("");
  }

  // 3. Before and after, inline.
  out.push("## Before and after");
  out.push("");
  if (input.images.length === 0) {
    out.push("No screenshots were captured for this run, so there is nothing to show here. The re-scan numbers below are still measured.");
    out.push("");
  } else {
    out.push(
      `Each pair is the same page: the first image from the scan of \`${input.base}\`, the second from re-scanning the same page with this patch applied.`,
    );
    out.push("");
    out.push("| Before | After |");
    out.push("| --- | --- |");
    const pageIndexes = [...new Set(input.images.map((image) => image.pageIndex))].sort((a, b) => a - b);
    for (const pageIndex of pageIndexes) {
      const before = input.images.find((image) => image.kind === "before" && image.pageIndex === pageIndex);
      const after = input.images.find((image) => image.kind === "after" && image.pageIndex === pageIndex);
      const label = before?.pageLabel ?? after?.pageLabel ?? `page ${pageIndex + 1}`;
      const beforeCell = before
        ? `![before: ${label}](${rawImageUrl({ owner: input.owner, repo: input.repo, sha: input.headSha, path: before.repoPath })})`
        : "_not captured_";
      const afterCell = after
        ? `![after: ${label}](${rawImageUrl({ owner: input.owner, repo: input.repo, sha: input.headSha, path: after.repoPath })})`
        : "_not captured_";
      out.push(`| ${beforeCell} | ${afterCell} |`);
    }
    out.push("");
    out.push(
      `The images are committed on this branch under \`.accesspatch-evidence/\` because a pull request body can only show images it can fetch. That commit is only evidence: it can be dropped before merging without touching the fix.`,
    );
    out.push("");
  }

  // 4. The re-scan result.
  out.push("## Re-scan result");
  out.push("");
  out.push(
    `The patch was applied to a clean copy of \`${input.base}\` and the same pages were scanned again: **${verification.before} failure(s) before, ${verification.after} after**.`,
  );
  out.push("");
  out.push(`**No longer reproduce (${verification.cleared.length}):**`);
  if (addressed.length === 0) {
    out.push("");
    out.push("- none");
  } else {
    out.push("");
    for (const item of addressed) {
      out.push(
        `- ${criterionLabel(item.criterion)}: ${escapeTableText(item.title)} on \`${escapeTableText(item.selector)}\` (${addressOf(item, input.repoPath)})`,
      );
    }
  }
  out.push("");
  out.push(`**Still reproduce (${verification.remaining.length}):**`);
  if (verification.remaining.length === 0) {
    out.push("");
    out.push("- none of the failures this scan found are left on these pages");
  } else {
    out.push("");
    for (const item of remaining) {
      out.push(
        `- ${criterionLabel(item.criterion)}: ${escapeTableText(item.title)} on \`${escapeTableText(item.selector)}\` (${addressOf(item, input.repoPath)})`,
      );
    }
  }
  out.push("");
  const introduced = verification.after > verification.before ? verification.after - verification.before : 0;
  if (verification.note) {
    out.push(`**Check before merging:** ${escapeTableText(verification.note)}`);
  } else if (introduced === 0) {
    out.push("**Nothing new appeared on these pages after the patch.** The re-scan counts every finding, not only the ones in the table.");
  } else {
    out.push(
      `**${introduced} more failure(s) appeared on these pages after the patch.** That is a regression; do not merge this until it is understood.`,
    );
  }
  out.push("");

  // 5. What this is not, and who decides.
  out.push("## Before you merge");
  out.push("");
  out.push("This pull request is a draft on purpose, and merging is a human decision. AccessPatch does not certify accessibility compliance, and this change is not evidence that the store meets WCAG 2.2 AA, the ADA, the European Accessibility Act or any other standard.");
  out.push("");
  out.push(
    "What it does say is narrower: these specific failures were found on this sample of pages, this diff is a proposed fix for the ones in the table, and re-scanning the patched copy is where those numbers come from. A person should read the diff, run the store's own tests, and look at the pages a machine cannot see: anything behind a login, a checkout, a captcha, or content that needs judgement about what it means.",
  );
  out.push("");
  out.push(
    "No overlay was added. Every change here is in the store's own source, so it survives the next release instead of being re-applied to the page at runtime.",
  );
  out.push("");
  out.push("---");
  out.push("");
  const scope = input.repoPath ? `\`${input.repoPath.replace(/\/+$/, "")}\`` : "the repository root";
  out.push(
    `<sub>Generated by AccessPatch ${input.toolVersion ?? model.toolVersion} from a scan of ${model.entryUrl}, applied to ${scope}. Branch \`${input.branch}\` into \`${input.base}\`. Nothing here was merged or applied to a live site.</sub>`,
  );
  out.push("");

  const body = out.join("\n");
  assertNoClaims(body);
  return body;
}
