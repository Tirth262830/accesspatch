# AccessPatch

**Finds WCAG 2.2 AA failures on an online store, writes the code that fixes them, opens a draft pull request with the evidence, and shows the before-and-after.**

Not an overlay. Not a certificate. A patch.

```
$ pnpm dev scan fixtures/broken-store --fixer fake
AccessPatch 0.1.0
Scanning fixtures/broken-store (up to 3 page(s), 3 auditors at a time)
  color-contrast: 1 finding(s) in 0ms
  form-labels: 1 finding(s) in 0ms
  image-alt: 1 finding(s) in 0ms
  link-names: 1 finding(s) in 0ms
  keyboard-focus: 1 finding(s) in 87ms
  axe: 4 finding(s) in 333ms
Scanned 3 page(s) in 6.4s, 31 raw finding(s)
Running the fake fixer on fixtures/broken-store
  Deterministic fixes: 3 alt attribute(s), 3 control name(s), 1 icon-only control name(s), focus style added
  - Not touched by the deterministic fixer, needs a person: axe:color-contrast, axe:html-has-lang, ...
Applying the patch to a throwaway copy and rescanning
  31 failure(s) before, 15 after

AccessPatch 0.1.0
Pages scanned: 3
Score: 30/100 (16 distinct failure(s), 16 rule(s))
Report: examples/demo-report/report.md
HTML:   examples/demo-report/report.html
Patch:  examples/demo-report/patches/all.patch
Verified: 16 of 31 failure(s) no longer reproduce after the patch
```

## Where this sits

Source-level accessibility remediation is not a new idea and this repo does not invent it. TestParty's Bouncer Plus already scans a repository and opens pull requests with AI-generated fixes for a team to review ([docs.testparty.ai](https://docs.testparty.ai)), and their write-up on the approach describes exactly this shape of work: repair the code the browser actually reads, then have the store's own people review the patch ([testparty.ai](https://testparty.ai/blog/source-code-accessibility-remediation)). Overlays and audit-only scanners are the other two categories. All three exist.

What this repo demonstrates is a small, honest version of the source-fix loop that runs on one machine with no account and no API key:

- a deterministic scan of a deliberately broken storefront: three pages, 31 reproduced automated findings, 16 distinct after dedupe, the same 31 on a second run;
- a patch generated from those findings that applies cleanly to an untouched copy of the site;
- a rescan of the patched copy: 15 findings, so the before-and-after is measured rather than asserted;
- a report that cannot claim a site is accessible or compliant, because a guard refuses to write one that does.

That is the whole claim. Not that the problem is unsolved, not that this beats a funded product with a sales team and a support desk, and not a statement about any real store: every number above comes from fixtures in this repository.

The compliance claim is the part worth being careful about. The FTC's final order against accessiBe, issued 21 April 2025 in docket C-4817, requires $1,000,000 and bans any representation that its automated product can make a website compliant with WCAG ([the order](https://search.ftc.gov/system/files/ftc_gov/pdf/d-o.222_3156_-_accessibe_final_consent_package_without_signatures-2.pdf)). The settlement was announced in January 2025 ([FTC press release](https://www.ftc.gov/news-events/news/press-releases/2025/01?page=2)), and in December 2026 the FTC opened a compensation claims process for businesses that bought it ([FTC](https://www.ftc.gov/news-events/news/press-releases/2026/12/ftc-announces-claims-process-companies-harmed-accessibes-deceptive-promises-about-its-automated-web)). Whatever an automated tool does, that is not a claim it should be making. AccessPatch does not make it, and `assertNoClaims()` stops a report that tries.

## What it does

1. **Scans.** Opens the homepage plus a few product and category pages in a real Chromium, runs axe-core, and takes a screenshot of every failing element. No API key, no model, no account.
2. **Dispatches auditors.** Six independent checks run concurrently through a bounded pool: axe rules, keyboard focus order and visible focus, contrast on the styles the browser actually painted, form labelling, alt-text quality, and link and button names. Each is one file behind one interface.
3. **Writes the fix.** A `Fixer` shells out to the unmodified Claude Code CLI, which the store's own developer runs under their own Claude subscription. It edits a copy of the checkout, never the live site. A deterministic fixer handles the mechanical cases with no model at all.
4. **Proves it.** Applies the patch to a throwaway copy, rescans, and reports which failures no longer reproduce. The before-and-after is a re-measurement, not a promise.
5. **Opens a draft pull request.** Given a repository and a base branch, it makes a branch, applies the patch, commits, pushes, and opens a draft pull request whose body is the scan, the diff, the screenshots and the re-scan. It never merges, never force-pushes, and never writes to the base branch.

## See a real one

[`examples/demo-report/report.html`](examples/demo-report/report.html) is a report generated by this repo against [`fixtures/broken-store`](fixtures/broken-store), a deliberately broken storefront. Open it in a browser: every failure has the element, the measured evidence, a screenshot of the thing itself, and a fix.

![The top of a generated report: score, the pages scanned, the checks that ran, and the first failures grouped by WCAG criterion](examples/demo-report/preview-top.png)

A real excerpt, on a page whose cart button is an icon with no name:

> **4.1.2 Name, Role, Value (level A)**
>
> #### Link has no accessible name
> - Severity: **critical**
> - Element: `html > body > header > a:nth-of-type(2)`
> - Detected by: link-names, axe
>
> ```html
> <a class="cart" href="cart.html"><img src="images/cart.png" alt=""></a>
> ```
> Evidence:
> - no text, aria-label, aria-labelledby, title or image alt to name it
> - assistive tech announces it as just "a"
>
> **Fix:** Add an aria-label describing the destination or action, or visible text. If it is an icon, the label is what the icon means, not what it looks like.

And the fix it proposes:

```diff
-  <a class="cart" href="cart.html"><img src="images/cart.png" alt=""></a>
+  <a class="cart" href="cart.html" aria-label="Cart"><img src="images/cart.png" alt=""></a>
```

## Install

Node 22, pnpm, and Chromium.

```bash
git clone <this repo> && cd accesspatch
pnpm install
pnpm exec playwright install chromium   # or let it use an installed Chrome
pnpm test
```

Not published to npm yet. `pnpm link --global` gives you the `accesspatch` command.

## Run it

```bash
# No model, no key: scan and get the deterministic fixes.
pnpm dev scan https://shop.example.com --site-dir ./store

# With Claude Code doing the fixing, signed in as you.
export ACCESS_PATCH_CLAUDE_BIN=$(which claude)
pnpm dev scan https://shop.example.com --site-dir ./store --fixer claude-code

# Local fixture, no network at all.
pnpm dev scan fixtures/broken-store --fixer fake
```

| Flag | What it does |
| --- | --- |
| `--out <dir>` | where the report goes (default `./accesspatch-report`) |
| `--max-pages <n>` | how many pages to sample, entry page included (default 3) |
| `--concurrency <n>` | how many auditors hold the page at once (default 3) |
| `--fixer <name>` | `fake` (default), `claude-code`, or `none` |
| `--site-dir <path>` | the store's source checkout the fixer may edit |
| `--no-verify` | skip applying the patch to a copy and rescanning |
| `--auditors <ids>` | run only these checks |

Output: `report.md`, `report.html` (self-contained, screenshots embedded), `patches/*.patch`, `findings.json`, `evidence/*.png`.

## Open a pull request

The patch is only half the job. A store does not want a `.patch` file in a zip; it wants a branch it can review. This is the same scan and the same fix, opened as a draft pull request:

```bash
export GITHUB_TOKEN=...          # Contents: read and write, Pull requests: read and write
pnpm dev scan https://shop.example.com --site-dir ./store --fixer claude-code \
  --pr --repo the-store/storefront --base main --repo-path storefront
```

**Where this is proven, and where it stops.** Run against this repository with its own fine-grained token: `Contents: read and write` was enough for the clone, the commit and the push, and all three happened for real on `github.com`. Creation was refused on both routes, `POST /pulls` and the GraphQL `createPullRequest` mutation, with `Resource not accessible by personal access token`. For the command above to open its own pull request, the operator needs a token saved with **Pull requests: read and write** on the target repository, or a GitHub App installation with that permission. No code in `src/pr/` substitutes for it.

[Pull request #2](https://github.com/Tirth262830/accesspatch/pull/2) is the review experience end to end: the body, the table, the inline before and after screenshots, the re-scan, and the findings comment the Action posts. Two identities did that work and it is worth knowing which: **AccessPatch produced the evidence, the body and the branch, and pushed them; the connected GitHub integration opened the draft**, because the token could not.

That creates `accesspatch/<target>-<date>-<hash>`, clones the base branch, applies the patch to it, commits, pushes the branch, and opens a **draft** pull request against the base.

- **If the patch does not apply cleanly, it stops.** Nothing is pushed and no pull request is opened; the error names the files that failed. There is no three-way merge and no improvisation.
- **It never merges, never force-pushes, and never commits to the base branch.** Opening a pull request as a draft is the end of the flow.
- **A re-run updates the pull request it already opened.** The branch name is derived from the target, the date and the patch, so the same change lands on the same branch and the same pull request instead of a second one. A branch that is already on the remote is reused rather than pushed again, because a second push from a fresh clone could only be a force-push.
- **A private repository works the same way.** The token authenticates the clone as well as the push, through the same askpass helper.
- **`--dry-run`** does everything except the push: it clones the base branch, checks that the patch applies, builds the commit, and writes the title and body to `report-dir/pr-title.txt` and `pr-body.md`.

The body is the part a reviewer reads, in this order:

| Part | What it says |
| --- | --- |
| One line | what the scan found, how many of those findings this patch clears, and how many are left |
| A table | every failure the patch addresses: its WCAG success criterion, its impact, the element, and the line that changed, taken from the diff itself |
| Before and after | the same page, screenshotted before the patch and again after re-scanning the patched copy |
| The re-scan | which failures no longer reproduce, which still do, and anything the patch introduced |
| A plain statement | that this is not a certification of compliance, that a human should review, and that nothing was merged |

The claims guard runs over the body before anything is sent. A finding whose title arrived from a page or a model and says the site "is now compliant" stops the pull request instead of shipping it.

### The pull request Action

`.github/workflows/accesspatch.yml` runs on `pull_request` and comments the findings table on the pull request, editing its own previous comment when new commits arrive instead of adding a second one. It is a separate workflow from `ci.yml`, so a broken scan cannot block the tests. Turn it on for a repository by adding `.accesspatch.json` at the root:

```json
{ "target": "storefront" }
```

`target` is a directory in the checkout or a URL, such as a deploy preview. Without that file the job looks for `index.html` at the root and, finding none, says so and skips rather than failing the pull request.

### The token

Read from an environment variable (`GITHUB_TOKEN` by default, `--token-env` to rename it) and from nowhere else. It is handed to one `git push` through an askpass helper in a temporary directory, never written into the checkout, never committed, never printed, and redacted out of any error message. If it is missing, the run stops with the scopes it needs and the line to set.

## How it works

```
URL ──► Scanner ──► Snapshot ──► Orchestrator ──► Findings ──► Fixer ──► Patch
         │            │            │  (bounded pool)              │         │
      Playwright    rendered    6 auditors, one file each      Claude     report.md
      + axe-core      DOM                                       Code CLI   report.html
                                                                     │
                                                          re-scan the patched copy
```

The scanner is deterministic and needs nothing but a browser. The orchestrator knows nothing about accessibility: it starts auditors, waits, and collects. Each auditor gets one rendered page and its snapshot, and returns findings with a selector, the offending HTML, and the measurements behind the claim. A crashing auditor is recorded in the report, not swallowed.

Adding a check is one file: drop `src/auditors/your-check.auditor.ts` into place, call `defineAuditor(...)`, and it is picked up. See [ARCHITECTURE.md](ARCHITECTURE.md).

## No keys. Anywhere.

There is no API key in this repo and no code that would use one. The Claude Code fixer runs the developer's own `claude` binary and deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and friends from the child environment so a stray key cannot turn the run into a metered API call. If the binary is not there, the fixer says so and stops; the scan and the report still work.

The scanner itself never needs a model. That is the half that has to be trustworthy, and it is the half that runs on every page.

## Why this is not an overlay

An overlay is JavaScript injected into a page that patches the DOM at runtime: it rewrites alt text, adds ARIA, traps keyboard focus, and shows a badge. It changes what a screen reader hears on the page, and it changes nothing in the store's code. The same broken markup ships to the next page, the next release, the next theme update. It also cannot fix what it cannot see: focus order, contrast in a hover state, the checkout behind a login.

AccessPatch produces a diff. A human merges it. The fix lands in the repository, gets reviewed, gets tested, and stays fixed. Nothing is injected, nothing is applied automatically to any site, and no page changes until a store's own engineer applies the patch.

And the product never says a site is accessible or compliant. It says: this element fails this criterion, here is the measurement, here is the patch, here is the rescan showing it gone. `assertNoClaims()` refuses to write a report that says otherwise, and the test suite fails if that guard is ever weakened.

## What it does not do

- It does not certify anything, and it is not evidence of compliance with WCAG, the ADA, the EAA or any other law.
- It does not catch what automation cannot: whether alt text describes the right thing, whether the reading order makes sense, anything behind a login or a payment step, captions, or plain language.
- It samples a few pages. It is not a crawl of a whole store, and a clean result on three pages is not a clean store.
- It does not merge, approve, or force anything. It opens a draft pull request and stops there; the review and the merge are the store's.
- It does not certify anything by opening a pull request. A green re-scan is a measurement of specific failures, not a statement about the store.

## Status

Working end to end against the local fixtures in this repository, with 79 tests and no network in the suite. The pull request path is exercised against a fake GitHub client and a local git repository, so the branch, the commit, the patch-applies check, the draft flag, the comment reuse and the does-not-apply path all run in the suite without a token or a network call. Every finding and every number quoted here comes from those fixtures; nothing here has been run against a real store. The scanner, orchestrator, report, deterministic fixer and pull request flow are exercised in CI-style tests. The Claude Code fixer is exercised up to the point where a real `claude` binary and a real subscription are needed, which is the honest boundary: everything up to the model call is tested, and the model call itself needs your account.

MIT.
