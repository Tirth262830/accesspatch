import { describe, expect, it } from "vitest";
import { GitHubApiClient } from "../src/pr/github-client.js";
import { PullRequestError } from "../src/pr/types.js";

/**
 * The real client, with the network replaced by a fake fetch. These tests exist
 * because the token that shipped this feature is accepted by GraphQL and
 * refused by the REST pull request routes, so the order of the two attempts is
 * part of the contract.
 */

interface Recorded {
  url: string;
  method: string;
  body: Record<string, unknown> | undefined;
}

function fakeFetch(handlers: Record<string, (body: Record<string, unknown> | undefined) => { status: number; body: unknown }>) {
  const calls: Recorded[] = [];
  const impl = (async (url: unknown, init: RequestInit | undefined) => {
    const href = String(url);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
    calls.push({ url: href, method, body });
    const key = Object.keys(handlers).find((pattern) => {
      const [maybeMethod, maybePath] = pattern.includes(" ") ? pattern.split(" ") : [null, pattern];
      return href.includes(maybePath) && (maybeMethod === null || maybeMethod === method);
    });
    const handler = key ? handlers[key] : undefined;
    const result = handler ? handler(body) : { status: 404, body: { message: "Not Found" } };
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      json: async () => result.body,
      text: async () => JSON.stringify(result.body),
    } as unknown as Response;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const repo = { node_id: "R_repo", full_name: "example-store/storefront", default_branch: "main", html_url: "https://github.com/example-store/storefront" };
const graphQlPull = {
  id: "PR_node",
  number: 9,
  url: "https://github.com/example-store/storefront/pull/9",
  title: "AccessPatch: 3 failures addressed",
  body: "the body",
  isDraft: true,
  headRefName: "accesspatch/x-20261222-abc123",
  baseRefName: "main",
};

const input = {
  head: "accesspatch/x-20261222-abc123",
  base: "main",
  title: "AccessPatch: 3 failures addressed",
  body: "the body",
  draft: true,
};

function client(handlers: Parameters<typeof fakeFetch>[0]) {
  const { impl, calls } = fakeFetch(handlers);
  return {
    client: new GitHubApiClient({ owner: "example-store", repo: "storefront", token: "tok-secret", fetchImpl: impl }),
    calls,
  };
}

describe("creating a pull request", () => {
  it("asks GraphQL first, as a draft, with the title and body it was given", async () => {
    const { client: api, calls } = client({
      "GET /repos/example-store/storefront": () => ({ status: 200, body: repo }),
      "POST /graphql": () => ({ status: 200, body: { data: { createPullRequest: { pullRequest: graphQlPull } } } }),
    });

    const opened = await api.openPullRequest(input);

    const graphQl = calls.find((call) => call.url.endsWith("/graphql"));
    expect(graphQl).toBeDefined();
    const variables = graphQl?.body?.variables as { input: Record<string, unknown> };
    expect(variables.input).toMatchObject({
      repositoryId: "R_repo",
      baseRefName: "main",
      headRefName: input.head,
      title: input.title,
      body: input.body,
      draft: true,
    });
    expect(String(graphQl?.body?.query)).toContain("createPullRequest");
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/pulls"))).toBe(false);
    expect(opened.number).toBe(9);
    expect(opened.draft).toBe(true);
    expect(opened.nodeId).toBe("PR_node");
  });

  it("falls back to the REST route, with the same body and draft flag, when GraphQL refuses", async () => {
    const { client: api, calls } = client({
      "GET /pulls?": () => ({ status: 200, body: [] }),
      "GET /repos/example-store/storefront": () => ({ status: 200, body: repo }),
      "POST /graphql": () => ({ status: 200, body: { errors: [{ message: "Resource not accessible by integration" }] } }),
      "POST /pulls": () => ({
        status: 201,
        body: {
          ...graphQlPull,
          html_url: graphQlPull.url,
          node_id: "PR_node",
          draft: true,
          head: { ref: input.head },
          base: { ref: "main" },
        },
      }),
    });

    const opened = await api.openPullRequest(input);

    const rest = calls.find((call) => call.method === "POST" && call.url.endsWith("/pulls"));
    expect(rest).toBeDefined();
    expect(rest?.body).toMatchObject({ title: input.title, body: input.body, head: input.head, base: "main", draft: true });
    expect(opened.draft).toBe(true);
    expect(opened.url).toBe(graphQlPull.url);
  });

  it("does not create a second pull request when the fallback finds the first one already there", async () => {
    const { client: api, calls } = client({
      "GET /pulls?": () => ({
        status: 200,
        body: [{ ...graphQlPull, html_url: graphQlPull.url, draft: true, head: { ref: input.head }, base: { ref: "main" } }],
      }),
      "GET /repos/example-store/storefront": () => ({ status: 200, body: repo }),
      "POST /graphql": () => ({ status: 200, body: { errors: [{ message: "timeout" }] } }),
    });

    const opened = await api.openPullRequest(input);
    expect(opened.number).toBe(9);
    expect(calls.some((call) => call.method === "POST" && call.url.endsWith("/pulls"))).toBe(false);
  });

  it("reports both refusals when neither route works", async () => {
    const { client: api } = client({
      "GET /pulls?": () => ({ status: 200, body: [] }),
      "GET /repos/example-store/storefront": () => ({ status: 200, body: repo }),
      "POST /graphql": () => ({ status: 200, body: { errors: [{ message: "Resource not accessible by personal access token" }] } }),
      "POST /pulls": () => ({ status: 403, body: { message: "Resource not accessible by personal access token" } }),
    });

    let message = "";
    try {
      await api.openPullRequest(input);
    } catch (error) {
      expect(error).toBeInstanceOf(PullRequestError);
      message = (error as Error).message;
    }
    expect(message).toContain("GraphQL said");
    expect(message).toContain("personal access token");
    expect(message).not.toContain("tok-secret");
  });
});
