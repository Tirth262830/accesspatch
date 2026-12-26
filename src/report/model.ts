import type { FixProposal } from "../fixer/types.js";
import { listAuditors } from "../orchestrator/auditor.js";
import { CRITERIA } from "../wcag.js";
import type { Finding, RunError, ScanResult } from "../types.js";
import { DISCLAIMER } from "./claims.js";
import { dedupeFindings } from "./dedupe.js";
import { scoreSite, type ScoreSummary } from "./score.js";

/** A readable name for whatever was scanned, file targets included. */
export function displayTarget(entryUrl: string): string {
  try {
    const url = new URL(entryUrl);
    if (url.protocol === "file:") {
      const parts = url.pathname.split("/").filter(Boolean);
      const dir = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
      return (dir ?? "local site").replace(/[-_]+/g, " ");
    }
    return url.host;
  } catch {
    return entryUrl;
  }
}

export interface LocatedFinding extends Finding {
  pageUrl: string;
  pageTitle: string;
  pageSource?: string;
}

export interface CriterionGroup {
  criterion: string;
  name: string;
  level: string;
  since22: boolean;
  findings: LocatedFinding[];
}

export interface VerificationSummary {
  applied: boolean;
  patchLabel: string;
  before: number;
  after: number;
  cleared: { ruleId: string; criterion: string; selector: string; title: string }[];
  remaining: { ruleId: string; criterion: string; selector: string; title: string }[];
  /** Full-page screenshots of the rescanned copy, when they were kept. */
  afterScreenshots?: { pageUrl: string; path: string }[];
  note?: string;
}

export interface ReportInput {
  scan: ScanResult;
  proposals: FixProposal[];
  verification?: VerificationSummary;
  fixer: { name: string; requiresModel: boolean; available: boolean; detail: string };
  outDir: string;
  generatedAt?: string;
}

export interface UnmeasuredText {
  pageUrl: string;
  selector: string;
  text: string;
  reason: string;
}

export interface UnmeasuredContrast {
  total: number;
  reasons: { reason: string; count: number }[];
  samples: UnmeasuredText[];
}

export interface ReportModel {
  title: string;
  generatedAt: string;
  toolVersion: string;
  entryUrl: string;
  durationMs: number;
  score: ScoreSummary;
  pages: { url: string; title: string; score: number; screenshot?: string; source?: string; failures: number }[];
  groups: CriterionGroup[];
  findings: LocatedFinding[];
  auditors: { id: string; title: string; kind: string; criteria: string[] }[];
  errors: RunError[];
  proposals: FixProposal[];
  verification?: VerificationSummary;
  fixer: ReportInput["fixer"];
  duplicateCount: number;
  unmeasurable: UnmeasuredContrast;
  /** Contrast claims the screenshot disproved. */
  withdrawnContrast: number;
  /** How much of the page's text the contrast check could actually judge. */
  coverage: { measured: number; total: number };
  disclaimer: string;
}

/** Text whose contrast could not be measured: counted, reasoned, never scored. */
function collectUnmeasured(scan: ScanResult): UnmeasuredContrast {
  const reasons = new Map<string, number>();
  const samples: UnmeasuredText[] = [];
  let total = 0;

  for (const page of scan.pages) {
    for (const note of page.unmeasured ?? []) {
      total++;
      const reason = note.reason.trim() || "the background behind it could not be determined";
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      if (samples.length < 12) {
        samples.push({ pageUrl: page.url, selector: note.selector, text: note.text, reason });
      }
    }
    for (const text of page.snapshot.texts) {
      if (text.backgroundMeasurable) continue;
      total++;
      const reason = text.backgroundReason?.trim() || "the background behind it could not be determined";
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
      if (samples.length < 12) {
        samples.push({ pageUrl: page.url, selector: text.selector, text: text.text, reason });
      }
    }
  }

  return {
    total,
    reasons: [...reasons.entries()]
      .map(([reason, count]) => ({ reason, count }))
      .sort((a, b) => b.count - a.count),
    samples,
  };
}

function criterionSort(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export function buildReportModel(input: ReportInput): ReportModel {
  const { scan } = input;

  const located: LocatedFinding[] = [];
  for (const page of scan.pages) {
    for (const finding of page.findings) {
      located.push({ ...finding, pageUrl: page.url, pageTitle: page.title, pageSource: page.sourcePath });
    }
  }

  const deduped = dedupeFindings(located);
  const groups = new Map<string, CriterionGroup>();
  for (const finding of deduped.findings) {
    const meta = CRITERIA[finding.criterion];
    const group = groups.get(finding.criterion) ?? {
      criterion: finding.criterion,
      name: meta?.name ?? "Unknown criterion",
      level: meta?.level ?? finding.level,
      since22: !!meta?.since22,
      findings: [],
    };
    group.findings.push(finding);
    groups.set(finding.criterion, group);
  }

  const sortedGroups = [...groups.values()].sort((a, b) => criterionSort(a.criterion, b.criterion));
  for (const group of sortedGroups) {
    group.findings.sort((a, b) => a.pageUrl.localeCompare(b.pageUrl) || a.selector.localeCompare(b.selector));
  }

  const scored = scoreSite(scan.pages);
  const unmeasurable = collectUnmeasured(scan);

  return {
    title: `Accessibility failures and fixes: ${displayTarget(scan.entryUrl)}`,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    toolVersion: scan.toolVersion,
    entryUrl: scan.entryUrl,
    durationMs: scan.durationMs,
    score: { ...scored, totalFailures: deduped.findings.length },
    pages: scan.pages.map((page, index) => ({
      url: page.url,
      title: page.title,
      score: scored.pages[index]?.score ?? 0,
      screenshot: page.fullScreenshot,
      source: page.sourcePath,
      failures: page.findings.length,
    })),
    groups: sortedGroups,
    findings: deduped.findings,
    auditors: listAuditors().map((a) => ({ id: a.id, title: a.title, kind: a.kind, criteria: a.criteria })),
    errors: scan.errors,
    proposals: input.proposals,
    verification: input.verification,
    fixer: input.fixer,
    duplicateCount: deduped.collapsed,
    unmeasurable,
    withdrawnContrast: scan.pages.reduce((total, page) => total + (page.contrastWithdrawn ?? 0), 0),
    coverage: {
      measured: Math.max(0, scan.pages.reduce((total, page) => total + page.snapshot.texts.length, 0) - unmeasurable.total),
      total: scan.pages.reduce((total, page) => total + page.snapshot.texts.length, 0),
    },
    disclaimer: DISCLAIMER,
  };
}
