# SPEC

What AccessPatch does, what it checks, how it scores, and what it refuses to claim.

## 1. Purpose

A store has accessibility failures. Someone has to find them and someone has to fix them in code. AccessPatch does the finding deterministically, proposes the fixing, and shows the evidence that the failure existed and that it is gone.

It is sold to the store, or to the agency that built the store. The deliverable is a report and a patch.

## 2. What it does, in order

1. **Resolve a target.** An `http(s)` URL, or a local directory containing `index.html`. Local targets are how the fixtures and the test suite run, with no network at all.
2. **Crawl a sample.** Open the entry page, collect same-site links, rank product and category paths above everything else, and take the top N. Default N is 3. This is a sample, not a crawl.
3. **Render and snapshot.** Each page loads in Chromium at 1280x900 with reduced motion. One pass over the rendered DOM produces a snapshot: text runs with their computed colours and effective background, focusables in DOM order with their accessible names, form controls, images, headings, the page language.
4. **Dispatch auditors.** The orchestrator runs every registered auditor against the page through a bounded pool (default 3 at a time), collects findings, and records any auditor that throws.
5. **Capture evidence.** One screenshot per finding, cropped to the failing element with padding, plus a full-page screenshot per page.
6. **Propose a fix.** A `Fixer` copies the source checkout, makes its edits in the copy, and returns a unified diff. Nothing is applied to the live site, and nothing is applied to the source checkout either.
7. **Verify.** Apply the patch to a fresh copy of the source, rescan it, and compare. Report which findings no longer reproduce, which remain, and whether the patch introduced anything new.
8. **Report.** `report.md` and a self-contained `report.html`, plus `patches/`, `evidence/` and `findings.json`.

## 3. The checks

Each check is one file implementing the `Auditor` interface. `kind` says whether it reads the snapshot or drives the page.

| id | kind | What it establishes | WCAG 2.2 criteria |
| --- | --- | --- | --- |
| `axe` | browser | Runs the unmodified axe-core engine with the WCAG 2.0/2.1/2.2 A and AA tag sets. One finding per failing node. | 1.1.1, 1.3.1, 1.4.1, 1.4.3, 1.4.4, 1.4.10, 1.4.11, 1.4.12, 2.1.1, 2.1.2, 2.2.1, 2.2.2, 2.4.1, 2.4.2, 2.4.4, 2.4.6, 2.4.7, 2.5.3, 2.5.8, 3.1.1, 3.2.1, 3.2.2, 3.3.1, 3.3.2, 3.3.4, 4.1.2 |
| `keyboard-focus` | browser | Presses Tab up to 20 times. Records what actually receives focus, whether the sequence follows DOM order, and whether anything about the element's appearance changed when it was focused. Flags positive `tabindex`, focus-order inversions, and elements with no visible focus indicator. | 2.4.3, 2.4.7 |
| `color-contrast` | snapshot | Computes the contrast ratio of every text run from the computed colour and the effective background, blending alpha and walking ancestors. Applies 3:1 for large text and 4.5:1 otherwise. | 1.4.3 |
| `form-labels` | snapshot | Every visible `input`, `select` and `textarea` must have a programmatic name. A placeholder-only name and a title-only name are separate findings because they are separate problems. | 1.3.1, 3.3.2, 4.1.2 |
| `image-alt` | snapshot | Missing `alt` attribute, alt text that is a file name or camera default, and alt text that is a generic word. `alt=""` is treated as valid: it is how a decorative image is marked. | 1.1.1 |
| `link-names` | snapshot | Links, buttons and role-button/link elements must have an accessible name. Also flags the same link text pointing at different destinations. | 2.4.4, 4.1.2 |

Deliberately not included: best-practice axe rules (they are not failures of a criterion), and anything that needs a person's judgement.

### What a check must return

A finding carries: the auditor id, a stable rule id, a title, the WCAG criterion and level, an impact, the canonical CSS selector, the failing HTML, the measurements as evidence lines, and a fix hint. Findings with the same criterion on the same element from two engines are collapsed into one, keeping the purpose-built check's wording and recording the other engine as corroboration.

## 4. Scoring

Per page:

```
weight(critical) = 8, weight(serious) = 5, weight(moderate) = 2, weight(minor) = 1
penalty  = sum of the heaviest weight for each distinct (rule, criterion) on the page
score    = max(0, round(100 * (1 - penalty / 80)))
site     = round(mean of page scores))
```

A rule counts once per page however many elements fail it, so a page with 200 unlabelled images is not scored 200 times worse than a page with one. A page reaches zero at a penalty of 80.

This number exists to prioritise work. It is:

- **not** a compliance score,
- **not** comparable with any other tool's number,
- **not** a percentage of WCAG criteria passed,
- **not** stable across versions of the checks, because the checks change.

The report states all of this next to the number.

## 5. The fixer

```ts
interface Fixer {
  readonly id: string;
  readonly requiresModel: boolean;
  propose(request: FixRequest): Promise<FixProposal>;
}
```

**`claude-code`** shells out to the unmodified Claude Code CLI, `claude -p <prompt>`, with the working directory set to a copy of the store's checkout. The end user authenticates that CLI with their own Claude subscription. AccessPatch:

- never accepts, stores, proxies or forwards a credential,
- deletes `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `OPENAI_API_KEY` and `CLAUDE_API_KEY` from the child environment,
- fails with a message naming the install and login steps when the binary is absent,
- gives the model an explicit instruction never to add an overlay and never to write that the site is accessible or compliant.

**`fake`** makes the mechanical edits with no model: alt attributes derived from file names, `aria-label` on unnamed controls, `aria-label` on icon-only links and buttons, and a `:focus-visible` rule. It records everything it did not touch and why. Same input, same patch, every run. It is what the tests and dry runs use.

## 6. Explicit non-claims

AccessPatch does not, and must not:

- claim or imply that a site, a page or a component complies with WCAG 2.2, the ADA, the European Accessibility Act, Section 508 or any other standard or law;
- call a site, a page or a component "accessible";
- issue, imply or sell a certificate, badge, statement of conformance or audit attestation;
- describe itself as an overlay, or behave like one by injecting scripts or rewriting pages at runtime;
- guarantee that fixing the findings listed makes a site accessible.

`src/report/claims.ts` enforces the wording. Every generated report is scanned for compliance claims, certificate claims, guarantee claims and overlay language before it is written; if any appear, report generation throws instead of shipping. The negation forms the report itself uses ("not an overlay", "does not certify compliance") are allowed.

The rule exists because the law now says so. The FTC's final order against accessiBe, issued 21 April 2025 in docket C-4817, bans the claim that an automated product "can make any website compliant with WCAG" ([order](https://search.ftc.gov/system/files/ftc_gov/pdf/d-o.222_3156_-_accessibe_final_consent_package_without_signatures-2.pdf)). A product that sells fixes instead of certificates does not need that claim.

## 7. What automated checking cannot catch

Stated in every report, and true:

- whether alt text describes the right thing;
- whether the reading order makes sense;
- anything behind a login, a checkout, a payment step or a captcha;
- interaction that needs a real person: drag and drop, hover-only menus, live chat, video captions, recovery from a failed payment;
- contrast for text over a photograph or gradient (skipped, not guessed, and counted in the report);
- cognitive load, plain language, consistent help, error-message quality;
- anything on a page the sample did not include.

## 8. Out of scope for this version

- Opening pull requests. The patch and the commands are produced; the PR needs the store's repository and a token, which this version does not take.
- Authenticated scans. No cookie jar, no login flow.
- Multi-page crawling beyond the sample, sitemaps, or a full site inventory.
- Component-level audits (a design system, a checkout SDK) rather than a rendered site.
- Anything that spends money or contacts a third party.

## 9. Determinism and tests

No test touches the network. The suite runs the whole pipeline against two local fixtures:

- `fixtures/broken-store`: a storefront with planted failures across eight criteria; the test asserts each planted failure is found by the check that owns it, and that every finding has a selector, evidence, HTML and a screenshot.
- `fixtures/clean-store`: the same shape of page with the failures removed; the test asserts zero findings, which is what stops the checks from becoming a false-positive machine.

Also tested: the pool never exceeds its limit and preserves order, a crashing auditor is recorded rather than fatal, the fake fixer's patch applies cleanly with `git apply`, the claims guard rejects a report that would claim compliance, and two runs on the same page produce identical findings.

The Claude Code fixer is tested up to the boundary: binary detection, the failure message, and the prompt it builds. The model call itself needs a real binary and a real subscription, which is the one step that cannot be faked honestly.
