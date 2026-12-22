import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { redact } from "./token.js";
import {
  PullRequestError,
  type IssueComment,
  type PullRequestClient,
  type PullRequestRef,
  type PushRequest,
  type RepositoryRef,
} from "./types.js";

/**
 * The real client: the API for everything except the push, which git does.
 *
 * Pull request creation goes through GraphQL first and falls back to REST. That
 * is not fussiness: a fine-grained token can be accepted by GraphQL and refused
 * by the REST pull request routes ("Resource not accessible by personal access
 * token") while still being allowed to push. Everything else tries REST first
 * and falls back to GraphQL on a refusal, so a token or installation that only
 * speaks one of them still works.
 *
 * The token is never written to disk and never put in a URL. The push gets it
 * through an askpass helper that reads it from the child process environment,
 * and every error message is passed through `redact()` before it is thrown, so
 * a failing request cannot print the token into a log or a report.
 */

export interface GitHubClientOptions {
  owner: string;
  repo: string;
  token: string;
  apiBase?: string;
  fetchImpl?: typeof fetch;
  /** How long a single API call may take. */
  timeoutMs?: number;
}

interface ApiPull {
  number: number;
  node_id?: string;
  html_url: string;
  title: string;
  body: string | null;
  draft: boolean;
  head: { ref: string };
  base: { ref: string };
}

interface ApiComment {
  id: number;
  node_id?: string;
  body: string | null;
  html_url: string;
  user: { login: string } | null;
}

interface GraphQlPull {
  id: string;
  number: number;
  url: string;
  title: string;
  body: string;
  isDraft: boolean;
  headRefName: string;
  baseRefName: string;
}

const PULL_FIELDS = "id number url title body isDraft headRefName baseRefName";

const CREATE_PULL = `mutation($input: CreatePullRequestInput!) {
  createPullRequest(input: $input) { pullRequest { ${PULL_FIELDS} } }
}`;

const UPDATE_PULL = `mutation($input: UpdatePullRequestInput!) {
  updatePullRequest(input: $input) { pullRequest { ${PULL_FIELDS} } }
}`;

const ADD_COMMENT = `mutation($input: AddCommentInput!) {
  addComment(input: $input) { commentEdge { node { id } } }
}`;

const UPDATE_COMMENT = `mutation($input: UpdateIssueCommentInput!) {
  updateIssueComment(input: $input) { issueComment { id body } }
}`;

const PR_NODE_ID = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) { pullRequest(number: $number) { id } }
}`;

export class GitHubApiClient implements PullRequestClient {
  readonly kind = "github" as const;

  private readonly owner: string;
  private readonly repo: string;
  private readonly token: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;
  private repositoryNodeIdCache: string | null = null;

  constructor(options: GitHubClientOptions) {
    this.owner = options.owner;
    this.repo = options.repo;
    this.token = options.token;
    this.apiBase = (options.apiBase ?? "https://api.github.com").replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private get repoPath(): string {
    return `/repos/${this.owner}/${this.repo}`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(`${this.apiBase}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "accesspatch",
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        let detail = "";
        try {
          const payload = (await response.json()) as { message?: string };
          detail = payload.message ?? "";
        } catch {
          detail = await response.text().catch(() => "");
        }
        throw new PullRequestError(
          redact(`GitHub refused ${method} ${path}: ${response.status} ${detail}`.trim(), this.token),
          response.status,
        );
      }

      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    } catch (error) {
      if (error instanceof PullRequestError) throw error;
      throw new PullRequestError(redact(`GitHub call failed: ${(error as Error).message}`, this.token));
    } finally {
      clearTimeout(timer);
    }
  }

  private async graphql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
    const payload = await this.request<{ data?: T; errors?: { message: string }[] }>("POST", "/graphql", {
      query,
      variables,
    });
    if (payload.errors && payload.errors.length > 0) {
      throw new PullRequestError(
        redact(`GitHub GraphQL refused the request: ${payload.errors.map((error) => error.message).join("; ")}`, this.token),
      );
    }
    if (!payload.data) {
      throw new PullRequestError(redact("GitHub GraphQL returned no data.", this.token));
    }
    return payload.data;
  }

  private mapGraphQlPull(pull: GraphQlPull): PullRequestRef {
    return {
      number: pull.number,
      nodeId: pull.id,
      url: pull.url,
      title: pull.title,
      body: pull.body ?? "",
      draft: pull.isDraft,
      head: pull.headRefName,
      base: pull.baseRefName,
    };
  }

  private async repositoryNodeId(): Promise<string> {
    if (this.repositoryNodeIdCache) return this.repositoryNodeIdCache;
    const repo = await this.request<{ node_id: string }>("GET", this.repoPath);
    this.repositoryNodeIdCache = repo.node_id;
    return repo.node_id;
  }

  private async pullRequestNodeId(number: number): Promise<string> {
    const data = await this.graphql<{ repository: { pullRequest: { id: string } | null } }>(PR_NODE_ID, {
      owner: this.owner,
      name: this.repo,
      number,
    });
    const id = data.repository?.pullRequest?.id;
    if (!id) throw new PullRequestError(`No pull request #${number} to update.`);
    return id;
  }

  async getRepository(): Promise<RepositoryRef> {
    const payload = await this.request<{ full_name: string; default_branch: string; html_url: string }>(
      "GET",
      this.repoPath,
    );
    const [owner, repo] = payload.full_name.split("/");
    return { owner: owner ?? this.owner, repo: repo ?? this.repo, defaultBranch: payload.default_branch, htmlUrl: payload.html_url };
  }

  async getBranchSha(branch: string): Promise<string | null> {
    try {
      const payload = await this.request<{ object: { sha: string } }>(
        "GET",
        `${this.repoPath}/git/ref/heads/${encodeURIComponent(branch)}`,
      );
      return payload.object.sha;
    } catch (error) {
      if (error instanceof PullRequestError && error.status === 404) return null;
      throw error;
    }
  }

  async pushBranch(request: PushRequest): Promise<{ sha: string }> {
    const helperDir = await mkdtemp(join(tmpdir(), "accesspatch-push-"));
    const helper = join(helperDir, "askpass.sh");
    // The helper reads the token from the environment of this one child process.
    // Nothing is written to the checkout and nothing is put in a remote URL.
    await writeFile(
      helper,
      '#!/bin/sh\ncase "$1" in\n  *sername*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "$ACCESS_PATCH_GIT_TOKEN" ;;\nesac\n',
      { mode: 0o700 },
    );
    try {
      execFileSync(
        "git",
        ["-c", "credential.helper=", "push", "--quiet", "origin", `${request.branch}:${request.branch}`],
        {
          cwd: request.dir,
          encoding: "utf8",
          stdio: "pipe",
          env: {
            ...process.env,
            GIT_ASKPASS: helper,
            GIT_TERMINAL_PROMPT: "0",
            ACCESS_PATCH_GIT_TOKEN: this.token,
          },
        },
      );
      const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: request.dir, encoding: "utf8" }).trim();
      return { sha };
    } catch (error) {
      const stderr = String((error as { stderr?: string }).stderr ?? "");
      const message = redact((stderr || (error as Error).message).trim().split("\n").slice(0, 4).join("\n"), this.token);
      throw new PullRequestError(`Push to ${request.branch} failed: ${message}`);
    } finally {
      await rm(helperDir, { recursive: true, force: true });
    }
  }

  private mapPull(pull: ApiPull): PullRequestRef {
    return {
      number: pull.number,
      nodeId: pull.node_id,
      url: pull.html_url,
      title: pull.title,
      body: pull.body ?? "",
      draft: pull.draft,
      head: pull.head.ref,
      base: pull.base.ref,
    };
  }

  async findOpenPullRequest(input: { head: string; base: string }): Promise<PullRequestRef | null> {
    const query = `?state=open&head=${encodeURIComponent(`${this.owner}:${input.head}`)}&base=${encodeURIComponent(input.base)}`;
    const pulls = await this.request<ApiPull[]>("GET", `${this.repoPath}/pulls${query}`);
    return pulls.length > 0 ? this.mapPull(pulls[0]) : null;
  }

  async openPullRequest(input: {
    head: string;
    base: string;
    title: string;
    body: string;
    draft: boolean;
  }): Promise<PullRequestRef> {
    let graphQlError: Error | null = null;
    try {
      const repositoryId = await this.repositoryNodeId();
      const data = await this.graphql<{ createPullRequest: { pullRequest: GraphQlPull } }>(CREATE_PULL, {
        input: {
          repositoryId,
          baseRefName: input.base,
          headRefName: input.head,
          title: input.title,
          body: input.body,
          draft: input.draft,
        },
      });
      return this.mapGraphQlPull(data.createPullRequest.pullRequest);
    } catch (error) {
      graphQlError = error as Error;
    }

    // Before falling back, check whether the pull request exists anyway: a lost
    // response must not become a second pull request.
    const existing = await this.findOpenPullRequest({ head: input.head, base: input.base }).catch(() => null);
    if (existing) return existing;

    try {
      const created = await this.request<ApiPull>("POST", `${this.repoPath}/pulls`, {
        title: input.title,
        body: input.body,
        head: input.head,
        base: input.base,
        draft: input.draft,
      });
      return this.mapPull(created);
    } catch (error) {
      throw new PullRequestError(
        `${(error as Error).message}\n\nGraphQL said: ${graphQlError.message}`,
        (error as PullRequestError).status,
      );
    }
  }

  async updatePullRequest(number: number, input: { body?: string; title?: string }): Promise<PullRequestRef> {
    try {
      const updated = await this.request<ApiPull>("PATCH", `${this.repoPath}/pulls/${number}`, {
        ...(input.body === undefined ? {} : { body: input.body }),
        ...(input.title === undefined ? {} : { title: input.title }),
      });
      return this.mapPull(updated);
    } catch (error) {
      if (!(error instanceof PullRequestError) || error.status !== 403) throw error;
      const pullRequestId = await this.pullRequestNodeId(number);
      const data = await this.graphql<{ updatePullRequest: { pullRequest: GraphQlPull } }>(UPDATE_PULL, {
        input: {
          pullRequestId,
          ...(input.body === undefined ? {} : { body: input.body }),
          ...(input.title === undefined ? {} : { title: input.title }),
        },
      });
      return this.mapGraphQlPull(data.updatePullRequest.pullRequest);
    }
  }

  async getViewer(): Promise<{ login: string }> {
    const payload = await this.request<{ login: string }>("GET", "/user");
    return { login: payload.login };
  }

  private mapComment(comment: ApiComment): IssueComment {
    return {
      id: comment.id,
      nodeId: comment.node_id,
      body: comment.body ?? "",
      author: comment.user?.login ?? "",
      url: comment.html_url,
    };
  }

  async listComments(issueNumber: number): Promise<IssueComment[]> {
    const comments = await this.request<ApiComment[]>(
      "GET",
      `${this.repoPath}/issues/${issueNumber}/comments?per_page=100`,
    );
    return comments.map((comment) => this.mapComment(comment));
  }

  async createComment(issueNumber: number, body: string): Promise<IssueComment> {
    try {
      const created = await this.request<ApiComment>("POST", `${this.repoPath}/issues/${issueNumber}/comments`, { body });
      return this.mapComment(created);
    } catch (error) {
      if (!(error instanceof PullRequestError) || error.status !== 403) throw error;
      const subjectId = await this.pullRequestNodeId(issueNumber);
      const data = await this.graphql<{ addComment: { commentEdge: { node: { id: string } } } }>(ADD_COMMENT, {
        input: { subjectId, body },
      });
      return { id: 0, nodeId: data.addComment.commentEdge.node.id, body, author: "", url: "" };
    }
  }

  async updateComment(commentId: number, body: string): Promise<IssueComment> {
    try {
      const updated = await this.request<ApiComment>("PATCH", `${this.repoPath}/issues/comments/${commentId}`, { body });
      return this.mapComment(updated);
    } catch (error) {
      if (!(error instanceof PullRequestError) || error.status !== 403) throw error;
      // The comment's node id is the only handle GraphQL accepts here.
      const comments = await this.request<ApiComment[]>("GET", `${this.repoPath}/issues/comments/${commentId}`);
      const nodeId = (comments as unknown as ApiComment).node_id;
      if (!nodeId) throw error;
      await this.graphql(UPDATE_COMMENT, { input: { id: nodeId, body } });
      return { id: commentId, nodeId, body, author: "", url: "" };
    }
  }
}
