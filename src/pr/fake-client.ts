import type {
  IssueComment,
  PullRequestClient,
  PullRequestRef,
  PushRequest,
  RepositoryRef,
} from "./types.js";

/**
 * A GitHub client that talks to nothing. It records every call and returns
 * plausible answers, so the whole flow can be exercised in tests with no
 * network, no token and no writes anywhere.
 */

export interface FakeClientOptions {
  owner?: string;
  repo?: string;
  defaultBranch?: string;
  viewerLogin?: string;
  comments?: IssueComment[];
  pullRequests?: PullRequestRef[];
  /** Branches that already exist on the "remote", with their head sha. */
  branches?: Record<string, string>;
  /** Make `getViewer()` fail, the way an Actions installation token does. */
  viewerUnavailable?: boolean;
}

export interface RecordedCall {
  method: string;
  input: unknown;
}

export class FakeGitHubClient implements PullRequestClient {
  readonly kind = "fake" as const;
  readonly calls: RecordedCall[] = [];
  comments: IssueComment[];
  pullRequests: PullRequestRef[];

  private readonly owner: string;
  private readonly repo: string;
  private readonly defaultBranch: string;
  private readonly viewerLogin: string;
  private readonly branches: Record<string, string>;
  private readonly viewerUnavailable: boolean;
  private shaCounter = 0;
  private commentCounter = 1000;

  constructor(options: FakeClientOptions = {}) {
    this.owner = options.owner ?? "example-store";
    this.repo = options.repo ?? "storefront";
    this.defaultBranch = options.defaultBranch ?? "main";
    this.viewerLogin = options.viewerLogin ?? "accesspatch-bot";
    this.branches = { ...(options.branches ?? {}) };
    this.viewerUnavailable = options.viewerUnavailable ?? false;
    this.comments = options.comments ? [...options.comments] : [];
    this.pullRequests = options.pullRequests ? [...options.pullRequests] : [];
  }

  private record(method: string, input: unknown): void {
    this.calls.push({ method, input });
  }

  calledMethods(): string[] {
    return this.calls.map((call) => call.method);
  }

  callsTo(method: string): unknown[] {
    return this.calls.filter((call) => call.method === method).map((call) => call.input);
  }

  async getRepository(): Promise<RepositoryRef> {
    this.record("getRepository", {});
    return {
      owner: this.owner,
      repo: this.repo,
      defaultBranch: this.defaultBranch,
      htmlUrl: `https://github.com/${this.owner}/${this.repo}`,
    };
  }

  async getBranchSha(branch: string): Promise<string | null> {
    this.record("getBranchSha", { branch });
    if (this.branches[branch]) return this.branches[branch];
    return branch === this.defaultBranch ? "b".repeat(40) : null;
  }

  async pushBranch(request: PushRequest): Promise<{ sha: string }> {
    this.record("pushBranch", { dir: request.dir, branch: request.branch });
    this.shaCounter += 1;
    return { sha: this.shaCounter.toString(16).padStart(40, "0") };
  }

  async findOpenPullRequest(input: { head: string; base: string }): Promise<PullRequestRef | null> {
    this.record("findOpenPullRequest", input);
    const found = this.pullRequests.find((pr) => pr.head === input.head && pr.base === input.base);
    return found ?? null;
  }

  async openPullRequest(input: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<PullRequestRef> {
    this.record("openPullRequest", input);
    const number = this.pullRequests.length + 1;
    const created: PullRequestRef = {
      number,
      url: `https://github.com/${this.owner}/${this.repo}/pull/${number}`,
      title: input.title,
      body: input.body,
      draft: input.draft,
      head: input.head,
      base: input.base,
    };
    this.pullRequests.push(created);
    return created;
  }

  async updatePullRequest(number: number, input: { body?: string; title?: string }): Promise<PullRequestRef> {
    this.record("updatePullRequest", { number, ...input });
    const existing = this.pullRequests.find((pr) => pr.number === number);
    if (!existing) throw new Error(`No pull request #${number} in the fake client.`);
    if (input.body !== undefined) existing.body = input.body;
    if (input.title !== undefined) existing.title = input.title;
    return existing;
  }

  async getViewer(): Promise<{ login: string }> {
    this.record("getViewer", {});
    if (this.viewerUnavailable) {
      throw new Error("GitHub refused GET /user: 403 Resource not accessible by integration");
    }
    return { login: this.viewerLogin };
  }

  async listComments(issueNumber: number): Promise<IssueComment[]> {
    this.record("listComments", { issueNumber });
    return [...this.comments];
  }

  async createComment(issueNumber: number, body: string): Promise<IssueComment> {
    this.record("createComment", { issueNumber, body });
    this.commentCounter += 1;
    const created: IssueComment = {
      id: this.commentCounter,
      body,
      author: this.viewerLogin,
      url: `https://github.com/${this.owner}/${this.repo}/pull/${issueNumber}#issuecomment-${this.commentCounter}`,
    };
    this.comments.push(created);
    return created;
  }

  async updateComment(commentId: number, body: string): Promise<IssueComment> {
    this.record("updateComment", { commentId, body });
    const existing = this.comments.find((comment) => comment.id === commentId);
    if (!existing) throw new Error(`No comment ${commentId} in the fake client.`);
    existing.body = body;
    return existing;
  }
}
