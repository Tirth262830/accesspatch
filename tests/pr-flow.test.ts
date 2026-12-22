import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EvidenceImage } from "../src/pr/evidence.js";
import { FakeGitHubClient } from "../src/pr/fake-client.js";
import { openDraftPullRequest } from "../src/pr/opener.js";
import { PatchDoesNotApplyError, PullRequestError } from "../src/pr/types.js";

const BASE_HTML = `<!doctype html>
<html lang="en">
<body>
<img src="images/coat.png">
</body>
</html>
`;
const FIXED_HTML = BASE_HTML.replace('<img src="images/coat.png">', '<img src="images/coat.png" alt="Wool coat in navy">');
const BRANCH = "accesspatch/shop-example-test-20261222-abc123";

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

function commit(dir: string, message: string): void {
  git(["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", "commit", "-qm", message], dir);
}

/** A local stand-in for the store's repository, with `index.html` at the root or under a subdirectory. */
async function makeRepo(options: { subdir?: string } = {}): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "accesspatch-origin-"));
  const target = options.subdir ? join(dir, options.subdir) : dir;
  if (options.subdir) {
    await writeFile(join(dir, ".keep"), "");
    execFileSync("mkdir", ["-p", target]);
  }
  await writeFile(join(target, "index.html"), BASE_HTML);
  git(["init", "-q", "-b", "main"], dir);
  git(["-c", "user.name=t", "-c", "user.email=t@example.test", "add", "-A"], dir);
  commit(dir, "base");
  return dir;
}

/** A unified diff as the fixer would write it: paths relative to the site directory. */
async function makePatch(before: string = BASE_HTML, after: string = FIXED_HTML): Promise<string> {
  const work = await mkdtemp(join(tmpdir(), "accesspatch-patch-"));
  await writeFile(join(work, "index.html"), before);
  git(["init", "-q", "-b", "main"], work);
  git(["-c", "user.name=t", "-c", "user.email=t@example.test", "add", "-A"], work);
  commit(work, "base");
  await writeFile(join(work, "index.html"), after);
  git(["add", "-A"], work);
  const diff = git(["diff", "--cached", "--no-color"], work);
  const path = join(work, "all.patch");
  await writeFile(path, diff);
  return path;
}

async function evidence(): Promise<EvidenceImage> {
  const dir = await mkdtemp(join(tmpdir(), "accesspatch-evidence-"));
  const localPath = join(dir, "before-page-1.png");
  await writeFile(localPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return {
    kind: "before",
    pageIndex: 0,
    pageLabel: "page 1: Example store",
    localPath,
    repoPath: ".accesspatch-evidence/before-page-1.png",
  };
}

interface RunOptions {
  repoPath?: string;
  patchPath?: string;
  branch?: string;
  dryRun?: boolean;
  images?: EvidenceImage[];
  client?: FakeGitHubClient;
}

async function run(options: RunOptions = {}) {
  const origin = await makeRepo(options.repoPath ? { subdir: options.repoPath } : {});
  const scratch = await mkdtemp(join(tmpdir(), "accesspatch-scratch-"));
  const client = options.client ?? new FakeGitHubClient();
  const patchPath = options.patchPath ?? (await makePatch());
  const images = options.images === undefined ? [await evidence()] : options.images;
  const result = await openDraftPullRequest({
    client,
    base: "main",
    branch: options.branch ?? BRANCH,
    commitMessage: "fix(a11y): address 1 accessibility failure(s) on 1 page(s)",
    patchPath,
    repoPath: options.repoPath,
    checkout: { kind: "local", dir: origin },
    scratchDir: scratch,
    images,
    renderTitle: () => "AccessPatch: 1 accessibility failure(s) addressed on 1 page(s) (draft, needs review)",
    renderBody: ({ headSha }) => `body for ${headSha}`,
    dryRun: options.dryRun,
  });
  return { result, client, scratch, work: join(scratch, "repo"), origin };
}

describe("opening a pull request", () => {
  it("commits the patch on a new branch, pushes it, and opens a draft", async () => {
    const { result, client, work, origin } = await run();

    expect(result.draft).toBe(true);
    expect(result.pushed).toBe(true);
    expect(result.branch).toBe(BRANCH);
    expect(result.url).toBe("https://github.com/example-store/storefront/pull/1");
    expect(result.number).toBe(1);

    const pushed = client.callsTo("pushBranch") as { branch: string }[];
    expect(pushed).toHaveLength(1);
    expect(pushed[0].branch).toBe(BRANCH);

    const opened = client.callsTo("openPullRequest") as { draft: boolean; head: string; base: string }[];
    expect(opened).toHaveLength(1);
    expect(opened[0].draft).toBe(true);
    expect(opened[0].head).toBe(BRANCH);
    expect(opened[0].base).toBe("main");

    // The change is really in the checkout, on a branch, with the fix committed.
    const html = await readFile(join(work, "index.html"), "utf8");
    expect(html).toContain('alt="Wool coat in navy"');
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], work).trim()).toBe(BRANCH);
    const subjects = git(["log", "--pretty=%s"], work).trim().split("\n");
    expect(subjects[0]).toContain("screenshots");
    expect(subjects[1]).toContain("fix(a11y)");
    expect(subjects).toHaveLength(3);
    // The repository AccessPatch copied from is untouched.
    expect(git(["rev-parse", "--abbrev-ref", "HEAD"], origin).trim()).toBe("main");
    expect(await readFile(join(origin, "index.html"), "utf8")).toBe(BASE_HTML);
    expect(git(["log", "--pretty=%s"], origin).trim().split("\n")).toHaveLength(1);
  });

  it("commits the evidence on the branch, and builds the body from the pushed commit", async () => {
    const { result, work } = await run();
    expect(git(["ls-files"], work)).toContain(".accesspatch-evidence/before-page-1.png");
    expect(result.body).toBe(`body for ${result.headSha}`);
    expect(result.evidencePaths).toEqual([".accesspatch-evidence/before-page-1.png"]);
  });

  it("applies the patch to a subdirectory when the site source lives there", async () => {
    const { result, work } = await run({ repoPath: "site" });
    expect(result.pushed).toBe(true);
    const html = await readFile(join(work, "site", "index.html"), "utf8");
    expect(html).toContain('alt="Wool coat in navy"');
    expect(git(["status", "--porcelain"], work).trim()).not.toContain("index.html");
  });

  it("stops when the patch does not apply, and pushes nothing", async () => {
    // A patch made against a different starting file cannot apply here.
    const patchPath = await makePatch(BASE_HTML.replace("coat.png", "hat.png"), FIXED_HTML.replace("coat.png", "hat.png"));
    let error: unknown;
    try {
      await run({ patchPath });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PatchDoesNotApplyError);
    const failure = error as PatchDoesNotApplyError;
    expect(failure.message).toContain("does not apply cleanly");
    expect(failure.message).toContain("Nothing was pushed");
    expect(failure.files).toContain("index.html");
    expect(failure.detail.length).toBeGreaterThan(0);
  });

  it("never commits to the base branch", async () => {
    await expect(run({ branch: "main" })).rejects.toBeInstanceOf(PullRequestError);
    await expect(run({ branch: "main" })).rejects.toThrow(/never commits to the base branch/);
  });

  it("updates the pull request it already opened instead of adding a second", async () => {
    const client = new FakeGitHubClient({
      pullRequests: [
        {
          number: 4,
          url: "https://github.com/example-store/storefront/pull/4",
          title: "old title",
          body: "old body",
          draft: true,
          head: BRANCH,
          base: "main",
        },
      ],
    });
    const { result } = await run({ client });
    expect(result.reused).toBe(true);
    expect(result.number).toBe(4);
    expect(client.callsTo("openPullRequest")).toHaveLength(0);
    expect(client.callsTo("updatePullRequest")).toHaveLength(1);
    expect(client.pullRequests).toHaveLength(1);
  });

  it("reuses a branch that is already pushed instead of pushing it again", async () => {
    const client = new FakeGitHubClient({ branches: { [BRANCH]: "c".repeat(40) } });
    const { result } = await run({ client });
    expect(result.pushed).toBe(false);
    expect(result.headSha).toBe("c".repeat(40));
    expect(client.callsTo("pushBranch")).toHaveLength(0);
    expect(client.callsTo("openPullRequest")).toHaveLength(1);
    expect(result.body).toBe(`body for ${"c".repeat(40)}`);
  });

  it("says which permission is missing when the token cannot open pull requests", async () => {
    class NoPullRequestPermission extends FakeGitHubClient {
      override async openPullRequest(): Promise<never> {
        throw new PullRequestError("GitHub refused POST /pulls: 403 Resource not accessible by personal access token", 403);
      }
    }
    const client = new NoPullRequestPermission();
    let message = "";
    try {
      await run({ client });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("Pull requests: read and write");
    expect(message).toContain("nothing is lost");
    expect(message).toContain(BRANCH);
    expect(client.callsTo("pushBranch")).toHaveLength(1);
  });

  it("prepares everything and pushes nothing in a dry run", async () => {
    const { result, client } = await run({ dryRun: true });
    expect(result.dryRun).toBe(true);
    expect(result.pushed).toBe(false);
    expect(result.url).toBeNull();
    expect(client.callsTo("pushBranch")).toHaveLength(0);
    expect(client.callsTo("openPullRequest")).toHaveLength(0);
  });
});
