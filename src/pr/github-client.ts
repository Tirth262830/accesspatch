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
 * The real client: the REST API for everything except the push, which git does.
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
  html_url: string;
  title: string;
  body: string | null;
  draft: boolean;
  head: { ref: string };
  base: { ref: string };
}

interface ApiComment {
  id: number;
  body: string | null;
  html_url: string;
  user: { login: string } | null;
}

export class GitHubApiClient implements PullRequestClient {
  readonly kind = "github" as const;

  private readonly owner: string;
  private readonly repo: string;
  private readonly token: string;
  private readonly apiBase: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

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
    const created = await this.request<ApiPull>("POST", `${this.repoPath}/pulls`, {
      title: input.title,
      body: input.body,
      head: input.head,
      base: input.base,
      draft: input.draft,
    });
    return this.mapPull(created);
  }

  async updatePullRequest(number: number, input: { body?: string; title?: string }): Promise<PullRequestRef> {
    const updated = await this.request<ApiPull>("PATCH", `${this.repoPath}/pulls/${number}`, {
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.title === undefined ? {} : { title: input.title }),
    });
    return this.mapPull(updated);
  }

  async getViewer(): Promise<{ login: string }> {
    const payload = await this.request<{ login: string }>("GET", "/user");
    return { login: payload.login };
  }

  private mapComment(comment: ApiComment): IssueComment {
    return {
      id: comment.id,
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
    const created = await this.request<ApiComment>("POST", `${this.repoPath}/issues/${issueNumber}/comments`, { body });
    return this.mapComment(created);
  }

  async updateComment(commentId: number, body: string): Promise<IssueComment> {
    const updated = await this.request<ApiComment>("PATCH", `${this.repoPath}/issues/comments/${commentId}`, { body });
    return this.mapComment(updated);
  }
}
