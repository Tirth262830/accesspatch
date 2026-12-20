import type { Page } from "playwright";

const PRODUCT_HINTS = ["/product", "/products", "/p/", "/shop", "/category", "/categories", "/collections", "/item", "/dp/"];
const LOW_VALUE_HINTS = ["/cart", "/checkout", "/login", "/signin", "/privacy", "/terms", "/account"];

/** Same origin for http(s); same directory tree for local files. */
export function sameSite(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    if (ua.protocol === "file:" && ub.protocol === "file:") {
      const dir = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
      return dir(ua.pathname) === dir(ub.pathname);
    }
    return ua.origin === ub.origin;
  } catch {
    return false;
  }
}

function score(url: string): number {
  const path = new URL(url).pathname.toLowerCase();
  if (LOW_VALUE_HINTS.some((h) => path.includes(h))) return 0;
  if (PRODUCT_HINTS.some((h) => path.includes(h))) return 3;
  if (path.endsWith("/") || path.endsWith(".html") || path.endsWith(".htm")) return 2;
  return 1;
}

/**
 * Small crawl: the entry page plus a handful of product/category pages.
 * Deliberately bounded. AccessPatch is a sample of a store, not a full audit.
 */
export async function discoverPages(page: Page, entryUrl: string, maxPages: number): Promise<string[]> {
  const hrefs = await page.evaluate(() =>
    Array.prototype.slice
      .call(document.querySelectorAll("a[href]"))
      .map((a: HTMLAnchorElement) => a.href)
      .filter((h: string) => !!h),
  );

  const entry = entryUrl.split("#")[0];
  const seen = new Set<string>([entry]);
  const candidates: string[] = [];
  for (const href of hrefs) {
    const clean = href.split("#")[0];
    if (!clean || seen.has(clean)) continue;
    if (!sameSite(clean, entry)) continue;
    if (!/^https?:|^file:/.test(clean)) continue;
    seen.add(clean);
    candidates.push(clean);
  }
  candidates.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
  return [entry, ...candidates.slice(0, Math.max(0, maxPages - 1))];
}
