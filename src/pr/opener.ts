import { execFileSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { stageEvidence, type EvidenceImage } from "./evidence.js";
import { createGitAuth } from "./git-auth.js";
import { PatchDoesNotApplyError, PullRequestError, type PullRequestClient } from "./types.js";

/**
 * The pull request flow, in the order it must happen:
 *
 *   clone at the base -> apply the patch (or stop) -> commit -> push a new
 *   branch -> open a draft pull request against the base.
 *
 * Three rules are structural rather than advisory:
 *
 * - The patch is checked with `git apply --check` before anything is committed,
 *   and a patch that does not apply throws instead of being improvised around.
 * - The branch is always new, the base is never written to, and nothing here
 *   force-pushes: `pushBranch` sends `branch:branch` with no `+` and no
 *   `--force`.
 * - The pull request is always a draft. There is no option that opens one ready
 *   to merge, and nothing in this codebase merges.
 */

export type CheckoutSource = { kind: "clone" } | { kind: "local"; dir: string };

export interface OpenPullRequestInput {
  client: PullRequestClient;
  base: string;
  branch: string;
  commitMessage: string;
  /** A unified diff, as written by `writePatches()`. */
  patchPath: string;
  /** Where the site source lives inside the repository. Empty means the root. */
  repoPath?: string;
  checkout: CheckoutSource;
  scratchDir: string;
  images?: EvidenceImage[];
  evidenceCommitMessage?: string;
  renderTitle: () => string;
  renderBody: (context: { headSha: string; images: EvidenceImage[] }) => string;
  /** A token for a private repository's clone and push. Never written to the checkout. */
  token?: string;
  /** Prepare and check everything, then stop before pushing anything. */
  dryRun?: boolean;
  log?: (line: string) => void;
}

export interface OpenedPullRequest {
  branch: string;
  base: string;
  headSha: string;
  number: number | null;
  url: string | null;
  draft: boolean;
  reused: boolean;
  pushed: boolean;
  dryRun: boolean;
  title: string;
  body: string;
  evidencePaths: string[];
}

const IDENTITY = ["-c", "user.name=AccessPatch", "-c", "user.email=accesspatch@users.noreply.github.com"];

function git(args: string[], cwd: string, env: NodeJS.ProcessEnv): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
    env,
  });
}

function normaliseRepoPath(repoPath?: string): string {
  return (repoPath ?? "").replace(/^\.?\/+/, "").replace(/\/+$/, "");
}

function failingFiles(detail: string): string[] {
  const files = new Set<string>();
  for (const line of detail.split("\n")) {
    const match = /error:\s+patch failed:\s+([^:\s]+):\d+/.exec(line);
    if (match) files.add(match[1]);
  }
  return [...files];
}

function changedSomething(dir: string, env: NodeJS.ProcessEnv): boolean {
  return git(["status", "--porcelain"], dir, env).trim().length > 0;
}

export async function openDraftPullRequest(input: OpenPullRequestInput): Promise<OpenedPullRequest> {
  const log = input.log ?? (() => {});
  if (input.branch === input.base) {
    throw new PullRequestError(
      `Refusing to work on "${input.base}": AccessPatch opens a new branch and never commits to the base branch.`,
    );
  }

  const repo = await input.client.getRepository();
  const auth = await createGitAuth(input.token);
  const env = auth.env;
  const work = join(input.scratchDir, "repo");
  await mkdir(input.scratchDir, { recursive: true });
  await rm(work, { recursive: true, force: true });

  try {
  if (input.checkout.kind === "clone") {
    const url = `https://github.com/${repo.owner}/${repo.repo}.git`;
    log(`Cloning ${repo.owner}/${repo.repo} at ${input.base}`);
    git(["clone", "--quiet", "--depth", "1", "--branch", input.base, url, work], input.scratchDir, env);
    git(["checkout", "-q", "-b", input.branch], work, env);
  } else {
    await cp(input.checkout.dir, work, { recursive: true });
    git(["checkout", "-q", "-B", input.branch], work, env);
  }

  const directory = normaliseRepoPath(input.repoPath);
  const applyArgs = (check: boolean): string[] => {
    const args = ["apply", "--whitespace=nowarn"];
    if (check) args.push("--check");
    if (directory) args.push(`--directory=${directory}`);
    args.push(input.patchPath);
    return args;
  };

  try {
    git(applyArgs(true), work, env);
  } catch (error) {
    const stderr = String((error as { stderr?: string }).stderr ?? "");
    const detail = (stderr || (error as Error).message).trim();
    const files = failingFiles(detail);
    throw new PatchDoesNotApplyError(
      `The patch does not apply cleanly to ${input.base}${directory ? ` at ${directory}` : ""}. Nothing was pushed and no pull request was opened. ` +
        `That usually means the base branch moved since the scan: re-run the scan against the current ${input.base}.` +
        (files.length ? ` Files that did not apply: ${files.join(", ")}.` : ""),
      files,
      detail.split("\n").slice(0, 6).join("\n"),
    );
  }

  git(applyArgs(false), work, env);
  git(["add", "-A"], work, env);
  if (!changedSomething(work, env)) {
    throw new PullRequestError(
      "The patch applied but changed nothing in the checkout, so there is nothing to open a pull request for.",
    );
  }
  git([...IDENTITY, "commit", "-q", "-m", input.commitMessage], work, env);

  let evidencePaths: string[] = [];
  const images = input.images ?? [];
  if (images.length > 0) {
    evidencePaths = await stageEvidence(work, images);
    // -f because a store's .gitignore may exclude dot-directories; evidence that
    // silently does not get committed would leave broken images in the body.
    git(["add", "-f", ...evidencePaths], work, env);
    git(
      [
        ...IDENTITY,
        "commit",
        "-q",
        "-m",
        input.evidenceCommitMessage ??
          "chore(accesspatch): add the before and after screenshots for this scan\n\nEvidence only. This commit can be dropped before merging.",
      ],
      work,
      env,
    );
  }

  const title = input.renderTitle();

  if (input.dryRun) {
    log("Dry run: the patch applies and the commit is built. Nothing was pushed and no pull request was opened.");
    return {
      branch: input.branch,
      base: input.base,
      headSha: "dry-run",
      number: null,
      url: null,
      draft: true,
      reused: false,
      pushed: false,
      dryRun: true,
      title,
      body: input.renderBody({ headSha: input.branch, images }),
      evidencePaths,
    };
  }

  // The branch name carries a hash of the patch, so a branch that already exists
  // holds the same change. Push once and reuse it: AccessPatch never force-pushes,
  // and a second push of a new commit on the same base would be rejected anyway.
  const alreadyPushed = await input.client.getBranchSha(input.branch);
  let sha: string;
  if (alreadyPushed) {
    log(`Branch ${input.branch} is already on the remote at ${alreadyPushed.slice(0, 7)}; reusing it instead of pushing again.`);
    sha = alreadyPushed;
  } else {
    log(`Pushing ${input.branch}`);
    sha = (await input.client.pushBranch({ dir: work, branch: input.branch })).sha;
  }
  const body = input.renderBody({ headSha: sha, images });

  const existing = await input.client.findOpenPullRequest({ head: input.branch, base: input.base });
  if (existing) {
    log(`Updating the open pull request #${existing.number}`);
    const updated = await input.client.updatePullRequest(existing.number, { title, body });
    return {
      branch: input.branch,
      base: input.base,
      headSha: sha,
      number: updated.number,
      url: updated.url,
      draft: updated.draft,
      reused: true,
      pushed: !alreadyPushed,
      dryRun: false,
      title,
      body,
      evidencePaths,
    };
  }

  let opened;
  try {
    opened = await input.client.openPullRequest({
      head: input.branch,
      base: input.base,
      title,
      body,
      draft: true,
    });
  } catch (error) {
    // A 403 here is almost always the token's permissions rather than the code,
    // and the branch is already pushed, so say what to fix and what survived.
    if (error instanceof PullRequestError && error.status === 403) {
      throw new PullRequestError(
        `${error.message}\n\nThe token can push but it cannot open pull requests: it needs "Pull requests: read and write" on this repository. ` +
          `The branch ${input.branch} (${sha}) is pushed, so nothing is lost: give the token that permission and run the same command again.`,
        403,
      );
    }
    throw error;
  }
  if (opened.draft !== true) {
    throw new PullRequestError(
      `The pull request was opened but not as a draft: ${opened.url}. Convert it to a draft before anyone reviews it.`,
    );
  }
  return {
    branch: input.branch,
    base: input.base,
    headSha: sha,
    number: opened.number,
    url: opened.url,
    draft: opened.draft,
    reused: false,
    pushed: !alreadyPushed,
    dryRun: false,
    title,
    body,
    evidencePaths,
  };
  } finally {
    await auth.cleanup();
  }
}
