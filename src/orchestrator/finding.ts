import { createHash } from "node:crypto";
import { criterionLevel, type Level } from "../wcag.js";
import type { Finding, Impact } from "../types.js";

export interface FindingInput {
  auditorId: string;
  ruleId: string;
  title: string;
  criterion: string;
  impact: Impact;
  selector: string;
  html: string;
  evidence: string[];
  fixHint: string;
  level?: Level;
}

export function findingId(input: { auditorId: string; ruleId: string; criterion: string; selector: string }): string {
  const key = [input.auditorId, input.ruleId, input.criterion, input.selector].join("|");
  return createHash("sha1").update(key).digest("hex").slice(0, 12);
}

export function makeFinding(input: FindingInput): Finding {
  const id = findingId(input);
  return {
    id,
    auditorId: input.auditorId,
    ruleId: input.ruleId,
    title: input.title,
    criterion: input.criterion,
    level: input.level ?? criterionLevel(input.criterion),
    impact: input.impact,
    selector: input.selector,
    html: input.html.replace(/\s+/g, " ").trim().slice(0, 400),
    evidence: input.evidence,
    fixHint: input.fixHint,
  };
}
