#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { scanSite, resolveTarget } from "./scanner/scanner.js";
import { createFixer, fixerAvailability, type FixerName } from "./fixer/index.js";
import { FixerUnavailableError, type FixProposal } from "./fixer/types.js";
import { buildReportModel, type VerificationSummary } from "./report/model.js";
import { renderMarkdown } from "./report/markdown.js";
import { renderHtml } from "./report/html.js";
import { writePatches } from "./report/patches.js";
import { verifyPatch } from "./report/verify.js";
import { assertNoClaims } from "./report/claims.js";
import { TOOL_VERSION } from "./version.js";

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
}

const USAGE = `AccessPatch ${TOOL_VERSION}

Finds WCAG 2.2 AA failures on an online store, writes the code fix, and shows the evidence.
Sells the fix, not the certificate.

Usage:
  accesspatch scan <url-or-local-dir> [options]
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

Environment:
  ACCESS_PATCH_CLAUDE_BIN     path to the Claude Code CLI (default: claude)
  ACCESS_PATCH_CHROMIUM_PATH  path to a Chromium binary
  ACCESS_PATCH_CLAUDE_TIMEOUT_MS  fixer timeout (default 600000)

No API key is used, stored or proxied. The Claude Code fixer runs the user's own
CLI, signed in with their own Claude subscription.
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
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exit(1);
  });
