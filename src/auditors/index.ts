/**
 * Built-in auditors register themselves when their file loads. Adding a check
 * means adding one `*.auditor.ts` file here; the directory scan below picks it
 * up without touching this file. The static imports are a belt-and-braces
 * guarantee for bundles that cannot resolve module URLs at runtime.
 */
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import "./axe.auditor.js";
import "./color-contrast.auditor.js";
import "./form-labels.auditor.js";
import "./image-alt.auditor.js";
import "./keyboard-focus.auditor.js";
import "./link-names.auditor.js";

const here = dirname(fileURLToPath(import.meta.url));
const loaded = new Set<string>();

export async function loadAuditorFiles(): Promise<string[]> {
  let entries: string[] = [];
  try {
    entries = readdirSync(here);
  } catch {
    return [];
  }
  const discovered: string[] = [];
  for (const entry of entries) {
    if (!/\.auditor\.(ts|js)$/.test(entry)) continue;
    if (loaded.has(entry)) continue;
    loaded.add(entry);
    try {
      await import(pathToFileURL(join(here, entry)).href);
      discovered.push(entry);
    } catch {
      // The static imports above already cover the built-in set; a discovery
      // failure must not take the run down.
    }
  }
  return discovered;
}
