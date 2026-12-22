import { cp, mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ReportModel } from "../report/model.js";

/**
 * Before-and-after images for the pull request body.
 *
 * GitHub renders images in a body only from a URL it can fetch, so the images
 * have to live somewhere in the repository. They are committed on the working
 * branch, in one commit of their own, under `.accesspatch-evidence/`, and the
 * body says so and says the commit can be dropped before merging. They never
 * go on the base branch.
 */

export const EVIDENCE_DIR = ".accesspatch-evidence";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export interface EvidenceImage {
  kind: "before" | "after";
  pageIndex: number;
  pageLabel: string;
  /** Where the PNG is right now. */
  localPath: string;
  /** Where it goes in the repository, relative to the root. */
  repoPath: string;
}

function label(index: number, url: string, title: string): string {
  const name = title || url;
  return `page ${index + 1}: ${name}`;
}

async function usable(path: string): Promise<boolean> {
  try {
    const info = await stat(path);
    return info.isFile() && info.size > 0 && info.size <= MAX_IMAGE_BYTES;
  } catch {
    return false;
  }
}

export async function collectEvidence(input: {
  model: ReportModel;
  outDir: string;
  /** Where the rescan's screenshots were kept. */
  afterEvidenceDir?: string;
}): Promise<EvidenceImage[]> {
  const images: EvidenceImage[] = [];

  for (let index = 0; index < input.model.pages.length; index++) {
    const page = input.model.pages[index];
    if (!page.screenshot) continue;
    const localPath = join(input.outDir, page.screenshot);
    if (!(await usable(localPath))) continue;
    images.push({
      kind: "before",
      pageIndex: index,
      pageLabel: label(index, page.url, page.title),
      localPath,
      repoPath: `${EVIDENCE_DIR}/before-page-${index + 1}.png`,
    });
  }

  const after = input.model.verification?.afterScreenshots ?? [];
  for (let index = 0; index < after.length; index++) {
    const shot = after[index];
    if (!input.afterEvidenceDir) continue;
    const localPath = join(input.afterEvidenceDir, shot.path);
    if (!(await usable(localPath))) continue;
    const pageIndex = input.model.pages.findIndex((page) => page.url === shot.pageUrl);
    const resolved = pageIndex >= 0 ? pageIndex : index;
    const page = input.model.pages[resolved];
    images.push({
      kind: "after",
      pageIndex: resolved,
      pageLabel: label(resolved, shot.pageUrl, page?.title ?? ""),
      localPath,
      repoPath: `${EVIDENCE_DIR}/after-page-${resolved + 1}.png`,
    });
  }

  return images;
}

/** Copies the images into the checkout and returns the paths git has to add. */
export async function stageEvidence(dir: string, images: EvidenceImage[]): Promise<string[]> {
  const added: string[] = [];
  for (const image of images) {
    const target = join(dir, image.repoPath);
    await mkdir(dirname(target), { recursive: true });
    await cp(image.localPath, target);
    added.push(image.repoPath);
  }
  return added;
}

export function rawImageUrl(input: { owner: string; repo: string; sha: string; path: string }): string {
  const path = input.path
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `https://raw.githubusercontent.com/${input.owner}/${input.repo}/${input.sha}/${path}`;
}
