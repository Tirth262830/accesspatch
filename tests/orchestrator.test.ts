import { describe, expect, it } from "vitest";
import { Orchestrator } from "../src/orchestrator/orchestrator.js";
import { defineAuditor, listAuditors } from "../src/orchestrator/auditor.js";
import { runPool } from "../src/orchestrator/pool.js";
import type { Finding, PageSnapshot } from "../src/types.js";
import type { Page } from "playwright";
// The scanner loads the built-in auditors this way; the registry itself is empty until then.
import "../src/auditors/index.js";

const emptySnapshot: PageSnapshot = {
  url: "about:blank",
  title: "",
  lang: "en",
  headings: [],
  focusables: [],
  texts: [],
  controls: [],
  images: [],
  viewport: { width: 1280, height: 900 },
};

describe("runPool", () => {
  it("never exceeds the concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const work = Array.from({ length: 12 }, (_, i) => i);
    const results = await runPool(work, 3, async (item) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return item * 2;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
    expect(results).toEqual(work.map((n) => n * 2));
  });

  it("returns results in input order even when tasks finish out of order", async () => {
    const results = await runPool([30, 5, 15], 3, async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      return ms;
    });
    expect(results).toEqual([30, 5, 15]);
  });

  it("handles an empty list", async () => {
    expect(await runPool([], 4, async () => 1)).toEqual([]);
  });
});

describe("auditor registry", () => {
  it("ships the six built-in checks, each self-registered", () => {
    const ids = listAuditors().map((a) => a.id);
    for (const expected of ["axe", "keyboard-focus", "color-contrast", "form-labels", "image-alt", "link-names"]) {
      expect(ids).toContain(expected);
    }
    for (const auditor of listAuditors()) {
      expect(typeof auditor.run).toBe("function");
      expect(auditor.criteria.length).toBeGreaterThan(0);
      expect(["snapshot", "browser"]).toContain(auditor.kind);
    }
  });

  it("refuses a duplicate auditor id", () => {
    const base = { title: "dup", kind: "snapshot" as const, criteria: ["1.1.1"], run: async () => [] };
    defineAuditor({ id: "dup-test", ...base });
    expect(() => defineAuditor({ id: "dup-test", ...base })).toThrow(/Duplicate auditor id/);
  });
});

describe("orchestrator", () => {
  const finding = (auditorId: string): Finding => ({
    id: `${auditorId}-1`,
    auditorId,
    ruleId: "r",
    title: "t",
    criterion: "1.1.1",
    level: "A",
    impact: "minor",
    selector: "#x",
    html: "<div id=x>",
    evidence: ["e"],
    fixHint: "f",
  });

  defineAuditor({
    id: "test-ok",
    title: "ok",
    kind: "snapshot",
    criteria: ["1.1.1"],
    run: async () => [finding("test-ok")],
  });

  defineAuditor({
    id: "test-throws",
    title: "throws",
    kind: "snapshot",
    criteria: ["1.1.1"],
    run: async () => {
      throw new Error("auditor exploded");
    },
  });

  it("collects findings from auditors that work", async () => {
    const orchestrator = new Orchestrator({ auditorIds: ["test-ok"] });
    const { findings, errors } = await orchestrator.auditPage({
      url: "about:blank",
      page: {} as Page,
      snapshot: emptySnapshot,
      pageIndex: 0,
    });
    expect(findings.map((f) => f.auditorId)).toEqual(["test-ok"]);
    expect(errors).toEqual([]);
  });

  it("records a crashing auditor instead of losing the run", async () => {
    const orchestrator = new Orchestrator({ auditorIds: ["test-ok", "test-throws"] });
    const { findings, errors } = await orchestrator.auditPage({
      url: "about:blank",
      page: {} as Page,
      snapshot: emptySnapshot,
      pageIndex: 0,
    });
    expect(findings).toHaveLength(1);
    expect(errors).toEqual([{ scope: "about:blank", auditorId: "test-throws", message: "auditor exploded" }]);
  });

  it("respects the concurrency limit across auditors", async () => {
    let active = 0;
    let peak = 0;
    for (let i = 0; i < 6; i++) {
      defineAuditor({
        id: `slow-${i}`,
        title: "slow",
        kind: "snapshot",
        criteria: ["1.1.1"],
        run: async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, 10));
          active--;
          return [];
        },
      });
    }
    const orchestrator = new Orchestrator({ concurrency: 2, auditorIds: ["slow-0", "slow-1", "slow-2", "slow-3", "slow-4", "slow-5"] });
    await orchestrator.auditPage({ url: "about:blank", page: {} as Page, snapshot: emptySnapshot, pageIndex: 0 });
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("emits progress events", async () => {
    const events: string[] = [];
    const orchestrator = new Orchestrator({ auditorIds: ["test-ok"], onEvent: (e) => events.push(e.type) });
    await orchestrator.auditPage({ url: "about:blank", page: {} as Page, snapshot: emptySnapshot, pageIndex: 0 });
    expect(events).toEqual(["auditor:start", "auditor:done"]);
  });
});
