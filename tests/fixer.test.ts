import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { FakeFixer } from "../src/fixer/fake.fixer.js";
import { ClaudeCodeFixer, buildPrompt, claudeBinaryStatus } from "../src/fixer/claude-code.fixer.js";
import { FixerUnavailableError, type FixRequest } from "../src/fixer/types.js";
import { createFixer, fixerAvailability } from "../src/fixer/index.js";
import type { Finding } from "../src/types.js";

const BROKEN = resolve(process.cwd(), "fixtures/broken-store");

function finding(partial: Partial<Finding> & { ruleId: string; criterion: string }): Finding {
  return {
    id: partial.ruleId,
    auditorId: partial.auditorId ?? "test",
    ruleId: partial.ruleId,
    title: partial.title ?? "title",
    criterion: partial.criterion,
    level: "A",
    impact: partial.impact ?? "serious",
    selector: partial.selector ?? "#x",
    html: partial.html ?? "<div id=x>",
    evidence: partial.evidence ?? ["evidence"],
    fixHint: "fix it",
  };
}

const findings: Finding[] = [
  finding({ ruleId: "img-missing-alt", criterion: "1.1.1", impact: "critical" }),
  finding({ ruleId: "control-placeholder-only", criterion: "3.3.2" }),
  finding({ ruleId: "control-empty-name", criterion: "4.1.2", impact: "critical" }),
  finding({ ruleId: "focus-not-visible", criterion: "2.4.7" }),
  finding({ ruleId: "contrast-below-minimum", criterion: "1.4.3" }),
];

describe("FakeFixer", () => {
  it("produces a patch that applies cleanly to an untouched copy", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "accesspatch-fix-"));
    const request: FixRequest = { findings, siteDir: BROKEN, workDir: join(scratch, "work"), pages: [] };
    const proposal = await new FakeFixer().propose(request);

    expect(proposal.status).toBe("proposed");
    expect(proposal.diff).toContain("alt=");
    expect(proposal.diff).toContain("aria-label=");
    expect(proposal.diff).toContain(":focus-visible");
    expect(proposal.files.length).toBeGreaterThan(0);

    const fresh = join(scratch, "fresh");
    await cp(BROKEN, fresh, { recursive: true });
    const patchFile = join(scratch, "fix.patch");
    await writeFile(patchFile, proposal.diff, "utf8");
    expect(() => execFileSync("git", ["apply", "--check", patchFile], { cwd: fresh, stdio: "pipe" })).not.toThrow();
  }, 60_000);

  it("says what it did not touch and why", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "accesspatch-fix-"));
    const proposal = await new FakeFixer().propose({ findings, siteDir: BROKEN, workDir: join(scratch, "w"), pages: [] });
    expect(proposal.notes.join(" ")).toMatch(/needs a person/);
    expect(proposal.notes.join(" ")).toContain("contrast-below-minimum");
  }, 60_000);

  it("derives alt text from the file name and flags it for a human", async () => {
    const scratch = await mkdtemp(join(tmpdir(), "accesspatch-fix-"));
    const proposal = await new FakeFixer().propose({ findings, siteDir: BROKEN, workDir: join(scratch, "w"), pages: [] });
    const patched = await readFile(join(scratch, "w", "index.html"), "utf8");
    expect(patched).toContain('alt="Hero"');
    expect(proposal.notes.join(" ")).toMatch(/human|person/i);
  }, 60_000);

  it("is deterministic", async () => {
    const a = await mkdtemp(join(tmpdir(), "accesspatch-fix-"));
    const b = await mkdtemp(join(tmpdir(), "accesspatch-fix-"));
    const one = await new FakeFixer().propose({ findings, siteDir: BROKEN, workDir: join(a, "w"), pages: [] });
    const two = await new FakeFixer().propose({ findings, siteDir: BROKEN, workDir: join(b, "w"), pages: [] });
    expect(two.diff).toEqual(one.diff);
  }, 60_000);
});

describe("ClaudeCodeFixer", () => {
  it("fails with a clear, actionable message when the CLI is absent", async () => {
    const fixer = new ClaudeCodeFixer({ bin: "/nonexistent/claude-binary" });
    await expect(fixer.propose({ findings, siteDir: BROKEN, workDir: join(tmpdir(), "unused"), pages: [] })).rejects.toThrow(
      FixerUnavailableError,
    );
    await expect(fixer.propose({ findings, siteDir: BROKEN, workDir: join(tmpdir(), "unused"), pages: [] })).rejects.toThrow(
      /Claude subscription/,
    );
  });

  it("tells the user to authenticate with their own subscription, never a key", async () => {
    const fixer = new ClaudeCodeFixer({ bin: "/nonexistent/claude-binary" });
    const error = await fixer
      .propose({ findings, siteDir: BROKEN, workDir: join(tmpdir(), "unused"), pages: [] })
      .catch((e) => e as Error);
    expect(error.message).toMatch(/does not call a model API itself/);
    expect(error.message).toMatch(/no key was used/i);
    expect(error.message).not.toMatch(/sk-ant/);
  });

  it("builds a prompt that forbids overlays and compliance claims", () => {
    const prompt = buildPrompt({ findings, siteDir: BROKEN, workDir: "/tmp/x", pages: [] });
    expect(prompt).toMatch(/Never add an accessibility overlay/);
    expect(prompt).toMatch(/Never write that the site is accessible, compliant/);
    expect(prompt).toContain("1.1.1");
    expect(prompt).toContain(findings[0].selector);
  });

  it("reports whether the binary is present without throwing", () => {
    const status = claudeBinaryStatus("/nonexistent/claude-binary");
    expect(status.found).toBe(false);
    expect(status.path).toBeNull();
  });
});

describe("fixer factory", () => {
  it("returns the fake fixer without a model", () => {
    const fixer = createFixer("fake");
    expect(fixer.requiresModel).toBe(false);
    expect(fixer.id).toBe("fake");
  });

  it("marks the Claude Code fixer as needing a model", () => {
    expect(createFixer("claude-code").requiresModel).toBe(true);
  });

  it("describes availability honestly", () => {
    const status = fixerAvailability("fake");
    expect(status.available).toBe(true);
    expect(status.detail).toContain("no model");
  });
});
