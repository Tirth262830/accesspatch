import { criterionLabel } from "../wcag.js";
import type { ReportModel } from "./model.js";
import { ZERO_AT_PENALTY } from "./score.js";

function sourceLabel(finding: { pageSource?: string; pageUrl: string }): string {
  if (finding.pageSource) return finding.pageSource.split("/").pop() ?? finding.pageSource;
  try {
    return new URL(finding.pageUrl).pathname || finding.pageUrl;
  } catch {
    return finding.pageUrl;
  }
}

export function renderMarkdown(model: ReportModel): string {
  const out: string[] = [];
  out.push(`# ${model.title}`);
  out.push("");
  out.push(`> ${model.disclaimer}`);
  out.push("");
  out.push(
    `Generated ${model.generatedAt} by AccessPatch ${model.toolVersion}. Pages scanned: ${model.pages.length}. Run time: ${(model.durationMs / 1000).toFixed(1)}s.`,
  );
  out.push("");
  out.push("## Score");
  out.push("");
  out.push(
    `**${model.score.site}/100** on this sample of ${model.pages.length} page(s), with ${model.score.totalFailures} distinct failure(s) across ${model.score.distinctRules} rule(s).`,
  );
  out.push("");
  out.push(
    `This number is a severity-weighted count of distinct failing rules per page (critical 8, serious 5, moderate 2, minor 1; ${ZERO_AT_PENALTY} points is zero). It is a working number for prioritising fixes. It is not a compliance score and is not comparable with any other tool's number.`,
  );
  out.push("");
  if (model.coverage.total > 0) {
    const share = Math.round((model.coverage.measured / model.coverage.total) * 100);
    out.push(
      `Contrast was measured on ${model.coverage.measured} of ${model.coverage.total} text elements on this sample (${share}%). The score is built only from what could be judged, so a higher score can mean a smaller sample: read the two together.`,
    );
    out.push("");
  }
  out.push("| Page | Score | Failures |");
  out.push("| --- | --- | --- |");
  for (const page of model.pages) {
    out.push(`| ${page.title || sourceLabel({ pageUrl: page.url, pageSource: page.source })} | ${page.score}/100 | ${page.failures} |`);
  }
  out.push("");

  out.push("## What was checked");
  out.push("");
  out.push("| Check | Kind | WCAG criteria it can cite |");
  out.push("| --- | --- | --- |");
  for (const auditor of model.auditors) {
    out.push(`| ${auditor.title} (\`${auditor.id}\`) | ${auditor.kind} | ${auditor.criteria.join(", ")} |`);
  }
  out.push("");
  if (model.duplicateCount > 0) {
    out.push(`${model.duplicateCount} duplicate detection(s) collapsed where two engines found the same element failing the same criterion.`);
    out.push("");
  }

  out.push("## Failures by WCAG criterion");
  out.push("");
  if (model.groups.length === 0) {
    out.push(
      "No failures were found by these checks on these pages. That is a result about this sample, not a statement that the site is accessible.",
    );
    out.push("");
  }

  for (const group of model.groups) {
    out.push(`### ${criterionLabel(group.criterion)} (level ${group.level}${group.since22 ? ", new in 2.2" : ""})`);
    out.push("");
    out.push(`${group.findings.length} failure(s).`);
    out.push("");
    for (const finding of group.findings) {
      out.push(`#### ${finding.title}`);
      out.push("");
      out.push(`- Severity: **${finding.impact}**`);
      out.push(`- Page: \`${sourceLabel(finding)}\``);
      out.push(`- Element: \`${finding.selector}\``);
      out.push(`- Detected by: ${[finding.auditorId, ...(finding.alsoReportedBy ?? [])].join(", ")}`);
      out.push("");
      out.push("```html");
      out.push(finding.html);
      out.push("```");
      out.push("");
      out.push("Evidence:");
      for (const line of finding.evidence) out.push(`- ${line}`);
      out.push("");
      if (finding.screenshot) {
        out.push(`![${finding.title}](${finding.screenshot})`);
        out.push("");
      }
      out.push(`**Fix:** ${finding.fixHint}`);
      out.push("");
    }
  }

  if (model.unmeasurable.total > 0) {
    out.push("## Not measured");
    out.push("");
    out.push(
      `${model.unmeasurable.total} text element(s) could not have their contrast measured, so none of them is counted as a failure or scored: a ratio measured against an invented background would be a claim nobody can reproduce.`,
    );
    out.push("");
    for (const entry of model.unmeasurable.reasons) {
      out.push(`- ${entry.count} element(s): ${entry.reason}`);
    }
    out.push("");
    out.push("Where they are, so each one can be checked by hand:");
    out.push("");
    for (const sample of model.unmeasurable.samples) {
      out.push(`- \`${sample.selector}\` on ${sample.pageUrl}: "${sample.text}" (${sample.reason})`);
    }
    out.push("");
    out.push(
      "A person can measure these with a colour picker on a screenshot, or the store can flatten the background to a solid colour behind the text and run the scan again.",
    );
    out.push("");
  }

  if (model.withdrawnContrast > 0) {
    out.push(
      `${model.withdrawnContrast} contrast claim(s) were withdrawn because the screenshot of the element showed the text was legible after all. The styles said one thing and the paint said another, and the picture decides.`,
    );
    out.push("");
  }

  out.push("## Proposed fixes");
  out.push("");
  if (model.proposals.length === 0) {
    out.push("No fixer was run.");
    out.push("");
  }
  for (const proposal of model.proposals) {
    out.push(`### ${proposal.summary}`);
    out.push("");
    out.push(
      `Fixer: \`${proposal.fixerId}\`. Status: ${proposal.status}. Files: ${
        proposal.files.length ? proposal.files.map((f) => `\`${f}\``).join(", ") : "none"
      }.`,
    );
    out.push("");
    if (proposal.error) {
      out.push("```text");
      out.push(proposal.error);
      out.push("```");
      out.push("");
    }
    for (const note of proposal.notes) out.push(`- ${note}`);
    if (proposal.notes.length) out.push("");
    if (proposal.diff.trim()) {
      out.push("```diff");
      out.push(proposal.diff.trim());
      out.push("```");
      out.push("");
    }
  }

  if (model.verification) {
    const v = model.verification;
    out.push("## Before and after");
    out.push("");
    out.push(`Patch applied to a clean copy and rescanned: ${v.before} failure(s) before, ${v.after} after.`);
    out.push("");
    if (v.cleared.length) {
      out.push("No longer reproduce:");
      for (const item of v.cleared) out.push(`- ${criterionLabel(item.criterion)}: ${item.title} on \`${item.selector}\``);
      out.push("");
    }
    if (v.remaining.length) {
      out.push("Still reproduce:");
      for (const item of v.remaining) out.push(`- ${criterionLabel(item.criterion)}: ${item.title} on \`${item.selector}\``);
      out.push("");
    }
    if (v.note) {
      out.push(v.note);
      out.push("");
    }
  }

  out.push("## What automated checking cannot catch");
  out.push("");
  out.push(
    "- Whether alt text actually describes the product. A machine can tell that alt text is missing or is a file name; it cannot tell that \"blue shirt\" is the wrong description for a red one.",
  );
  out.push("- Whether the reading order makes sense to a person. Focus order can be measured; comprehension cannot.");
  out.push("- Anything behind a login, a checkout, a payment step or a captcha. This run only sees pages it can open without credentials.");
  out.push("- Interaction that needs a real user: drag and drop, hover-only menus, live chat, video captions, error recovery after a failed payment.");
  out.push("- Contrast for text painted over a photograph or gradient. That was skipped here rather than guessed.");
  out.push("- Cognitive load, plain language, consistent help and error-message quality, which need a person reading the page with a task in mind.");
  if (model.unmeasurable.total > 0) {
    out.push(
      `- ${model.unmeasurable.total} text element(s) could not have their contrast measured at all. They are listed under "Not measured", not counted as failures and not scored.`,
    );
  }
  out.push("");
  out.push("## What this is not");
  out.push("");
  out.push("- Not a compliance certificate, and not evidence of one.");
  out.push("- Not an overlay: every fix here is a change to the site's own code, not a script that patches the page at runtime.");
  out.push("- Not a statement that any page is accessible. It is a list of failures found on a sample of pages by specific automated checks, with the evidence for each.");
  out.push("");
  out.push("## Run details");
  out.push("");
  out.push(`- Entry: ${model.entryUrl}`);
  out.push(`- Pages scanned: ${model.pages.length} (a sample, not a crawl of the whole store)`);
  out.push(`- Fixer: ${model.fixer.name} (${model.fixer.detail})`);
  if (model.errors.length) {
    out.push("");
    out.push("Auditors or pages that failed during this run:");
    for (const error of model.errors) out.push(`- ${error.auditorId ? `${error.auditorId} on ` : ""}${error.scope}: ${error.message}`);
  }
  out.push("");
  return out.join("\n");
}
