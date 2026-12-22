/**
 * The seam between AccessPatch and a code host.
 *
 * Everything that touches GitHub goes through `PullRequestClient`, so the whole
 * flow can run against a fake in tests with no network and no writes anywhere
 * real. The git work (clone, apply, commit) stays in the opener because it is
 * the same for any host; only the push and the API calls are behind this.
 */

export interface RepositoryRef {
  owner: string;
  repo: string;
  defaultBranch: string;
  htmlUrl: string;
}

export interface PullRequestRef {
  number: number;
  /** GraphQL node id, when the host gave us one. */
  nodeId?: string;
  url: string;
  title: string;
  body: string;
  draft: boolean;
  head: string;
  base: string;
}

export interface IssueComment {
  id: number;
  nodeId?: string;
  body: string;
  author: string;
  url: string;
}

export interface PushRequest {
  /** A local checkout with the commit already made. */
  dir: string;
  /** The branch to create or update on the remote. */
  branch: string;
}

export interface PullRequestClient {
  readonly kind: "github" | "fake";
  getRepository(): Promise<RepositoryRef>;
  getBranchSha(branch: string): Promise<string | null>;
  pushBranch(request: PushRequest): Promise<{ sha: string }>;
  findOpenPullRequest(input: { head: string; base: string }): Promise<PullRequestRef | null>;
  openPullRequest(input: { head: string; base: string; title: string; body: string; draft: boolean }): Promise<PullRequestRef>;
  updatePullRequest(number: number, input: { body?: string; title?: string }): Promise<PullRequestRef>;
  getViewer(): Promise<{ login: string }>;
  listComments(issueNumber: number): Promise<IssueComment[]>;
  createComment(issueNumber: number, body: string): Promise<IssueComment>;
  updateComment(commentId: number, body: string): Promise<IssueComment>;
}

/** No token in the environment. The message never contains a token. */
export class MissingTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingTokenError";
  }
}

/** The patch did not apply to the base branch. Nothing was pushed. */
export class PatchDoesNotApplyError extends Error {
  readonly files: string[];
  readonly detail: string;

  constructor(message: string, files: string[], detail: string) {
    super(message);
    this.name = "PatchDoesNotApplyError";
    this.files = files;
    this.detail = detail;
  }
}

/** A code host refused a call. The message is redacted before it is built. */
export class PullRequestError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "PullRequestError";
    this.status = status;
  }
}

export function parseRepositorySlug(slug: string): { owner: string; repo: string } {
  const cleaned = slug.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const parts = cleaned.split("/");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new PullRequestError(`Expected a repository as owner/name, got "${slug}".`);
  }
  return { owner: parts[0], repo: parts[1] };
}
