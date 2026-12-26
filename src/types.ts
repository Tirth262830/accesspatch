import type { Level } from "./wcag.js";

export type Impact = "critical" | "serious" | "moderate" | "minor";

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A finding is one specific, verifiable failure on one element of one page. */
export interface Finding {
  /** Stable across runs: derived from auditor, rule, criterion and selector. */
  id: string;
  auditorId: string;
  ruleId: string;
  title: string;
  criterion: string;
  level: Level;
  impact: Impact;
  selector: string;
  /** Outer HTML of the failing element, trimmed. */
  html: string;
  /** Measured facts a person can check by hand. */
  evidence: string[];
  fixHint: string;
  /** Path relative to the report directory, when a screenshot was captured. */
  screenshot?: string;
  alsoReportedBy?: string[];
}

export interface SnapshotFocusable {
  selector: string;
  tag: string;
  role: string;
  name: string;
  nameSource: string;
  tabIndex: number;
  domOrder: number;
  href: string;
  rect: Rect;
}

export interface SnapshotText {
  selector: string;
  /** The element's tag name, so a style or script block can be kept out of the text checks. */
  tag?: string;
  text: string;
  color: string;
  backgroundColor: string;
  /** False when what paints behind the text cannot be determined, so contrast is not measured. */
  backgroundMeasurable: boolean;
  /** Why it could not be measured, in words a person can check against the page. */
  backgroundReason?: string;
  fontSizePx: number;
  fontWeight: number;
  rect: Rect;
}

export interface SnapshotControl {
  selector: string;
  tag: string;
  type: string;
  name: string;
  nameSource: string;
  required: boolean;
  rect: Rect;
}

export interface SnapshotImage {
  selector: string;
  src: string;
  alt: string | null;
  ariaHidden: boolean;
  role: string;
  rect: Rect;
}

export interface PageSnapshot {
  url: string;
  title: string;
  lang: string | null;
  headings: { level: number; text: string }[];
  focusables: SnapshotFocusable[];
  texts: SnapshotText[];
  controls: SnapshotControl[];
  images: SnapshotImage[];
  viewport: { width: number; height: number };
}

export interface ScannedPage {
  url: string;
  title: string;
  /** Local source file when the page came from a local directory. */
  sourcePath?: string;
  fullScreenshot?: string;
  snapshot: PageSnapshot;
  findings: Finding[];
  /** Text the run declined to measure, with the reason, kept out of the findings. */
  unmeasured?: { selector: string; text: string; reason: string }[];
  /** Contrast claims the screenshot disproved, so they were withdrawn. */
  contrastWithdrawn?: number;
  /** Auditors that threw, recorded rather than hidden. */
  errors: RunError[];
}

export interface RunError {
  scope: string;
  auditorId?: string;
  message: string;
}

export interface ScanResult {
  entryUrl: string;
  pages: ScannedPage[];
  findings: Finding[];
  errors: RunError[];
  startedAt: string;
  durationMs: number;
  toolVersion: string;
  options: { maxPages: number; concurrency: number; fixer: string };
}
