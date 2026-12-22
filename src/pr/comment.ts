import { criterionLabel } from "../wcag.js";
import type { ReportModel } from "../report/model.js";
import { assertNoClaims } from "../report/claims.js";
import { escapeTableText } from "./diff-summary.js";
import type { PullRequestClient } from "./types.js";

/**
 * The pull_request Action's comment.
 *
 * It carries a hidden marker so a later run on a new commit can find its own
 * previous comment and edit it. A pull request gets one findings comment that
 * stays current, not a stack of them, and the search only ever matches a
 * comment this token's own account wrote with that marker in it.
 */

export const SCAN_COMMENT_MARKER = "<!-- accesspatch-scan -->";
const MAX_ROWS = 25;

function pageLabel(finding: { pageSource?: string; pageUrl: string }): string {
  if (finding.pageSource) return finding.pageSource.split("/").pop() ?? finding.pageSource;
  try {
    const url = new URL(finding.pageUrl);
    return url.pathname && url.pathname !== "/" ? url.pathname : url.host;
  } catch {
    return finding.pageUrl;
  }
}

export interface FindingsCommentInput {
  model: ReportModel;
  /** The commit this comment describes, shown so a reviewer knows it is current. */
  commit?: string;
  /** Where the full report was uploaded, if it was. */
  artifactUrl?: string;
}

export function buildFindingsComment(input: FindingsCommentInput): string {
  const { model } = input;
  const out: string[] = [];
  const criteria = new Set(model.findings.map((f) => f.criterion)).size;

  out.push(SCAN_COMMENT_MARKER);
  out.push("### AccessPatch scan");
  out.push("");
  out.push(
    `${model.pages.length} page(s) scanned, ${model.findings.length} automated failure(s) across ${criteria} WCAG success criteria.`,
  );
  out.push("");

  if (model.findings.length === 0) {
    out.push("These checks found nothing on this sample of pages. That is a result about this sample, not a verdict on the site.");
  } else {
    out.push("| WCAG criterion | Impact | Element | Page |");
    out.push("| --- | --- | --- | --- |");
    for (const finding of model.findings.slice(0, MAX_ROWS)) {
      out.push(
        `| ${escapeTableText(criterionLabel(finding.criterion))} | ${finding.impact} | \`${escapeTableText(finding.selector)}\` | \`${escapeTableText(pageLabel(finding))}\` |`,
      );
    }
    if (model.findings.length > MAX_ROWS) {
      out.push("");
      out.push(`${model.findings.length - MAX_ROWS} more are in the run's report.`);
    }
  }
  out.push("");
  out.push(
    "This is a list of specific failures found by automated checks on a sample of pages. It does not certify compliance and does not call the site accessible. A person should review the pages, including everything a machine cannot see: behind a login, a checkout, a captcha, or content that needs judgement about what it means.",
  );
  out.push("");
  const details = [`AccessPatch ${model.toolVersion}`];
  if (input.commit) details.push(`commit \`${input.commit.slice(0, 7)}\``);
  if (input.artifactUrl) details.push(`[full report](${input.artifactUrl})`);
  out.push(`<sub>${details.join(" · ")}</sub>`);

  const body = out.join("\n");
  assertNoClaims(body);
  return body;
}

export interface CommentUpsertResult {
  action: "created" | "updated";
  id: number;
}

/**
 * Who is posting. A personal token can ask (`GET /user`); the Actions
 * installation token cannot, and refuses with 403. When the identity is
 * unknown, an existing comment only counts as ours if it was written by a bot
 * account, so a person's comment that happens to carry the marker is never
 * edited.
 */
async function resolveViewer(client: PullRequestClient): Promise<string | null> {
  try {
    const viewer = await client.getViewer();
    return viewer.login || null;
  } catch {
    return null;
  }
}

/**
 * One comment per pull request. The previous run's comment is edited in place
 * when it is ours and carries the marker; anything else is left alone and a new
 * comment is created.
 */
export async function upsertScanComment(
  client: PullRequestClient,
  issueNumber: number,
  body: string,
): Promise<CommentUpsertResult> {
  if (!body.startsWith(SCAN_COMMENT_MARKER)) {
    throw new Error(`A scan comment must start with ${SCAN_COMMENT_MARKER} so a later run can find it again.`);
  }
  const viewer = await resolveViewer(client);
  const comments = await client.listComments(issueNumber);
  const marked = comments.filter((comment) => comment.body.includes(SCAN_COMMENT_MARKER));
  const mine = viewer ? marked.filter((comment) => comment.author === viewer) : marked.filter((comment) => comment.author.endsWith("[bot]"));
  const existing = mine[mine.length - 1];
  if (existing) {
    const updated = await client.updateComment(existing.id, body);
    return { action: "updated", id: updated.id };
  }
  const created = await client.createComment(issueNumber, body);
  return { action: "created", id: created.id };
}
