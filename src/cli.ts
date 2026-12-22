#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { scanSite, resolveTarget } from "./scanner/scanner.js";
import { createFixer, fixerAvailability, type FixerName } from "./fixer/index.js";
import { FixerUnavailableError, type FixProposal } from "./fixer/types.js";
import { buildReportModel, type ReportModel, type VerificationSummary } from "./report/model.js";
import { renderMarkdown } from "./report/markdown.js";
import { renderHtml } from "./report/html.js";
import { writePatches, type WrittenPatches } from "./report/patches.js";
import { verifyPatch } from "./report/verify.js";
import { assertNoClaims } from "./report/claims.js";
import { TOOL_VERSION } from "./version.js";
import { buildBranchName } from "./pr/branch.js";
import { buildPullRequestBody, buildPullRequestTitle } from "./pr/body.js";
import { buildFindingsComment, upsertScanComment } from "./pr/comment.js";
import { collectEvidence } from "./pr/evidence.js";
import { FakeGitHubClient } from "./pr/fake-client.js";
import { GitHubApiClient } from "./pr/github-client.js";
import { openDraftPullRequest, type CheckoutSource } from "./pr/opener.js";
import { DEFAULT_TOKEN_ENV, resolveToken } from "./pr/token.js";
import { parseRepositorySlug, type PullRequestClient } from "./pr/types.js";
import type { ScanResult } from "./types.js";

interface Args {
  command: string;
  target?: string;
  out: string;
  maxPages: number;
  concurrency: number;
  fixer: FixerName | "none";
  siteDir?: string;
  verify: boolean;
  auditors?: string[];
  quiet: boolean;
  pr: boolean;
  repo?: string;
  base?: string;
  repoPath?: string;
  tokenEnv: string;
  dryRun: boolean;
  prNumber?: number;
}

const USAGE = `AccessPatch ${TOOL_VERSION}

Finds WCAG 2.2 AA failures on an online store, writes the code fix, and shows the evidence.
Sells the fix, not the certificate.

Usage:
  accesspatch scan <url-or-local-dir> [options]
  accesspatch scan <url-or-local-dir> --pr --repo owner/name [--base main] [options]
  accesspatch comment --out <report-dir> [--repo owner/name] [--pr <number>]
  accesspatch check-fixer

Options:
  --out <dir>          report directory (default ./accesspatch-report)
  --max-pages <n>      pages to scan, entry page included (default 3)
  --concurrency <n>    auditors running at once (default 3)
  --fixer <name>       fake | claude-code | none (default fake)
  --site-dir <path>    the store's source checkout the fixer may edit
  --auditors <ids>     comma separated auditor ids to run
  --no-verify          skip applying the patch to a copy and rescanning
  --quiet              only print the summary
  -h, --help           this text

Pull request options (with --pr):
  --pr                 open a draft pull request with the patch, after re-scanning it
  --repo <owner/name>  the repository to open it against (or set GITHUB_REPOSITORY)
  --base <branch>      the branch to open it against (default: the repository's default branch)
  --repo-path <path>   where the site source lives inside the repository (default: the root)
  --token-env <NAME>   the environment variable holding the token (default ${DEFAULT_TOKEN_ENV})
  --dry-run            check that the patch applies, build the branch and the body, push nothing

Comment options (with comment):
  --out <dir>          the report directory holding findings.json
  --repo <owner/name>  repository (or set GITHUB_REPOSITORY)
  --pr <number>        pull request number (or set ACCESS_PATCH_PR)

Environment:
  ${DEFAULT_TOKEN_ENV}            GitHub token: Contents read and write, Pull requests read and write
  GITHUB_REPOSITORY           owner/name, set for you inside GitHub Actions
  ACCESS_PATCH_PR             pull request number, set for you inside GitHub Actions
  ACCESS_PATCH_CLAUDE_BIN     path to the Claude Code CLI (default: claude)
  ACCESS_PATCH_CHROMIUM_PATH  path to a Chromium binary
  ACCESS_PATCH_CLAUDE_TIMEOUT_MS  fixer timeout (default 600000)

No API key is used, stored or proxied. The Claude Code fixer runs the user's own
CLI, signed in with their own Claude subscription. The GitHub token is read from
the environment only: never written into the repository, never committed, never printed.
`;

function parseArgs(argv: string[]): Args {
  const args: Args = {
    command: argv[0] && !argv[0].startsWith("-") ? argv[0] : "help",
    out: "./accesspatch-report",
    maxPages: 3,
    concurrency: 3,
    fixer: "fake",
    verify: true,
    quiet: false,
    pr: false,
    tokenEnv: DEFAULT_TOKEN_ENV,
    dryRun: false,
  };
  const rest = args.command === "help" ? argv : argv.slice(1);
  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    switch (token) {
      case "-h":
      case "--help":
        args.command = "help";
        break;
      case "--out":
        args.out = rest[++i] ?? args.out;
        break;
      case "--max-pages":
        args.maxPages = Number(rest[++i] ?? 3);
        break;
      case "--concurrency":
        args.concurrency = Number(rest[++i] ?? 3);
        break;
      case "--fixer": {
        const value = rest[++i];
        if (value !== "fake" && value !== "claude-code" && value !== "none") {
          throw new Error(`--fixer must be fake, claude-code or none (got "${value}")`);
        }
        args.fixer = value;
        break;
      }
      case "--site-dir":
        args.siteDir = rest[++i];
        break;
      case "--auditors":
        args.auditors = (rest[++i] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
        break;
      case "--no-verify":
        args.verify = false;
        break;
      case "--quiet":
        args.quiet = true;
        break;
      case "--pr": {
        // `scan --pr` opens a pull request; `comment --pr 12` names one.
        const next = rest[i + 1];
        if (next && /^\d+$/.test(next)) {
          args.prNumber = Number(next);
          i++;
        } else {
          args.pr = true;
        }
        break;
      }
      case "--repo":
        args.repo = rest[++i];
        break;
      case "--base":
        args.base = rest[++i];
        break;
      case "--repo-path":
        args.repoPath = rest[++i];
        break;
      case "--token-env":
        args.tokenEnv = rest[++i] ?? DEFAULT_TOKEN_ENV;
        break;
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--pr-number":
        args.prNumber = Number(rest[++i] ?? "");
        break;
      default:
        if (!token.startsWith("-") && !args.target) args.target = token;
        else if (token.startsWith("-")) throw new Error(`Unknown option ${token}`);
    }
  }
  return args;
}

function log(message: string): void {
  process.stderr.write(message + "\n");
}

/** The repository to work against: --repo first, then what Actions sets. */
function resolveRepository(args: Args): { owner: string; repo: string } | null {
  const slug = args.repo ?? process.env.GITHUB_REPOSITORY;
  if (!slug) return null;
  return parseRepositorySlug(slug);
}

function commitMessage(model: ReportModel, verification: VerificationSummary): string {
  const pages = model.pages.length;
  const fixed = verification.cleared.length;
  return [
    `fix(a11y): address ${fixed} accessibility failure(s) on ${pages} page(s)`,
    "",
    `Found by AccessPatch ${model.toolVersion} on ${model.entryUrl}.`,
    `The patch was re-scanned after applying it to a clean copy: ${verification.before} failure(s) before, ${verification.after} after.`,
    "",
    "This does not certify compliance, and a person should review the diff.",
  ].join("\n");
}

interface PrContext {
  args: Args;
  model: ReportModel;
  patches: WrittenPatches;
  outDir: string;
  verification?: VerificationSummary;
  scan: ScanResult;
}

async function runPrMode(context: PrContext): Promise<number> {
  const { args, model, patches, outDir, verification, scan } = context;

  if (!patches.combined) {
    log("Nothing to open a pull request with: the fixer produced no patch. Run with --fixer fake or --fixer claude-code.");
    return 1;
  }
  if (!verification || !verification.applied) {
    log("A pull request needs the before and after re-scan, and this run has none. Drop --no-verify so the patch is applied to a clean copy and measured again.");
    return 1;
  }
  const repository = resolveRepository(args);
  if (!repository) {
    log("Pass --repo owner/name (or set GITHUB_REPOSITORY) so AccessPatch knows which repository to open the pull request against.");
    return 1;
  }

  const patchText = await readFile(join(outDir, patches.combined), "utf8");
  const branch = buildBranchName({ target: scan.entryUrl, salt: patchText });
  const images = await collectEvidence({
    model,
    outDir,
    afterEvidenceDir: join(outDir, "evidence-after"),
  });

  const token = args.dryRun ? "" : resolveToken({ name: args.tokenEnv });
  const client: PullRequestClient = args.dryRun
    ? new FakeGitHubClient({ owner: repository.owner, repo: repository.repo })
    : new GitHubApiClient({ owner: repository.owner, repo: repository.repo, token });

  const base = args.base ?? (await client.getRepository()).defaultBranch;
  // A dry run has no token, so it clones the base branch the way anyone could.
  const checkout: CheckoutSource = { kind: "clone" };

  log(`${args.dryRun ? "Preparing (dry run)" : "Preparing"} a pull request into ${repository.owner}/${repository.repo}@${base}`);
  // The body is the product, so it is kept even when opening the pull request
  // fails: a reviewer can read exactly what would have been posted.
  let lastTitle = "";
  let lastBody = "";
  const keep = async (): Promise<void> => {
    if (!lastBody) return;
    await writeFile(join(outDir, "pr-body.md"), lastBody, "utf8");
    await writeFile(join(outDir, "pr-title.txt"), lastTitle + "\n", "utf8");
  };

  let result;
  try {
    result = await openDraftPullRequest({
      client,
      base,
      branch,
      commitMessage: commitMessage(model, verification),
      patchPath: join(outDir, patches.combined),
      repoPath: args.repoPath,
      checkout,
      scratchDir: join(outDir, "pr"),
      images,
      token: args.dryRun ? undefined : token,
      renderTitle: () => {
        lastTitle = buildPullRequestTitle({
          model,
          owner: repository.owner,
          repo: repository.repo,
          branch,
          base,
          headSha: "",
          images,
          diff: patchText,
        });
        return lastTitle;
      },
      renderBody: ({ headSha, images: rendered }) => {
        lastBody = buildPullRequestBody({
          model,
          owner: repository.owner,
          repo: repository.repo,
          branch,
          base,
          headSha,
          repoPath: args.repoPath,
          images: rendered,
          diff: patchText,
        });
        return lastBody;
      },
      dryRun: args.dryRun,
      log: (line) => log(`  ${line}`),
    });
  } catch (error) {
    await keep();
    if (lastBody) log(`  the title and body it would have posted are in ${outDir}/pr-title.txt and pr-body.md`);
    throw error;
  }

  await keep();

  process.stdout.write("\n");
  process.stdout.write(`Branch: ${result.branch} -> ${result.base}\n`);
  process.stdout.write(`Title:  ${result.title}\n`);
  process.stdout.write(`Body:   ${join(outDir, "pr-body.md")}\n`);
  if (result.dryRun) {
    process.stdout.write("Dry run: the patch applies and the branch is built. Nothing was pushed and no pull request was opened.\n");
    return 0;
  }
  if (result.reused) {
    process.stdout.write(`Pull request updated: ${result.url} (draft)\n`);
  } else {
    process.stdout.write(`Pull request opened: ${result.url} (draft, never merged by AccessPatch)\n`);
  }
  return 0;
}

async function runCommentCommand(args: Args): Promise<number> {
  const outDir = resolve(process.cwd(), args.out);
  let scan: ScanResult;
  try {
    scan = JSON.parse(await readFile(join(outDir, "findings.json"), "utf8")) as ScanResult;
  } catch {
    log(`No findings.json in ${outDir}. Run "accesspatch scan" first.`);
    return 1;
  }

  const model = buildReportModel({
    scan,
    proposals: [],
    fixer: { name: "none", requiresModel: false, available: false, detail: "not run (comment only)" },
    outDir,
  });
  const body = buildFindingsComment({
    model,
    commit: process.env.GITHUB_SHA,
    artifactUrl: process.env.ACCESS_PATCH_REPORT_URL,
  });

  const repository = resolveRepository(args);
  if (!repository) {
    log("Pass --repo owner/name (or set GITHUB_REPOSITORY).");
    return 1;
  }
  const raw = args.prNumber ?? Number(process.env.ACCESS_PATCH_PR ?? "");
  const number = Number.isFinite(raw) ? Number(raw) : NaN;
  if (!Number.isFinite(number) || number <= 0) {
    log("No pull request number: pass --pr <number> or set ACCESS_PATCH_PR.");
    return 1;
  }

  const client = new GitHubApiClient({
    owner: repository.owner,
    repo: repository.repo,
    token: resolveToken({ name: args.tokenEnv }),
  });
  const result = await upsertScanComment(client, number, body);
  process.stdout.write(`Findings comment ${result.action} on ${repository.owner}/${repository.repo}#${number}\n`);
  return 0;
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    log((error as Error).message);
    log("");
    process.stdout.write(USAGE);
    return 1;
  }

  if (args.command === "help" || (args.command === "scan" && !args.target)) {
    process.stdout.write(USAGE);
    return args.command === "help" ? 0 : 1;
  }

  if (args.command === "check-fixer") {
    for (const name of ["fake", "claude-code"] as FixerName[]) {
      const status = fixerAvailability(name);
      process.stdout.write(`${name}: ${status.available ? "available" : "not available"} - ${status.detail}\n`);
    }
    return 0;
  }

  if (args.command === "comment") {
    return runCommentCommand(args);
  }

  if (args.command !== "scan") {
    log(`Unknown command "${args.command}"`);
    process.stdout.write(USAGE);
    return 1;
  }

  const target = args.target!;
  const outDir = resolve(process.cwd(), args.out);
  await mkdir(outDir, { recursive: true });

  log(`AccessPatch ${TOOL_VERSION}`);
  log(`Scanning ${target} (up to ${args.maxPages} page(s), ${args.concurrency} auditors at a time)`);

  const scan = await scanSite({
    target,
    outDir,
    maxPages: args.maxPages,
    concurrency: args.concurrency,
    auditorIds: args.auditors,
    onEvent: (event) => {
      if (args.quiet) return;
      if (event.type === "auditor:done") log(`  ${event.auditorId}: ${event.findings} finding(s) in ${event.ms}ms`);
      if (event.type === "auditor:error") log(`  ${event.auditorId}: FAILED - ${event.message}`);
    },
  });

  log(`Scanned ${scan.pages.length} page(s) in ${(scan.durationMs / 1000).toFixed(1)}s, ${scan.findings.length} raw finding(s)`);

  const resolved = resolveTarget(target);
  const siteDir = args.siteDir ?? resolved.sourceDir;
  const proposals: FixProposal[] = [];

  if (args.fixer !== "none") {
    const availability = fixerAvailability(args.fixer);
    if (!siteDir) {
      log("No source checkout: pass --site-dir <path> so the fixer can propose real code changes. Skipping the fixer.");
    } else if (!availability.available) {
      log(`Fixer unavailable: ${availability.detail}`);
      proposals.push({
        id: "fix-unavailable",
        fixerId: args.fixer,
        status: "failed",
        summary: `${args.fixer} is not available on this machine`,
        files: [],
        diff: "",
        notes: [
          "The scan and the report are complete without a fixer. To produce patches, install the Claude Code CLI and sign in with your own Claude subscription, or use --fixer fake for the deterministic fixer.",
        ],
        error: availability.detail,
      });
    } else {
      log(`Running the ${args.fixer} fixer on ${siteDir}`);
      const fixer = createFixer(args.fixer);
      try {
        const proposal = await fixer.propose({
          findings: scan.findings,
          siteDir,
          workDir: join(outDir, "fixes", args.fixer),
          pages: scan.pages.map((p) => ({ url: p.url, sourcePath: p.sourcePath })),
        });
        proposals.push(proposal);
        log(`  ${proposal.summary}`);
        for (const note of proposal.notes) log(`  - ${note}`);
      } catch (error) {
        if (error instanceof FixerUnavailableError) {
          log(error.message);
        } else {
          log(`Fixer failed: ${(error as Error).message}`);
        }
        proposals.push({
          id: "fix-failed",
          fixerId: args.fixer,
          status: "failed",
          summary: `${args.fixer} could not propose a fix`,
          files: [],
          diff: "",
          notes: [],
          error: (error as Error).message,
        });
      }
    }
  }

  const patches = await writePatches(outDir, proposals);

  let verification: VerificationSummary | undefined;
  if (args.verify && patches.combined && siteDir) {
    log("Applying the patch to a throwaway copy and rescanning");
    try {
      verification = await verifyPatch({
        sourceDir: siteDir,
        patchPath: join(outDir, patches.combined),
        before: scan,
        maxPages: args.maxPages,
        // The rescan happens in a scratch copy that is deleted, so the "after"
        // screenshots are kept when a pull request will need them.
        evidenceDir: args.pr ? join(outDir, "evidence-after") : undefined,
      });
      log(`  ${verification.before} failure(s) before, ${verification.after} after`);
    } catch (error) {
      log(`  verification could not run: ${(error as Error).message}`);
    }
  }

  const availability = args.fixer === "none" ? { available: false, detail: "not run" } : fixerAvailability(args.fixer);
  const model = buildReportModel({
    scan,
    proposals,
    verification,
    fixer: { name: args.fixer, requiresModel: args.fixer === "claude-code", available: availability.available, detail: availability.detail },
    outDir,
  });

  const markdown = renderMarkdown(model);
  const html = renderHtml(model, outDir);
  // The product rule, enforced: a report that claims compliance never ships.
  assertNoClaims(markdown);
  assertNoClaims(html);

  await writeFile(join(outDir, "report.md"), markdown, "utf8");
  await writeFile(join(outDir, "report.html"), html, "utf8");

  process.stdout.write("\n");
  process.stdout.write(`AccessPatch ${TOOL_VERSION}\n`);
  process.stdout.write(`Pages scanned: ${scan.pages.length}\n`);
  process.stdout.write(`Score: ${model.score.site}/100 (${model.score.totalFailures} distinct failure(s), ${model.score.distinctRules} rule(s))\n`);
  process.stdout.write(`Report: ${join(outDir, "report.md")}\n`);
  process.stdout.write(`HTML:   ${join(outDir, "report.html")}\n`);
  if (patches.combined) process.stdout.write(`Patch:  ${join(outDir, patches.combined)}\n`);
  if (verification) {
    process.stdout.write(
      `Verified: ${verification.cleared.length} of ${verification.before} failure(s) no longer reproduce after the patch\n`,
    );
  }
  if (model.errors.length) {
    process.stdout.write(`Warnings: ${model.errors.length} auditor/page error(s), listed in the report\n`);
  }

  if (args.pr) {
    return runPrMode({ args, model, patches, outDir, verification, scan });
  }
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  });
