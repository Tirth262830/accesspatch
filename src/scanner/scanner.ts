import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import type { Browser, BrowserContext, Page } from "playwright";
import { Orchestrator, type OrchestratorEvent } from "../orchestrator/orchestrator.js";
import { loadAuditorFiles } from "../auditors/index.js";
import { launchBrowser } from "./browser.js";
import { discoverPages } from "./crawl.js";
import { CANONICAL_SELECTORS_SCRIPT, SELECTORS_TOKEN, SNAPSHOT_SCRIPT } from "./page-scripts.js";
import { decodePng } from "./png.js";
import { validateContrast } from "./pixel-contrast.js";
import type { Finding, PageSnapshot, RunError, ScanResult, ScannedPage } from "../types.js";
import { TOOL_VERSION } from "../version.js";

export interface ScanOptions {
  /** An http(s) URL, or a local directory/file. */
  target: string;
  outDir: string;
  maxPages?: number;
  concurrency?: number;
  auditorIds?: string[];
  onEvent?: (event: OrchestratorEvent) => void;
}

export interface ResolvedTarget {
  entryUrl: string;
  /** Present when the target is local: the folder that holds the site's source. */
  sourceDir?: string;
}

export function resolveTarget(target: string): ResolvedTarget {
  if (/^https?:\/\//i.test(target)) return { entryUrl: target };

  const absolute = isAbsolute(target) ? target : resolve(process.cwd(), target);
  if (!existsSync(absolute)) {
    throw new Error(`Target not found: ${absolute}. Pass an http(s) URL or a local file/directory.`);
  }
  const stats = statSync(absolute);
  if (stats.isDirectory()) {
    const index = ["index.html", "index.htm"].map((f) => join(absolute, f)).find((f) => existsSync(f));
    if (!index) throw new Error(`No index.html in ${absolute}`);
    return { entryUrl: pathToFileURL(index).href, sourceDir: absolute };
  }
  return { entryUrl: pathToFileURL(absolute).href, sourceDir: dirname(absolute) };
}

function sourcePathFor(url: string, sourceDir: string | undefined): string | undefined {
  if (!sourceDir || !url.startsWith("file:")) return undefined;
  try {
    return fileURLToPath(url.split("#")[0]);
  } catch {
    return undefined;
  }
}

function safeFileName(input: string): string {
  return input.replace(/[^a-z0-9._-]+/gi, "-").slice(0, 80);
}

/** Element screenshot with breathing room, so the report shows the thing itself. */
async function captureEvidence(page: Page, selector: string, filePath: string, pad = 14): Promise<{ ok: boolean; error?: string }> {
  try {
    const target = selector.includes(">>>") ? selector.split(">>>").pop()!.trim() : selector;
    const locator = page.locator(target).first();
    await locator.scrollIntoViewIfNeeded({ timeout: 1500 }).catch(() => undefined);
    const box = await locator.boundingBox();
    if (!box || box.width < 1 || box.height < 1) return { ok: false, error: "the element has no box on the page" };
    const clip = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad), width: box.width + pad * 2, height: box.height + pad * 2 };
    try {
      await page.screenshot({ path: filePath, clip });
      return { ok: true };
    } catch {
      // An element outside the viewport is exactly the one a reader most wants to
      // see, so take the same box out of the full page instead of giving up. The
      // rect is read in page coordinates, which is what a full-page clip uses.
      const rect = await locator
        .evaluate((el) => {
          const r = el.getBoundingClientRect();
          return { x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height };
        })
        .catch(() => null);
      if (!rect || rect.width < 1 || rect.height < 1) return { ok: false, error: "the element has no box on the page" };
      await page.screenshot({
        path: filePath,
        fullPage: true,
        clip: { x: Math.max(0, rect.x - pad), y: Math.max(0, rect.y - pad), width: rect.width + pad * 2, height: rect.height + pad * 2 },
      });
      return { ok: true };
    }
  } catch (error) {
    return { ok: false, error: (error as Error).message.split("\n")[0] };
  }
}

/**
 * A contrast number with no picture behind it is exactly the claim a developer
 * cannot check, and white-on-white is the shape they distrust most. No evidence,
 * no finding: it becomes unmeasured, with the reason, and stays out of the score.
 * Other rules keep their finding, because their evidence is the measurement and
 * the HTML, not a crop.
 */
export function evidencePolicy(
  finding: Finding,
  captured: boolean,
  screenshotPath: string,
  captureError?: string,
): { finding?: Finding; unmeasured?: { selector: string; text: string; reason: string } } {
  if (!captured && finding.ruleId === "contrast-below-minimum") {
    return {
      unmeasured: {
        selector: finding.selector,
        text: finding.html.replace(/^"|"$/g, ""),
        reason: `no evidence screenshot of the element could be captured${captureError ? ` (${captureError})` : ""}`,
      },
    };
  }
  return { finding: captured ? { ...finding, screenshot: screenshotPath } : finding };
}

/**
 * The deterministic half. No model, no API key: a browser, axe-core, a
 * snapshot of the rendered DOM, and the auditor pool.
 */
export async function scanSite(options: ScanOptions): Promise<ScanResult> {
  const startedAt = new Date();
  const started = Date.now();
  const maxPages = Math.max(1, options.maxPages ?? 3);
  const concurrency = Math.max(1, options.concurrency ?? 3);
  const { entryUrl, sourceDir } = resolveTarget(options.target);
  const evidenceDir = join(options.outDir, "evidence");
  await mkdir(evidenceDir, { recursive: true });

  await loadAuditorFiles();
  const orchestrator = new Orchestrator({ concurrency, auditorIds: options.auditorIds, onEvent: options.onEvent });

  const { browser, note } = await launchBrowser();
  const pages: ScannedPage[] = [];
  const errors: RunError[] = [];
  let context: BrowserContext | undefined;

  try {
    context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      reducedMotion: "reduce",
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);

    await page.goto(entryUrl, { waitUntil: "load" });
    await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);

    const urls = await discoverPages(page, entryUrl, maxPages);

    for (let index = 0; index < urls.length; index++) {
      const url = urls[index];
      try {
        if (index > 0) {
          await page.goto(url, { waitUntil: "load" });
          await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => undefined);
        }
        const snapshot = (await page.evaluate(SNAPSHOT_SCRIPT)) as PageSnapshot;
        const { findings, errors: auditErrors } = await orchestrator.auditPage({ url, page, snapshot, pageIndex: index });
        errors.push(...auditErrors);

        // Evidence: one screenshot per distinct failure, plus the whole page.
        const pageShots: string[] = [];
        const pageShotName = `page-${index + 1}-${safeFileName(new URL(url).pathname.split("/").pop() || "index")}.png`;
        const pageShotPath = join(evidenceDir, pageShotName);
        try {
          await page.screenshot({ path: pageShotPath, fullPage: true });
          pageShots.push(pageShotName);
        } catch {
          /* a page that cannot be screenshotted still reports its findings */
        }

        // One selector dialect for the whole report, so dedupe can see that two
        // engines found the same element.
        const selectors = findings.map((f) => (f.selector.includes(">>>") ? f.selector.split(">>>").pop()!.trim() : f.selector));
        let canonical: (string | null)[] = [];
        try {
          canonical = (await page.evaluate(
            CANONICAL_SELECTORS_SCRIPT.replace(SELECTORS_TOKEN, JSON.stringify(selectors)),
          )) as (string | null)[];
        } catch {
          canonical = [];
        }
        const normalized = findings.map((finding, i) => ({ ...finding, selector: canonical[i] ?? finding.selector }));

        const withEvidence: Finding[] = [];
        const unmeasured: { selector: string; text: string; reason: string }[] = [];
        let contrastWithdrawn = 0;
        for (const finding of normalized) {
          const name = `${safeFileName(finding.auditorId)}-${finding.id}.png`;
          const shotPath = join(evidenceDir, name);
          // A contrast crop is measured pixel by pixel, so it holds the element's
          // own box and nothing beside it: a neighbour's colours are not this
          // element's background.
          const shot = await captureEvidence(page, finding.selector, shotPath, finding.ruleId === "contrast-below-minimum" ? 0 : 14);
          const captured = shot.ok;
          let decided: { finding?: Finding; unmeasured?: { selector: string; text: string; reason: string } } = evidencePolicy(
            finding,
            captured,
            `evidence/${name}`,
            shot.error,
          );

          // A contrast number is a claim about what was painted. The crop is the
          // only thing that shows it, so it decides: the ratio comes from the
          // pixels, and a crop that cannot give one is not measured.
          if (captured && finding.ruleId === "contrast-below-minimum" && decided.finding) {
            try {
              decided = validateContrast(decided.finding, decodePng(await readFile(shotPath)));
            } catch {
              decided = {
                unmeasured: {
                  selector: finding.selector,
                  text: finding.html.replace(/^"|"$/g, ""),
                  reason: "the screenshot of the element could not be read",
                },
              };
            }
          }

          if (decided.unmeasured) unmeasured.push(decided.unmeasured);
          if (decided.finding) {
            // Nested elements repeat the same words: a tile, the div inside it and
            // the paragraph inside that are one thing a shopper sees. Keep the
            // outermost and drop the rest, or one label counts three times.
            const repeated =
              decided.finding.ruleId === "contrast-below-minimum" &&
              withEvidence.some((kept) => kept.ruleId === "contrast-below-minimum" && kept.html === decided.finding!.html);
            if (!repeated) withEvidence.push(decided.finding);
          }
          else if (!decided.unmeasured && finding.ruleId === "contrast-below-minimum") contrastWithdrawn++;
        }

        pages.push({
          url,
          title: snapshot.title,
          sourcePath: sourcePathFor(url, sourceDir),
          fullScreenshot: pageShots[0] ? `evidence/${pageShots[0]}` : undefined,
          snapshot,
          findings: withEvidence,
          unmeasured,
          contrastWithdrawn,
          errors: auditErrors,
        });
      } catch (error) {
        errors.push({ scope: url, message: (error as Error).message });
      }
    }

    // The result is written before anything is torn down. Teardown is the least
    // trustworthy part of a real-site scan, and it must never decide whether a
    // finished run has an output.
    const result: ScanResult = {
      entryUrl,
      pages,
      findings: pages.flatMap((p) => p.findings),
      errors,
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - started,
      toolVersion: TOOL_VERSION,
      options: { maxPages, concurrency, fixer: "pending" },
    };

    await writeFile(join(options.outDir, "findings.json"), JSON.stringify(result, null, 2), "utf8");
    await writeFile(join(options.outDir, "browser.txt"), `browser: ${note}\n`, "utf8");
    return result;
  } finally {
    // Defensive, ordered and time-boxed: a browser that is already gone, or one
    // that never answers, cannot turn a completed scan into a lost report.
    await closeQuietly(context);
    await closeQuietly(browser);
  }
}

/**
 * Closes a Playwright handle without ever throwing and without waiting forever.
 * On a heavy page `close()` can reject ("Target page, context or browser has
 * been closed") or hang, and the process then exits with nothing written.
 */
export async function closeQuietly(
  target: { close: () => Promise<void> } | undefined,
  timeoutMs = 5_000,
): Promise<void> {
  if (!target) return;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.resolve()
        .then(() => target.close())
        .catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } catch {
    /* teardown is best effort by definition */
  } finally {
    if (timer) clearTimeout(timer);
  }
}
