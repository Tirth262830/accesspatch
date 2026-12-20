import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collectDiff, initBaseline } from "./diff.js";
import type { Fixer, FixProposal, FixRequest } from "./types.js";
import type { Finding } from "../types.js";

/**
 * Deterministic fixer used by tests and dry runs. It makes the small,
 * mechanical edits a machine can make safely, and records the rest as
 * decisions a human still has to take. No model, no key, same output every run.
 */

function titleCase(input: string): string {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export function altFromSrc(src: string): string {
  const base = src.split(/[?#]/)[0].split("/").pop() ?? "";
  const stem = base.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
  if (!stem) return "Product photo";
  return titleCase(stem);
}

function slugFromHref(href: string): string {
  const path = href.split(/[?#]/)[0].replace(/\/+$/, "");
  const last = path.split("/").pop() ?? "";
  const stem = last.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ").trim();
  return stem ? titleCase(stem) : "Open page";
}

function fixImages(html: string): { html: string; count: number } {
  let count = 0;
  const out = html.replace(/<img\b([^>]*?)(\/?)>/gi, (match, attrs: string, slash: string) => {
    if (/\balt\s*=/i.test(attrs)) return match;
    if (/\baria-hidden\s*=\s*["']true["']/i.test(attrs)) return match;
    const src = /src\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    count++;
    return `<img${attrs} alt="${altFromSrc(src)}"${slash ? "/" : ""}>`;
  });
  return { html: out, count };
}

function fixControlNames(html: string): { html: string; count: number } {
  let count = 0;
  const out = html.replace(/<(input|select|textarea)\b([^>]*?)(\/?)>/gi, (match, tag: string, attrs: string, slash: string) => {
    const type = (/type\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "").toLowerCase();
    if (tag.toLowerCase() === "input" && ["hidden", "submit", "button", "reset", "image"].includes(type)) return match;
    if (/\baria-label(ledby)?\s*=/i.test(attrs)) return match;
    const id = /id\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    if (id) return match; // a <label for> may already point here; do not double-label
    const name = /name\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
    const label = name ? titleCase(name.replace(/[-_]+/g, " ")) : "Field";
    count++;
    return `<${tag}${attrs} aria-label="${label}"${slash ? "/" : ""}>`;
  });
  return { html: out, count };
}

function fixIconOnlyControls(html: string): { html: string; count: number } {
  let count = 0;
  const out = html.replace(
    /<(a|button)\b([^>]*)>\s*((?:<img\b[^>]*>|<svg\b[\s\S]*?<\/svg>|<i\b[^>]*>\s*<\/i>|<span\b[^>]*class\s*=\s*["'][^"']*icon[^"']*["'][^>]*>\s*<\/span>)\s*)<\/\1>/gi,
    (match, tag: string, attrs: string, inner: string) => {
      if (/\baria-label\s*=/i.test(attrs)) return match;
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
      const title = /title\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? "";
      const imgAlt = /<img\b[^>]*\balt\s*=\s*["']([^"']+)["']/i.exec(inner)?.[1] ?? "";
      const label = imgAlt || title || slugFromHref(href);
      count++;
      return `<${tag}${attrs} aria-label="${label}">${inner}</${tag}>`;
    },
  );
  return { html: out, count };
}

const FOCUS_CSS = `
/* AccessPatch: visible focus indicator on every interactive element (WCAG 2.4.7) */
a:focus-visible,
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible,
[tabindex]:focus-visible {
  outline: 2px solid #1a1a1a;
  outline-offset: 2px;
}
`;

const HANDLED_RULES = [
  "img-missing-alt",
  "axe:image-alt",
  "control-no-name",
  "control-placeholder-only",
  "axe:label",
  "control-empty-name",
  "axe:link-name",
  "axe:button-name",
  "focus-not-visible",
];

export class FakeFixer implements Fixer {
  readonly id = "fake";
  readonly requiresModel = false;

  async propose(request: FixRequest): Promise<FixProposal> {
    await rm(request.workDir, { recursive: true, force: true });
    await mkdir(request.workDir, { recursive: true });
    await cp(request.siteDir, request.workDir, { recursive: true });
    initBaseline(request.workDir);

    const ruleIds = new Set(request.findings.map((f) => f.ruleId));
    const notes: string[] = [];
    const counts = { alt: 0, controls: 0, iconControls: 0, focus: 0 };

    const entries = await readdir(request.workDir, { withFileTypes: true });
    const htmlFiles = entries.filter((e) => e.isFile() && /\.html?$/i.test(e.name)).map((e) => e.name);
    const cssFiles = entries.filter((e) => e.isFile() && /\.css$/i.test(e.name)).map((e) => e.name);

    for (const file of htmlFiles) {
      const path = join(request.workDir, file);
      let html = await readFile(path, "utf8");

      if (ruleIds.has("img-missing-alt") || ruleIds.has("axe:image-alt")) {
        const result = fixImages(html);
        html = result.html;
        counts.alt += result.count;
      }
      if (ruleIds.has("control-no-name") || ruleIds.has("control-placeholder-only") || ruleIds.has("axe:label")) {
        const result = fixControlNames(html);
        html = result.html;
        counts.controls += result.count;
      }
      if (ruleIds.has("control-empty-name") || ruleIds.has("axe:link-name") || ruleIds.has("axe:button-name")) {
        const result = fixIconOnlyControls(html);
        html = result.html;
        counts.iconControls += result.count;
      }
      await writeFile(path, html, "utf8");
    }

    if (ruleIds.has("focus-not-visible")) {
      if (cssFiles.length > 0) {
        const cssPath = join(request.workDir, cssFiles[0]);
        const css = await readFile(cssPath, "utf8");
        await writeFile(cssPath, css + FOCUS_CSS, "utf8");
        counts.focus = 1;
        notes.push(`Added a :focus-visible rule to ${cssFiles[0]}. Check it against the store's brand colours.`);
      } else {
        for (const file of htmlFiles) {
          const path = join(request.workDir, file);
          const html = await readFile(path, "utf8");
          await writeFile(path, html.replace("</head>", `<style>${FOCUS_CSS}</style></head>`), "utf8");
        }
        counts.focus = 1;
        notes.push("No stylesheet found, so the focus rule was added inline in each page's <head>.");
      }
    }

    const needsHuman = [...ruleIds].filter((rule) => !HANDLED_RULES.includes(rule));
    if (needsHuman.length) {
      notes.push(
        `Not touched by the deterministic fixer, needs a person: ${needsHuman.join(", ")}. ` +
          "Contrast, alt-text meaning and ambiguous link text depend on content or design intent, so a machine should not invent them.",
      );
    }
    if (counts.controls > 0) {
      notes.push(`Added aria-label to ${counts.controls} form control(s). A visible <label> is the better long-term fix.`);
    }

    const { diff, files } = collectDiff(request.workDir);
    return {
      id: `fix-${Date.now()}`,
      fixerId: this.id,
      status: diff.trim() ? "proposed" : "skipped",
      summary: diff.trim()
        ? `Deterministic fixes: ${counts.alt} alt attribute(s), ${counts.controls} control name(s), ${counts.iconControls} icon-only control name(s), focus style ${counts.focus ? "added" : "unchanged"}`
        : "No mechanical fix applied",
      files,
      diff,
      notes,
    };
  }
}

export function findingsForFakeFixer(findings: Finding[]): Finding[] {
  return findings.filter((f) => f.impact !== "minor");
}
