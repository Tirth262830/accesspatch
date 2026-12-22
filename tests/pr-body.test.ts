import { describe, expect, it } from "vitest";
import { buildBranchName, isValidBranchName, slugifyTarget } from "../src/pr/branch.js";
import { buildPullRequestBody, buildPullRequestTitle } from "../src/pr/body.js";
import { buildFindingsComment, SCAN_COMMENT_MARKER, upsertScanComment } from "../src/pr/comment.js";
import { describeChange, parseUnifiedDiff } from "../src/pr/diff-summary.js";
import type { EvidenceImage } from "../src/pr/evidence.js";
import { FakeGitHubClient } from "../src/pr/fake-client.js";
import { redact, resolveToken, tokenFingerprint } from "../src/pr/token.js";
import { MissingTokenError } from "../src/pr/types.js";
import { findClaimViolations } from "../src/report/claims.js";
import { buildReportModel, type VerificationSummary } from "../src/report/model.js";
import type { Finding, PageSnapshot, ScanResult } from "../src/types.js";

const emptySnapshot: PageSnapshot = {
  url: "https://shop.example.test/",
  title: "Example store",
  lang: "en",
  headings: [],
  focusables: [],
  texts: [],
  controls: [],
  images: [],
  viewport: { width: 1280, height: 900 },
};

function finding(partial: Partial<Finding> & { ruleId: string; criterion: string; selector: string }): Finding {
  return {
    id: `${partial.ruleId}-${partial.selector}`,
    auditorId: partial.auditorId ?? "image-alt",
    ruleId: partial.ruleId,
    title: partial.title ?? "Image has no alt attribute",
    criterion: partial.criterion,
    level: "A",
    impact: partial.impact ?? "critical",
    selector: partial.selector,
    html: partial.html ?? '<img src="images/coat.png">',
    evidence: ["no alt attribute"],
    fixHint: partial.fixHint ?? "Add alt text that describes the product",
  };
}

const cleared = finding({ ruleId: "img-missing-alt", criterion: "1.1.1", selector: "#hero" });
const remaining = finding({
  ruleId: "control-no-name",
  criterion: "4.1.2",
  selector: "#search",
  title: "Form control has no programmatic name",
  impact: "serious",
  html: '<input type="search" name="q">',
  fixHint: "Add a label or an aria-label",
  auditorId: "form-labels",
});

function scanResult(findings: Finding[]): ScanResult {
  return {
    entryUrl: "https://shop.example.test/",
    pages: [
      {
        url: "https://shop.example.test/",
        title: "Example store",
        sourcePath: "/site/index.html",
        snapshot: emptySnapshot,
        findings,
        errors: [],
        fullScreenshot: "evidence/page-1-index.png",
      },
    ],
    findings,
    errors: [],
    startedAt: new Date().toISOString(),
    durationMs: 1000,
    toolVersion: "0.1.0",
    options: { maxPages: 1, concurrency: 1, fixer: "fake" },
  };
}

const verification: VerificationSummary = {
  applied: true,
  patchLabel: "patches/all.patch",
  before: 2,
  after: 1,
  cleared: [{ ruleId: cleared.ruleId, criterion: cleared.criterion, selector: cleared.selector, title: cleared.title }],
  remaining: [
    { ruleId: remaining.ruleId, criterion: remaining.criterion, selector: remaining.selector, title: remaining.title },
  ],
  afterScreenshots: [{ pageUrl: "https://shop.example.test/", path: "after-page-1.png" }],
};

const patch = `diff --git a/index.html b/index.html
index 1111111..2222222 100644
--- a/index.html
+++ b/index.html
@@ -3,3 +3,3 @@
 <body>
-<img src="images/coat.png">
+<img src="images/coat.png" alt="Wool coat in navy">
 </body>
`;

function model(findings: Finding[] = [cleared, remaining], verificationOverride: VerificationSummary | null = verification) {
  return buildReportModel({
    scan: scanResult(findings),
    proposals: [],
    verification: verificationOverride ?? undefined,
    fixer: { name: "fake", requiresModel: false, available: true, detail: "available" },
    outDir: "/tmp/accesspatch-report",
    generatedAt: "2026-12-22T12:00:00.000Z",
  });
}

const images: EvidenceImage[] = [
  {
    kind: "before",
    pageIndex: 0,
    pageLabel: "page 1: Example store",
    localPath: "/tmp/before.png",
    repoPath: ".accesspatch-evidence/before-page-1.png",
  },
  {
    kind: "after",
    pageIndex: 0,
    pageLabel: "page 1: Example store",
    localPath: "/tmp/after.png",
    repoPath: ".accesspatch-evidence/after-page-1.png",
  },
];

function body(overrides: Partial<Parameters<typeof buildPullRequestBody>[0]> = {}): string {
  return buildPullRequestBody({
    model: model(),
    owner: "example-store",
    repo: "storefront",
    branch: "accesspatch/shop-example-test-20261222-abc123",
    base: "main",
    headSha: "deadbeef".repeat(5),
    images,
    diff: patch,
    ...overrides,
  });
}

describe("branch names", () => {
  it("is deterministic and named after the target and the patch", () => {
    const input = { target: "https://shop.example.test/", salt: patch, date: new Date("2026-12-22T00:00:00Z") };
    const first = buildBranchName(input);
    const second = buildBranchName(input);
    expect(first).toBe(second);
    expect(first).toMatch(/^accesspatch\/[a-z0-9-]+-\d{8}-[0-9a-f]{6}$/);
    expect(first).toContain("shop-example-test");
    expect(first).toContain("20261222");
  });

  it("turns an awkward target into a name git accepts", () => {
    const name = buildBranchName({
      target: "https://Shop.Example.COM/cat/shoes?color=red#top",
      salt: "x",
      date: new Date("2026-01-02T00:00:00Z"),
    });
    expect(isValidBranchName(name)).toBe(true);
    expect(name).not.toMatch(/[A-Z]/);
    expect(name).not.toContain("..");
    expect(name.length).toBeLessThanOrEqual(60);
    expect(slugifyTarget("https://Shop.Example.COM/cat/shoes?color=red#top")).toBe("shop-example-com-cat-shoes");
  });

  it("falls back to a usable slug for a local directory", () => {
    expect(slugifyTarget("/downloads/accesspatch/fixtures/broken-store")).toBe("fixtures-broken-store");
    expect(slugifyTarget("file:///downloads/accesspatch/fixtures/broken-store")).toBe("fixtures-broken-store");
    expect(slugifyTarget("/fixtures/broken-store")).toBe("fixtures-broken-store");
    expect(buildBranchName({ target: "///", salt: "x" })).toMatch(/^accesspatch\/site-/);
  });

  it("refuses names git would reject", () => {
    expect(isValidBranchName("accesspatch/a..b")).toBe(false);
    expect(isValidBranchName("accesspatch/a b")).toBe(false);
    expect(isValidBranchName("accesspatch/a~b")).toBe(false);
    expect(isValidBranchName("accesspatch/a@{b")).toBe(false);
    expect(isValidBranchName("accesspatch/.hidden")).toBe(false);
    expect(isValidBranchName("accesspatch/trailing-")).toBe(false);
    expect(isValidBranchName("accesspatch/ok-name-20261222-abc123")).toBe(true);
  });
});

describe("the token", () => {
  it("comes from the named environment variable and nowhere else", () => {
    expect(resolveToken({ env: { GITHUB_TOKEN: "  tok-123  " }, name: "GITHUB_TOKEN" })).toBe("tok-123");
    expect(resolveToken({ env: { MY_TOKEN: "abc" }, name: "MY_TOKEN" })).toBe("abc");
  });

  it("fails with a clear message when it is absent", () => {
    let message = "";
    try {
      resolveToken({ env: {}, name: "GITHUB_TOKEN" });
    } catch (error) {
      expect(error).toBeInstanceOf(MissingTokenError);
      message = (error as Error).message;
    }
    expect(message).toContain("GITHUB_TOKEN");
    expect(message).toContain("environment variable");
    expect(message).toContain("Contents: read and write");
    expect(message.length).toBeGreaterThan(40);
  });

  it("is redacted out of anything that might echo it", () => {
    const token = "ghp_secretvalue123";
    const echoed = `Authorization: Bearer ${token} failed for https://x-access-token:${token}@github.com/o/r.git`;
    const safe = redact(echoed, token);
    expect(safe).not.toContain(token);
    expect(safe).toContain("[redacted]");
    const fingerprint = tokenFingerprint(token);
    expect(fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprint).not.toContain(token);
  });
});

describe("the pull request body", () => {
  it("says what the scan found, then the table, the screenshots, the re-scan, and the review statement, in that order", () => {
    const text = body();
    const positions = {
      summary: text.indexOf("The scan covered 1 page(s)"),
      table: text.indexOf("## Failures this patch addresses"),
      images: text.indexOf("## Before and after"),
      rescan: text.indexOf("## Re-scan result"),
      review: text.indexOf("## Before you merge"),
    };
    expect(positions.summary).toBeGreaterThanOrEqual(0);
    for (const key of ["table", "images", "rescan", "review"] as const) {
      expect(positions[key]).toBeGreaterThan(positions.summary);
    }
    expect(positions.images).toBeGreaterThan(positions.table);
    expect(positions.rescan).toBeGreaterThan(positions.images);
    expect(positions.review).toBeGreaterThan(positions.rescan);
  });

  it("gives every addressed failure its criterion, its impact and the line that changed", () => {
    const text = body();
    const row = text.split("\n").find((line) => line.includes("#hero"));
    expect(row).toBeDefined();
    expect(row).toContain("1.1.1 Non-text Content (level A)");
    expect(row).toContain("critical");
    expect(row).toContain('alt="Wool coat in navy"');
    // The remaining failure is not claimed as fixed.
    const table = text.slice(text.indexOf("| WCAG criterion"), text.indexOf("## Before and after"));
    expect(table).not.toContain("#search");
  });

  it("shows the before and after screenshots inline, from the branch that was pushed", () => {
    const text = body();
    const sha = "deadbeef".repeat(5);
    expect(text).toContain(
      `![before: page 1: Example store](https://raw.githubusercontent.com/example-store/storefront/${sha}/.accesspatch-evidence/before-page-1.png)`,
    );
    expect(text).toContain(
      `![after: page 1: Example store](https://raw.githubusercontent.com/example-store/storefront/${sha}/.accesspatch-evidence/after-page-1.png)`,
    );
    expect(text).toContain("| Before | After |");
  });

  it("reports what stopped reproducing and what did not", () => {
    const text = body();
    expect(text).toContain("2 failure(s) before, 1 after");
    expect(text).toContain("No longer reproduce (1):");
    expect(text).toContain("1.1.1 Non-text Content: Image has no alt attribute on `#hero`");
    expect(text).toContain("Still reproduce (1):");
    expect(text).toContain("4.1.2 Name, Role, Value: Form control has no programmatic name on `#search`");
  });

  it("says plainly that it is not a certification and that a person has to review", () => {
    const text = body();
    expect(text).toContain("does not certify accessibility compliance");
    expect(text).toContain("A person should read the diff");
    expect(text).toContain("merging is a human decision");
    expect(text).toContain("No overlay was added");
    expect(findClaimViolations(text)).toEqual([]);
  });

  it("throws instead of writing a body that claims compliance", () => {
    const claims = finding({
      ruleId: "img-missing-alt",
      criterion: "1.1.1",
      selector: "#hero",
      title: "The store is now WCAG 2.2 AA compliant",
    });
    const withClaim = model([claims], {
      ...verification,
      cleared: [{ ruleId: claims.ruleId, criterion: claims.criterion, selector: claims.selector, title: claims.title }],
    });
    expect(() =>
      buildPullRequestBody({
        model: withClaim,
        owner: "example-store",
        repo: "storefront",
        branch: "accesspatch/x-20261222-abc123",
        base: "main",
        headSha: "deadbeef".repeat(5),
        images,
        diff: patch,
      }),
    ).toThrow(/must never use/);
  });

  it("throws rather than describing the change as an overlay fix", () => {
    const overlay = finding({
      ruleId: "img-missing-alt",
      criterion: "1.1.1",
      selector: "#hero",
      title: "Fixed by adding an overlay",
    });
    const overlayVerification: VerificationSummary = {
      ...verification,
      cleared: [{ ruleId: overlay.ruleId, criterion: overlay.criterion, selector: overlay.selector, title: overlay.title }],
    };
    expect(() =>
      buildPullRequestBody({
        model: model([overlay], overlayVerification),
        owner: "example-store",
        repo: "storefront",
        branch: "accesspatch/x-20261222-abc123",
        base: "main",
        headSha: "deadbeef".repeat(5),
        images,
        diff: patch,
      }),
    ).toThrow(/overlay/);
  });

  it("refuses to build a body without the re-scan it is supposed to report", () => {
    expect(() => body({ model: model([cleared, remaining], null) })).toThrow(/before and after re-scan/);
  });

  it("names the repository path the change lands in", () => {
    const text = body({ repoPath: "storefront/theme" });
    expect(text).toContain("`storefront/theme/index.html`");
  });

  it("has a title that says draft and review, and no claim", () => {
    const title = buildPullRequestTitle({
      model: model(),
      owner: "example-store",
      repo: "storefront",
      branch: "accesspatch/x-20261222-abc123",
      base: "main",
      headSha: "abc",
      images,
      diff: patch,
    });
    expect(title).toContain("1 accessibility failure(s)");
    expect(title).toContain("draft, needs review");
    expect(findClaimViolations(title)).toEqual([]);
  });
});

describe("what changed, read from the patch", () => {
  it("pairs a removed line with the added line beside it", () => {
    const files = parseUnifiedDiff(patch);
    expect(files.get("index.html")?.added).toContain('<img src="images/coat.png" alt="Wool coat in navy">');
    const change = describeChange({ ...cleared, pageSource: "/site/index.html" }, files);
    expect(change).toContain('alt="Wool coat in navy"');
  });

  it("falls back to the fix hint when the diff does not mention the element", () => {
    const files = parseUnifiedDiff(patch);
    const elsewhere = finding({ ruleId: "other", criterion: "2.4.4", selector: "#footer", html: '<a href="/x">here</a>' });
    const change = describeChange({ ...elsewhere, pageSource: "/site/index.html" }, files);
    expect(change).toBe(elsewhere.fixHint);
  });
});

describe("the pull request comment", () => {
  it("carries a marker, the findings table and no claim", () => {
    const text = buildFindingsComment({ model: model(), commit: "abcdef1234567890" });
    expect(text.startsWith(SCAN_COMMENT_MARKER)).toBe(true);
    expect(text).toContain("| WCAG criterion | Impact | Element | Page |");
    expect(text).toContain("1.1.1 Non-text Content");
    expect(text).toContain("commit `abcdef1`");
    expect(text).toContain("does not certify compliance");
    expect(findClaimViolations(text)).toEqual([]);
  });

  it("creates one comment and then edits it, so a new commit does not add a second", async () => {
    const client = new FakeGitHubClient();
    const first = await upsertScanComment(client, 7, `${SCAN_COMMENT_MARKER}\nfirst run`);
    const second = await upsertScanComment(client, 7, `${SCAN_COMMENT_MARKER}\nsecond run`);
    expect(first.action).toBe("created");
    expect(second.action).toBe("updated");
    expect(second.id).toBe(first.id);
    expect(client.comments).toHaveLength(1);
    expect(client.comments[0].body).toContain("second run");
    expect(client.calledMethods().filter((m) => m === "createComment")).toHaveLength(1);
  });

  it("leaves somebody else's comment alone", async () => {
    const client = new FakeGitHubClient({
      viewerLogin: "accesspatch-bot",
      comments: [{ id: 1, body: `${SCAN_COMMENT_MARKER}\nhand written`, author: "a-person", url: "" }],
    });
    const result = await upsertScanComment(client, 7, `${SCAN_COMMENT_MARKER}\nmine`);
    expect(result.action).toBe("created");
    expect(client.comments).toHaveLength(2);
    expect(client.comments.find((c) => c.id === 1)?.body).toContain("hand written");
    expect(client.callsTo("updateComment")).toHaveLength(0);
  });

  it("still finds its own comment when the token cannot say who it is, as in Actions", async () => {
    const client = new FakeGitHubClient({
      viewerUnavailable: true,
      comments: [{ id: 42, body: `${SCAN_COMMENT_MARKER}\nfirst run`, author: "github-actions[bot]", url: "" }],
    });
    const result = await upsertScanComment(client, 7, `${SCAN_COMMENT_MARKER}\nsecond run`);
    expect(result.action).toBe("updated");
    expect(result.id).toBe(42);
    expect(client.comments).toHaveLength(1);
    expect(client.calledMethods()).not.toContain("createComment");
  });

  it("leaves a person's marked comment alone when it cannot tell who it is", async () => {
    const client = new FakeGitHubClient({
      viewerUnavailable: true,
      comments: [{ id: 43, body: `${SCAN_COMMENT_MARKER}\nhand written`, author: "someone", url: "" }],
    });
    const result = await upsertScanComment(client, 7, `${SCAN_COMMENT_MARKER}\nmine`);
    expect(result.action).toBe("created");
    expect(client.comments.find((c) => c.id === 43)?.body).toContain("hand written");
  });

  it("refuses a comment it could not find again", async () => {
    const client = new FakeGitHubClient();
    await expect(upsertScanComment(client, 7, "no marker here")).rejects.toThrow(/must start with/);
  });
});
