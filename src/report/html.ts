import { readFileSync } from "node:fs";
import { extname, join } from "node:path";
import { criterionLabel } from "../wcag.js";
import type { ReportModel } from "./model.js";
import { ZERO_AT_PENALTY } from "./score.js";

function esc(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

function dataUri(outDir: string, relative: string): string | null {
  try {
    const bytes = readFileSync(join(outDir, relative));
    const mime = MIME[extname(relative).toLowerCase()] ?? "image/png";
    return `data:${mime};base64,${bytes.toString("base64")}`;
  } catch {
    return null;
  }
}

function pageName(page: { url: string; source?: string }): string {
  if (page.source) return page.source.split("/").pop() ?? page.source;
  try {
    return new URL(page.url).pathname || page.url;
  } catch {
    return page.url;
  }
}

const CSS = `
:root{--ink:#16181d;--muted:#5c6470;--line:#e3e6ea;--bg:#fbfbfa;--card:#fff;--accent:#1f4d3a;--critical:#a3231b;--serious:#b8541a;--moderate:#8a6a00;--minor:#4a5568}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.wrap{max-width:960px;margin:0 auto;padding:48px 24px 96px}
h1{font-size:34px;line-height:1.2;letter-spacing:-.02em;margin:0 0 12px}
h2{font-size:22px;letter-spacing:-.01em;margin:56px 0 16px;padding-bottom:8px;border-bottom:1px solid var(--line)}
h3{font-size:18px;margin:36px 0 12px}
h4{font-size:16px;margin:24px 0 8px}
p{margin:0 0 12px}
.meta{color:var(--muted);font-size:14px;margin-bottom:28px}
.disclaimer{background:#fff8e6;border:1px solid #f0dca8;border-left:4px solid #c99a12;padding:16px 18px;border-radius:6px;font-size:15px;margin:24px 0}
.score{display:flex;align-items:baseline;gap:16px;margin:24px 0 8px}
.score b{font-size:44px;letter-spacing:-.03em;line-height:1}
.score span{color:var(--muted);font-size:15px}
table{width:100%;border-collapse:collapse;margin:16px 0;font-size:15px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line)}
th{font-weight:600;color:var(--muted);font-size:13px;text-transform:uppercase;letter-spacing:.04em}
td.num{font-variant-numeric:tabular-nums}
.card{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:20px 22px;margin:16px 0}
.chip{display:inline-block;font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;padding:3px 8px;border-radius:4px;color:#fff}
.critical{background:var(--critical)}.serious{background:var(--serious)}.moderate{background:var(--moderate)}.minor{background:var(--minor)}
.kv{color:var(--muted);font-size:14px;margin:6px 0}
code,pre{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
code{background:#f1f2f4;padding:2px 5px;border-radius:4px;word-break:break-word}
pre{background:#f6f7f8;border:1px solid var(--line);border-radius:6px;padding:12px 14px;overflow-x:auto;white-space:pre-wrap;word-break:break-word}
ul{margin:8px 0 12px;padding-left:22px}
li{margin:4px 0}
.shot{display:block;max-width:100%;border:1px solid var(--line);border-radius:6px;margin:12px 0}
.note{color:var(--muted);font-size:14px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@media(max-width:700px){.grid{grid-template-columns:1fr}}
footer{margin-top:64px;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:13px}
`;

export function renderHtml(model: ReportModel, outDir: string): string {
  const parts: string[] = [];
  parts.push("<!doctype html>");
  parts.push('<html lang="en"><head><meta charset="utf-8">');
  parts.push('<meta name="viewport" content="width=device-width,initial-scale=1">');
  parts.push(`<title>${esc(model.title)}</title>`);
  parts.push(`<style>${CSS}</style></head><body><div class="wrap">`);

  parts.push(`<h1>${esc(model.title)}</h1>`);
  parts.push(
    `<p class="meta">Generated ${esc(model.generatedAt)} by AccessPatch ${esc(model.toolVersion)} &middot; ${model.pages.length} page(s) scanned &middot; ${(
      model.durationMs / 1000
    ).toFixed(1)}s</p>`,
  );
  parts.push(`<div class="disclaimer">${esc(model.disclaimer)}</div>`);

  parts.push("<h2>Score</h2>");
  parts.push(
    `<div class="score"><b>${model.score.site}/100</b><span>${model.score.totalFailures} distinct failure(s) across ${model.score.distinctRules} rule(s) on this sample</span></div>`,
  );
  parts.push(
    `<p class="note">Severity-weighted count of distinct failing rules per page (critical 8, serious 5, moderate 2, minor 1; ${ZERO_AT_PENALTY} points is zero). A working number for prioritising fixes, not a compliance score, and not comparable with any other tool's number.</p>`,
  );
  if (model.coverage.total > 0) {
    const share = Math.round((model.coverage.measured / model.coverage.total) * 100);
    parts.push(
      `<p class="note">Contrast was measured on ${model.coverage.measured} of ${model.coverage.total} text elements on this sample (${share}%). The score is built only from what could be judged, so a higher score can mean a smaller sample: read the two together.</p>`,
    );
  }
  parts.push("<table><thead><tr><th>Page</th><th>Score</th><th>Failures</th></tr></thead><tbody>");
  for (const page of model.pages) {
    parts.push(`<tr><td>${esc(page.title || pageName(page))}</td><td class="num">${page.score}/100</td><td class="num">${page.failures}</td></tr>`);
  }
  parts.push("</tbody></table>");

  parts.push("<h2>What was checked</h2>");
  parts.push("<table><thead><tr><th>Check</th><th>Kind</th><th>WCAG criteria it can cite</th></tr></thead><tbody>");
  for (const auditor of model.auditors) {
    parts.push(
      `<tr><td>${esc(auditor.title)}<br><code>${esc(auditor.id)}</code></td><td>${esc(auditor.kind)}</td><td>${esc(
        auditor.criteria.join(", "),
      )}</td></tr>`,
    );
  }
  parts.push("</tbody></table>");
  if (model.duplicateCount > 0) {
    parts.push(`<p class="note">${model.duplicateCount} duplicate detection(s) collapsed where two engines found the same element failing the same criterion.</p>`);
  }

  parts.push("<h2>Failures by WCAG criterion</h2>");
  if (model.groups.length === 0) {
    parts.push(
      "<p>No failures were found by these checks on these pages. That is a result about this sample, not a statement that the site is accessible.</p>",
    );
  }

  for (const group of model.groups) {
    parts.push(
      `<h3>${esc(criterionLabel(group.criterion))} <span class="note">(level ${esc(group.level)}${group.since22 ? ", new in 2.2" : ""} &middot; ${
        group.findings.length
      } failure(s))</span></h3>`,
    );
    for (const finding of group.findings) {
      parts.push('<div class="card">');
      parts.push(`<h4>${esc(finding.title)} <span class="chip ${esc(finding.impact)}">${esc(finding.impact)}</span></h4>`);
      parts.push(
        `<p class="kv">${esc(finding.pageSource ? pageName({ url: finding.pageUrl, source: finding.pageSource }) : pageName({ url: finding.pageUrl }) )} &middot; <code>${esc(
          finding.selector,
        )}</code></p>`,
      );
      parts.push(`<p class="kv">Detected by ${esc([finding.auditorId, ...(finding.alsoReportedBy ?? [])].join(", "))}</p>`);
      parts.push(`<pre>${esc(finding.html)}</pre>`);
      parts.push("<ul>");
      for (const line of finding.evidence) parts.push(`<li>${esc(line)}</li>`);
      parts.push("</ul>");
      if (finding.screenshot) {
        const src = dataUri(outDir, finding.screenshot);
        if (src) parts.push(`<img class="shot" alt="${esc(finding.title)}" src="${src}">`);
        else parts.push(`<p class="note">Screenshot not embedded: ${esc(finding.screenshot)}</p>`);
      }
      parts.push(`<p><strong>Fix:</strong> ${esc(finding.fixHint)}</p>`);
      parts.push("</div>");
    }
  }

  if (model.unmeasurable.total > 0) {
    parts.push("<h2>Not measured</h2>");
    parts.push(
      `<p>${model.unmeasurable.total} text element(s) could not have their contrast measured, so none of them is counted as a failure or scored: a ratio measured against an invented background would be a claim nobody could reproduce.</p>`,
    );
    parts.push("<ul>");
    for (const entry of model.unmeasurable.reasons) {
      parts.push(`<li>${entry.count} element(s): ${esc(entry.reason)}</li>`);
    }
    parts.push("</ul>");
    parts.push("<p>Where they are, so each one can be checked by hand:</p><ul>");
    for (const sample of model.unmeasurable.samples) {
      parts.push(`<li><code>${esc(sample.selector)}</code> on ${esc(sample.pageUrl)}: "${esc(sample.text)}" (${esc(sample.reason)})</li>`);
    }
    parts.push("</ul>");
    parts.push(
      "<p>A person can measure these with a colour picker on a screenshot, or the store can flatten the background to a solid colour behind the text and run the scan again.</p>",
    );
  }

  if (model.withdrawnContrast > 0) {
    parts.push(
      `<p>${model.withdrawnContrast} contrast claim(s) were withdrawn because the screenshot of the element showed the text was legible after all. The styles said one thing and the paint said another, and the picture decides.</p>`,
    );
  }

  parts.push("<h2>Proposed fixes</h2>");
  if (model.proposals.length === 0) parts.push("<p>No fixer was run.</p>");
  for (const proposal of model.proposals) {
    parts.push('<div class="card">');
    parts.push(`<h4>${esc(proposal.summary)}</h4>`);
    parts.push(
      `<p class="kv">Fixer <code>${esc(proposal.fixerId)}</code> &middot; status ${esc(proposal.status)} &middot; ${
        proposal.files.length ? proposal.files.map((f) => `<code>${esc(f)}</code>`).join(" ") : "no files changed"
      }</p>`,
    );
    if (proposal.error) parts.push(`<pre>${esc(proposal.error)}</pre>`);
    if (proposal.notes.length) {
      parts.push("<ul>");
      for (const note of proposal.notes) parts.push(`<li>${esc(note)}</li>`);
      parts.push("</ul>");
    }
    if (proposal.diff.trim()) parts.push(`<pre>${esc(proposal.diff.trim())}</pre>`);
    parts.push("</div>");
  }

  if (model.verification) {
    const v = model.verification;
    parts.push("<h2>Before and after</h2>");
    parts.push(
      `<p>Patch applied to a clean copy and rescanned: <strong>${v.before}</strong> failure(s) before, <strong>${v.after}</strong> after.</p>`,
    );
    if (v.cleared.length) {
      parts.push("<p><strong>No longer reproduce:</strong></p><ul>");
      for (const item of v.cleared) parts.push(`<li>${esc(criterionLabel(item.criterion))}: ${esc(item.title)} on <code>${esc(item.selector)}</code></li>`);
      parts.push("</ul>");
    }
    if (v.remaining.length) {
      parts.push("<p><strong>Still reproduce:</strong></p><ul>");
      for (const item of v.remaining) parts.push(`<li>${esc(criterionLabel(item.criterion))}: ${esc(item.title)} on <code>${esc(item.selector)}</code></li>`);
      parts.push("</ul>");
    }
    if (v.note) parts.push(`<p class="note">${esc(v.note)}</p>`);
  }

  parts.push("<h2>What automated checking cannot catch</h2><ul>");
  for (const line of [
    "Whether alt text actually describes the product. A machine can tell that alt text is missing or is a file name; it cannot tell that \"blue shirt\" is the wrong description for a red one.",
    "Whether the reading order makes sense to a person. Focus order can be measured; comprehension cannot.",
    "Anything behind a login, a checkout, a payment step or a captcha. This run only sees pages it can open without credentials.",
    "Interaction that needs a real user: drag and drop, hover-only menus, live chat, video captions, error recovery after a failed payment.",
    "Contrast for text painted over a photograph or gradient. That was skipped here rather than guessed.",
    "Cognitive load, plain language, consistent help and error-message quality, which need a person reading the page with a task in mind.",
  ]) {
    parts.push(`<li>${esc(line)}</li>`);
  }
  if (model.unmeasurable.total > 0) {
    parts.push(
      `<li>${model.unmeasurable.total} text element(s) could not have their contrast measured at all. They are listed under "Not measured", not counted as failures and not scored.</li>`,
    );
  }
  parts.push("</ul>");

  parts.push("<h2>What this is not</h2><ul>");
  parts.push("<li>Not a compliance certificate, and not evidence of one.</li>");
  parts.push("<li>Not an overlay: every fix here is a change to the site's own code, not a script that patches the page at runtime.</li>");
  parts.push(
    "<li>Not a statement that any page is accessible. It is a list of failures found on a sample of pages by specific automated checks, with the evidence for each.</li>",
  );
  parts.push("</ul>");

  parts.push("<h2>Run details</h2><ul>");
  parts.push(`<li>Entry: <code>${esc(model.entryUrl)}</code></li>`);
  parts.push(`<li>Pages scanned: ${model.pages.length} (a sample, not a crawl of the whole store)</li>`);
  parts.push(`<li>Fixer: ${esc(model.fixer.name)} (${esc(model.fixer.detail)})</li>`);
  parts.push("</ul>");
  if (model.errors.length) {
    parts.push("<p><strong>Auditors or pages that failed during this run:</strong></p><ul>");
    for (const error of model.errors) {
      parts.push(`<li>${esc(error.auditorId ? `${error.auditorId} on ` : "")}${esc(error.scope)}: ${esc(error.message)}</li>`);
    }
    parts.push("</ul>");
  }

  parts.push(`<footer>AccessPatch ${esc(model.toolVersion)} &middot; ${esc(model.generatedAt)}</footer>`);
  parts.push("</div></body></html>");
  return parts.join("\n");
}
