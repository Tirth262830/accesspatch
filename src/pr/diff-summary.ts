import type { Finding } from "../types.js";

/**
 * "What changed" for one finding, read out of the patch itself rather than
 * described in prose. The fixer replaces lines, so a removed line that contains
 * the failing element pairs with the added line beside it. When no line matches
 * (a stylesheet rule, say, which is added rather than replaced), the finding's
 * own fix hint is used and says so, because a guess about a change that is not
 * in the diff would be worse than no line at all.
 */

export interface FileDiff {
  path: string;
  removed: string[];
  added: string[];
}

export function parseUnifiedDiff(diff: string): Map<string, FileDiff> {
  const files = new Map<string, FileDiff>();
  let current: FileDiff | null = null;

  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
      const path = match ? match[2] : "";
      current = { path, removed: [], added: [] };
      files.set(path, current);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("+++ ") || line.startsWith("--- ") || line.startsWith("@@")) continue;
    if (line.startsWith("+")) {
      current.added.push(line.slice(1));
    } else if (line.startsWith("-")) {
      current.removed.push(line.slice(1));
    }
  }
  return files;
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function escapeTableText(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/** The tag and the attribute values that identify an element on its line. */
function elementKeys(html: string): { tag: string; values: string[] } {
  const tag = /^<\s*([a-z0-9-]+)/i.exec(html.trim())?.[1]?.toLowerCase() ?? "";
  const values: string[] = [];
  for (const match of html.matchAll(/\b(?:src|href|id|class|name|placeholder|alt|aria-label|title|type)\s*=\s*"([^"]{3,})"/gi)) {
    values.push(match[1]);
  }
  return { tag, values };
}

function lineMatches(removed: string, html: string): boolean {
  const line = normalise(removed);
  if (!line) return false;
  const { tag, values } = elementKeys(html);
  if (tag && !line.toLowerCase().includes(`<${tag}`)) return false;
  if (values.length === 0) {
    return line.includes(normalise(html).slice(0, 24));
  }
  return values.some((value) => line.includes(value));
}

function fileFor(finding: { pageSource?: string }, files: Map<string, FileDiff>): FileDiff | null {
  if (!finding.pageSource) return null;
  const base = finding.pageSource.split("/").pop();
  if (!base) return null;
  for (const diff of files.values()) {
    const candidate = diff.path.split("/").pop() ?? diff.path;
    if (candidate === base) return diff;
  }
  return null;
}

export function describeChange(finding: Finding & { pageSource?: string }, files: Map<string, FileDiff>): string {
  const diff = fileFor(finding, files);
  if (!diff) return finding.fixHint;

  for (let i = 0; i < diff.removed.length; i++) {
    if (!lineMatches(diff.removed[i], finding.html)) continue;
    const added = normalise(diff.added[i] ?? "");
    if (!added) break;
    return `\`${added.length > 160 ? `${added.slice(0, 157)}...` : added}\``;
  }
  return finding.fixHint;
}
