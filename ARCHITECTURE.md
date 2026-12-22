# ARCHITECTURE

Three moving parts: a deterministic scanner, an orchestrator that runs auditor agents, and a fixer behind an interface. Everything else is plumbing between them.

```
┌──────────┐   ┌───────────────┐   ┌──────────────────────┐   ┌──────────┐   ┌─────────┐
│  target  │──►│    Scanner    │──►│     Orchestrator     │──►│  Fixer   │──►│ Report  │
│ url/dir  │   │ Playwright +  │   │  bounded pool,       │   │ interface│   │ md/html │
│          │   │ axe-core +    │   │  error isolation     │   │ 2 impls  │   │ patches │
│          │   │ DOM snapshot  │   │                      │   │          │   │ evidence│
└──────────┘   └───────────────┘   └──────────┬───────────┘   └────┬─────┘   └────┬────┘
                                              │                    │              │
                                     ┌────────▼────────┐           │        ┌─────▼─────┐
                                     │  6 auditors     │           │        │ Verifier  │
                                     │  one file each  │           │        │ apply to  │
                                     │  self-register  │           │        │ a copy,   │
                                     └─────────────────┘           │        │ rescan    │
                                                                   │        └───────────┘
                                              Findings ────────────┘
```

## Data flow

1. `resolveTarget()` turns a URL or a directory into an entry URL and, when local, the source directory the fixer may copy.
2. `discoverPages()` opens the entry page and ranks same-site links: product and category paths first, low-value paths (cart, login, privacy) last. It returns the entry page plus up to N-1 others.
3. For each page: `page.evaluate(SNAPSHOT_SCRIPT)` produces a `PageSnapshot` in one pass over the rendered DOM.
4. `Orchestrator.auditPage()` runs every auditor against `{ url, page, snapshot, pageIndex }` through `runPool`, and returns `{ findings, errors }`.
5. The scanner canonicalises every selector to the same dialect, captures a cropped screenshot per finding and a full-page one per page, and writes `findings.json`.
6. The CLI hands the findings to a `Fixer`, which works on a copy of the source and returns a diff.
7. `verifyPatch()` applies the diff to a second copy, rescans it, and diffs the two finding sets.
8. `buildReportModel()` groups, dedupes and scores. `renderMarkdown()` and `renderHtml()` render the model; `assertNoClaims()` vets both before anything is written.

## The orchestrator

`src/orchestrator/orchestrator.ts`

```ts
new Orchestrator({ concurrency: 3, auditorIds?: string[], onEvent? })
  .auditPage(ctx) → { findings: Finding[], errors: RunError[] }
```

It does three things and no more:

- **Dispatch.** Runs the registered auditors against one page through `runPool(items, limit, worker)`, which starts at most `limit` tasks and returns results in input order regardless of completion order.
- **Collect.** Flattens findings from every auditor.
- **Isolate failure.** An auditor that throws produces a `RunError` with the page URL and the auditor id, and the run continues. A crash is visible in the report, never silently dropped.

It knows nothing about accessibility. It has no opinion about a finding. That is what makes the checks swappable.

`onEvent` emits `auditor:start`, `auditor:done` and `auditor:error` so the CLI can print progress without the orchestrator knowing about a terminal.

## The auditor contract

`src/orchestrator/auditor.ts`

```ts
interface AuditContext {
  url: string;
  page: Page;            // the live Playwright page
  snapshot: PageSnapshot; // the rendered DOM, already measured
  pageIndex: number;
}

interface Auditor {
  id: string;
  title: string;
  kind: "snapshot" | "browser";
  criteria: string[];
  run(ctx: AuditContext): Promise<Finding[]>;
}
```

An auditor gets one page and its snapshot. It does not get the network, the filesystem, or a model. `snapshot` auditors are pure functions of the snapshot and run in microseconds; `browser` auditors drive the live page and are the expensive ones.

### Adding a check

One file. Nothing else.

```ts
// src/auditors/target-size.auditor.ts
import { defineAuditor } from "../orchestrator/auditor.js";
import { makeFinding } from "../orchestrator/finding.js";

export default defineAuditor({
  id: "target-size",
  title: "Interactive targets are large enough",
  kind: "snapshot",
  criteria: ["2.5.8"],
  async run({ snapshot }) {
    return snapshot.focusables
      .filter((f) => f.rect.width < 24 || f.rect.height < 24)
      .map((f) => makeFinding({ /* ... */ }));
  },
});
```

`src/auditors/index.ts` imports the built-in files statically and also scans its own directory for `*.auditor.*` at startup, so a new file registers itself without touching the index. The static imports are a fallback for bundles that cannot resolve module URLs at runtime.

`makeFinding()` derives a stable id from `(auditor, rule, criterion, selector)`, fills in the WCAG level from the criterion table, and trims the HTML. Two runs on the same page produce identical ids, which is what makes the before-and-after comparison possible.

### Why the browser-side code is a string

`src/scanner/page-scripts.ts` holds the in-page JavaScript as plain strings. A TypeScript function passed to `page.evaluate()` is transpiled on the way through the bundler and picks up helper calls that do not exist inside the page. That failure is quiet and total: every page errors, every scan reports nothing, and the report says the store is fine. Strings are evaluated verbatim, so what runs in the browser is what is written here.

Selectors are rewritten to one canonical dialect (`html > body > header > a:nth-of-type(2)`) right after auditing, so an axe selector like `.cart` and a snapshot selector for the same element collapse into one finding instead of two.

## The fixer contract

`src/fixer/types.ts`

```ts
interface FixRequest {
  findings: Finding[];
  siteDir: string;   // the store's checkout, read-only in practice
  workDir: string;   // a copy; the fixer only writes here
  pages: { url: string; sourcePath?: string }[];
}

interface FixProposal {
  id: string;
  fixerId: string;
  status: "proposed" | "skipped" | "failed";
  summary: string;
  files: string[];
  diff: string;      // unified diff against the untouched checkout
  notes: string[];   // what a person still has to decide
  error?: string;
}
```

Both implementations follow the same shape: copy `siteDir` to `workDir`, `git init` and commit a baseline, let the editor do its work, then `git diff --cached` to produce the patch. The diff is the only output; nothing outside `workDir` is written.

### Claude Code fixer

`claude -p <prompt>` in `workDir`, with:

- the binary resolved from `ACCESS_PATCH_CLAUDE_BIN` (default `claude`), checked before anything is copied, and a failure that names the install and login steps;
- credentials stripped from the child environment, so a key in the parent shell cannot silently turn this into a metered API call;
- a timeout (default 10 minutes, `ACCESS_PATCH_CLAUDE_TIMEOUT_MS`);
- a prompt that lists each failure with its selector, HTML and measurements, and states the rules: fix only these, fix the cause, never add an overlay, never claim the site is accessible or compliant, and say what you left alone.

The prompt is the product's voice at the one point where a model could invent a claim, so the prohibition is repeated there, in `assertNoClaims()`, and in the tests.

### Deterministic fixer

`FakeFixer` applies four mechanical transforms: alt text derived from the file name, `aria-label` for unnamed controls, `aria-label` for icon-only links and buttons, and a `:focus-visible` rule. Everything else becomes a note. It exists so the pipeline can be tested end to end and so a store can run a dry run before installing anything.

## Verification

`src/report/verify.ts` copies the source again, `git apply`s the patch, rescans, and compares finding keys. Findings are keyed by `(rule, criterion, selector)`, so "cleared" means the same element no longer fails the same rule, measured again rather than assumed. If the patch introduces a finding that was not there before, the report says so and calls it a regression.

## The pull request path

`src/pr/` is the code-host half. Everything that talks to GitHub sits behind one interface, so the whole flow runs in tests against a fake with no network and no writes anywhere real.

```ts
interface PullRequestClient {
  getRepository(): Promise<RepositoryRef>;
  getBranchSha(branch: string): Promise<string | null>;
  pushBranch(request: { dir: string; branch: string }): Promise<{ sha: string }>;
  findOpenPullRequest(input: { head: string; base: string }): Promise<PullRequestRef | null>;
  openPullRequest(input: { head; base; title; body; draft }): Promise<PullRequestRef>;
  updatePullRequest(number: number, input: { body?; title? }): Promise<PullRequestRef>;
  getViewer(): Promise<{ login: string }>;
  listComments(issueNumber: number): Promise<IssueComment[]>;
  createComment(issueNumber: number, body: string): Promise<IssueComment>;
  updateComment(commentId: number, body: string): Promise<IssueComment>;
}
```

`GitHubApiClient` implements it with `fetch` and one `git push`. Creating a pull request goes through GraphQL first and falls back to `POST /pulls`, because a token can be allowed on one and refused on the other; the fallback checks for an existing pull request first, so a lost response never becomes a second one. `FakeGitHubClient` records every call and returns plausible answers. The git work itself (clone, `git apply --check`, commit) stays in `opener.ts` because it is the same for any host.

```
patch --> clone base --> git apply --check --> apply --> commit --> push --> draft PR
                              |                                       |
                        does not apply:                       body built from the
                        stop, nothing pushed                  pushed SHA + evidence
```

| File | Owns |
| --- | --- |
| `src/pr/branch.ts` | The branch name: deterministic from target, date and patch, and valid as a git ref |
| `src/pr/token.ts` | Reading the token from the environment, redacting it, fingerprinting it for a log line |
| `src/pr/git-auth.ts` | The askpass helper: the token reaches git through the child's environment, never a remote URL or the checkout |
| `src/pr/body.ts` | The pull request body, in the required order, with `assertNoClaims()` at the end |
| `src/pr/diff-summary.ts` | Parsing the patch, and pairing a failing element with the line that replaced it |
| `src/pr/evidence.ts` | Collecting the before and after screenshots and putting them on the branch |
| `src/pr/opener.ts` | The flow: clone, check, apply, commit, push, open or update the draft |
| `src/pr/comment.ts` | The Action's findings comment: marker, table, and the upsert that edits its own comment |
| `src/pr/github-client.ts` | The REST calls and the push, with the token kept out of the checkout and the logs |

Two ordering decisions matter. The body is built *after* the push, because the screenshot URLs point at the pushed commit; and it is built *before* `openPullRequest`, so a body the claims guard refuses never becomes a pull request.

## Report and the claims guard

`buildReportModel()` produces one structure; the Markdown and HTML renderers both read it, so the two can never disagree.

`assertNoClaims()` runs over both rendered documents before they are written. It looks for compliance claims, certificate claims, guarantee claims and overlay language, allows the negated forms the report itself uses, and throws if it finds a claim. A finding whose title came from a page or a model and happens to contain a claim stops the report instead of shipping it.

## Error handling

- A page that fails to load is recorded in `errors` and the run continues.
- An auditor that throws is recorded with its id and URL and the run continues.
- A fixer that is unavailable returns a failed proposal with instructions; the scan and report still complete.
- A patch that does not apply to a fresh copy is reported as `applied: false` with the reason.
- A browser that cannot start fails the whole run with the three launch strategies it tried, because a scan that silently produces nothing is worse than one that fails.

## Tests

`vitest`, local fixtures only, no network.

| File | Covers |
| --- | --- |
| `tests/fixtures.test.ts` | The whole pipeline against the broken and clean fixtures, the planted criteria, evidence and screenshots on every finding, and determinism across two runs |
| `tests/orchestrator.test.ts` | Pool limits, input ordering, registry, duplicate ids, auditor error isolation, progress events |
| `tests/fixer.test.ts` | The fake fixer's patch applying cleanly, its honesty notes, determinism, and the Claude Code fixer's failure path and prompt |
| `tests/report.test.ts` | The claims guard in both directions, scoring maths, dedupe, self-contained HTML, grouping, and the "nothing found" wording |
| `tests/pr-body.test.ts` | Branch naming and ref validity, the token and its redaction, the body's section order and contents, the claims guard on the body and title, "what changed" from a diff, the comment and its reuse |
| `tests/pr-flow.test.ts` | The whole flow against a fake client and a real local git repository: branch, commit, evidence, subdirectory prefix, the does-not-apply stop, the base-branch refusal, reuse of an open pull request, and the dry run |
