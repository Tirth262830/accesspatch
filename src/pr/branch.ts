import { createHash } from "node:crypto";

/**
 * Branch names are deterministic: the same target, day and patch produce the
 * same branch, so re-running a scan updates the pull request it opened instead
 * of opening a second one. They are also plain: lowercase, no spaces, no
 * characters git refuses, and short enough to read in a PR header.
 */

const PREFIX = "accesspatch/";
const MAX_SLUG = 28;
const MAX_LENGTH = 60;

/**
 * A readable, git-safe slug for whatever was scanned.
 *
 * A host plus the last two path segments, so `https://shop.example.com/product/coat`
 * reads as `shop-example-com-product-coat` and a local `fixtures/broken-store`
 * reads as `fixtures-broken-store` instead of the whole path.
 */
export function slugifyTarget(target: string): string {
  const raw = target.trim();
  let host = "";
  let path = raw;

  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw);
  if (scheme) {
    const rest = raw.slice(scheme[0].length);
    const name = scheme[1].toLowerCase();
    if (name === "http" || name === "https") {
      const slash = rest.indexOf("/");
      host = slash >= 0 ? rest.slice(0, slash) : rest;
      path = slash >= 0 ? rest.slice(slash) : "";
    } else {
      // file:///a/b/c -> keep the path, drop the scheme
      path = rest;
    }
  }

  path = path.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const segments = path.split("/").filter(Boolean);
  const parts = [host, ...segments.slice(-2)].filter(Boolean);

  let value = parts
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (value.length > MAX_SLUG) {
    // Cut at a word boundary so the name does not end mid-word.
    const cut = value.slice(0, MAX_SLUG);
    const boundary = cut.lastIndexOf("-");
    value = (boundary > 8 ? cut.slice(0, boundary) : cut).replace(/-+$/, "");
  }
  return value || "site";
}

/** Six hex characters from whatever identifies this run. */
export function shortSalt(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 6);
}

function stamp(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}${month}${day}`;
}

export interface BranchNameInput {
  /** The scan target: a URL or a directory. Only used for the slug. */
  target: string;
  /** Stable identity of the change, usually a hash of the patch. */
  salt?: string;
  date?: Date;
}

export function buildBranchName(input: BranchNameInput): string {
  const name = `${PREFIX}${slugifyTarget(input.target)}-${stamp(input.date ?? new Date())}-${shortSalt(input.salt ?? input.target)}`;
  if (!isValidBranchName(name)) {
    throw new Error(`Refusing to use "${name}" as a branch name: it is not a valid git ref.`);
  }
  return name;
}

/**
 * The subset of `git check-ref-format` that matters here: no spaces, no control
 * characters, none of ~ ^ : ? * [ \ , no "..", no "@{", no leading or trailing
 * slash, no component starting with a dot, no trailing ".lock", and no "-"
 * at the end (GitHub also refuses that).
 */
export function isValidBranchName(name: string): boolean {
  if (!name || name.length > MAX_LENGTH) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(name)) return false;
  if (name.includes("..") || name.includes("@{") || name.includes("//")) return false;
  if (name.startsWith("/") || name.endsWith("/") || name.startsWith(".") || name.endsWith(".")) return false;
  if (name.endsWith("-") || name.endsWith(".lock")) return false;
  if (name.split("/").some((part) => part === "" || part.startsWith(".") || part.endsWith(".lock"))) return false;
  return true;
}
