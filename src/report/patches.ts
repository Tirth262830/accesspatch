import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { FixProposal } from "../fixer/types.js";

export interface WrittenPatches {
  files: string[];
  combined: string | null;
  skipped: FixProposal[];
}

/**
 * Patches are plain unified diffs with a/ and b/ prefixes, so they apply with
 * `git apply` from the root of the store's repository. Nothing is applied to
 * any site: the patch is an artefact the store's own engineer reviews.
 */
export async function writePatches(outDir: string, proposals: FixProposal[]): Promise<WrittenPatches> {
  const dir = join(outDir, "patches");
  await mkdir(dir, { recursive: true });
  const files: string[] = [];
  const skipped: FixProposal[] = [];
  const usable = proposals.filter((p) => p.status === "proposed" && p.diff.trim());

  for (const proposal of proposals) {
    if (!usable.includes(proposal)) skipped.push(proposal);
  }

  let index = 1;
  for (const proposal of usable) {
    const name = `${String(index).padStart(4, "0")}-${proposal.fixerId}.patch`;
    await writeFile(join(dir, name), proposal.diff.trim() + "\n", "utf8");
    files.push(`patches/${name}`);
    index++;
  }

  let combined: string | null = null;
  if (usable.length) {
    const body = usable.map((p) => p.diff.trim()).join("\n");
    await writeFile(join(dir, "all.patch"), body + "\n", "utf8");
    combined = "patches/all.patch";
  }

  const readme = [
    "# Patches",
    "",
    "Apply from the root of the store's repository:",
    "",
    "```bash",
    combined ? `git apply --check ${combined}   # verify it applies cleanly` : "# no patches were produced",
    combined ? `git apply ${combined}` : "",
    "```",
    "",
    "Each patch is a normal unified diff. Nothing here has been applied to any live site.",
    "",
  ].join("\n");
  await writeFile(join(dir, "README.md"), readme, "utf8");

  return { files, combined, skipped };
}
