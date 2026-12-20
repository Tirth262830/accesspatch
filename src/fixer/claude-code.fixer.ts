import { spawn, spawnSync } from "node:child_process";
import { cp, mkdir, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectDiff, initBaseline } from "./diff.js";
import { FixerUnavailableError, type Fixer, type FixProposal, type FixRequest } from "./types.js";

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_FINDINGS_IN_PROMPT = 40;

/** Env vars that would turn this into a metered API call. AccessPatch refuses them. */
const CREDENTIAL_ENV = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "OPENAI_API_KEY", "CLAUDE_API_KEY"];

function resolveBinary(bin: string): string | null {
  if (bin.includes("/")) return existsSync(bin) ? bin : null;
  const result = spawnSync("which", [bin], { encoding: "utf8" });
  if (result.status !== 0) return null;
  const found = result.stdout.trim();
  return found && existsSync(found) ? found : null;
}

function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const key of CREDENTIAL_ENV) delete env[key];
  env.CLAUDE_CODE_ENTRYPOINT = env.CLAUDE_CODE_ENTRYPOINT ?? "accesspatch";
  return env;
}

export function buildPrompt(request: FixRequest): string {
  const byCriterion = new Map<string, typeof request.findings>();
  for (const finding of request.findings) {
    const list = byCriterion.get(finding.criterion) ?? [];
    list.push(finding);
    byCriterion.set(finding.criterion, list);
  }

  const lines: string[] = [
    "You are fixing accessibility failures in the website source in this directory.",
    "",
    "Rules you must follow:",
    "- Fix only the failures listed below. Do not refactor, reformat or restyle anything else.",
    "- Edit the smallest set of files that fixes the cause. If a colour token is wrong, fix the token.",
    "- Never add an accessibility overlay, widget or script that rewrites the page at runtime.",
    "- Never write that the site is accessible, compliant, WCAG certified or ADA compliant. You are fixing specific failures.",
    "- If a failure needs a design decision you cannot make safely (for example, what an image shows), leave it and say so in your final message.",
    "",
    `Failures (${request.findings.length} total):`,
    "",
  ];

  let count = 0;
  for (const [criterion, findings] of byCriterion) {
    lines.push(`## WCAG ${criterion}`);
    for (const finding of findings) {
      if (count++ >= MAX_FINDINGS_IN_PROMPT) break;
      lines.push(`- ${finding.title}`);
      lines.push(`  - element: ${finding.selector}`);
      lines.push(`  - html: ${finding.html}`);
      lines.push(`  - measured: ${finding.evidence.join("; ")}`);
    }
    lines.push("");
  }

  lines.push("When you are done, reply with a short list of what you changed and anything you left alone.");
  return lines.join("\n");
}

/**
 * Shells out to the unmodified Claude Code CLI. The end user authenticates it
 * with their own Claude subscription. AccessPatch never sees, stores or proxies
 * a credential, and passes no key to the child process.
 */
export class ClaudeCodeFixer implements Fixer {
  readonly id = "claude-code";
  readonly requiresModel = true;
  private readonly bin: string;
  private readonly extraArgs: string[];
  private readonly timeoutMs: number;

  constructor(options: { bin?: string; extraArgs?: string[]; timeoutMs?: number } = {}) {
    this.bin = options.bin ?? process.env.ACCESS_PATCH_CLAUDE_BIN ?? "claude";
    this.extraArgs =
      options.extraArgs ??
      (process.env.ACCESS_PATCH_CLAUDE_ARGS ? process.env.ACCESS_PATCH_CLAUDE_ARGS.split(" ").filter(Boolean) : []);
    this.timeoutMs = options.timeoutMs ?? Number(process.env.ACCESS_PATCH_CLAUDE_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  }

  async propose(request: FixRequest): Promise<FixProposal> {
    const resolved = resolveBinary(this.bin);
    if (!resolved) {
      throw new FixerUnavailableError(
        `Claude Code CLI not found (looked for "${this.bin}").\n` +
          "AccessPatch does not call a model API itself and never handles credentials.\n" +
          "Install Claude Code and sign in with your own Claude subscription:\n" +
          "  npm install -g @anthropic-ai/claude-code\n" +
          "  claude          # then run /login\n" +
          "Then re-run, or point at the binary:\n" +
          "  ACCESS_PATCH_CLAUDE_BIN=/path/to/claude accesspatch scan <target>\n" +
          "Nothing was changed and no key was used.",
      );
    }

    await rm(request.workDir, { recursive: true, force: true });
    await mkdir(request.workDir, { recursive: true });
    await cp(request.siteDir, request.workDir, { recursive: true });
    initBaseline(request.workDir);

    const prompt = buildPrompt(request);
    const args = [...this.extraArgs, "-p", prompt];
    const started = Date.now();

    const run = await new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolveRun) => {
      const child = spawn(resolved, args, { cwd: request.workDir, env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, this.timeoutMs);
      child.stdout?.on("data", (d) => (stdout += d.toString()));
      child.stderr?.on("data", (d) => (stderr += d.toString()));
      child.on("error", (error) => {
        clearTimeout(timer);
        resolveRun({ code: null, stdout, stderr: stderr + error.message, timedOut });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolveRun({ code, stdout, stderr, timedOut });
      });
    });

    const notes = [`Claude Code finished in ${Math.round((Date.now() - started) / 1000)}s with exit code ${run.code ?? "null"}.`];
    if (run.timedOut) {
      return {
        id: `fix-${Date.now()}`,
        fixerId: this.id,
        status: "failed",
        summary: "Claude Code timed out",
        files: [],
        diff: "",
        notes,
        error: `Timed out after ${this.timeoutMs}ms`,
      };
    }
    if (run.code !== 0) {
      return {
        id: `fix-${Date.now()}`,
        fixerId: this.id,
        status: "failed",
        summary: "Claude Code exited with an error",
        files: [],
        diff: "",
        notes,
        error: run.stderr.trim().split("\n").slice(-12).join("\n") || `exit code ${run.code}`,
      };
    }

    const { diff, files } = collectDiff(request.workDir);
    if (run.stdout.trim()) notes.push(`Claude Code said: ${run.stdout.trim().split("\n").slice(-6).join(" ")}`);

    return {
      id: `fix-${Date.now()}`,
      fixerId: this.id,
      status: diff.trim() ? "proposed" : "skipped",
      summary: diff.trim() ? `Claude Code changed ${files.length} file(s)` : "Claude Code made no changes",
      files,
      diff,
      notes,
    };
  }
}

export function claudeBinaryStatus(bin = process.env.ACCESS_PATCH_CLAUDE_BIN ?? "claude"): { found: boolean; path: string | null } {
  const resolved = resolveBinary(bin);
  return { found: !!resolved, path: resolved };
}

export function claudeWorkDir(outDir: string): string {
  return join(outDir, "fixes", "claude-code");
}
