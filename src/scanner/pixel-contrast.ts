import { contrastRatio, parseRgb, requiredRatio, type RGB } from "../auditors/contrast-math.js";
import type { Finding } from "../types.js";
import type { RgbaImage } from "./png.js";

/**
 * The claim, checked against the picture the report shows.
 *
 * A contrast number computed from CSS can disagree with what was painted: a
 * photograph laid over the white card the walk found, a gradient, a blend mode,
 * a text fill set by something other than `color`. The screenshot is the thing a
 * developer will look at, so it decides. Both colours are read from the crop: if
 * it shows one surface behind the text, the ratio those two colours give is the
 * finding. If it shows several, there is no single ratio to state and the element
 * is not measured.
 */

/** Below this many opaque pixels the crop is too small to say anything. */
const MIN_OPAQUE_PIXELS = 200;

/** One colour has to cover this share of the crop before it counts as the surface. */
const DOMINANT_SHARE = 0.7;

/** How close two colours must be to count as the same one. */
const SAME_COLOUR = 10;

/** A colour has to differ from the surface by this much to count as ink. */
const INK_DISTANCE = 40;

/** Ink has to cover at least this much of the non-surface pixels to be the text. */
const MIN_INK_SHARE = 0.01;
const MIN_INK_PIXELS = 20;

export interface PixelVerdict {
  defensible: boolean;
  /** The colour the text sits on, as the crop shows it. */
  background?: RGB;
  /** The colour the text is painted in, as the crop shows it. Undefined when the crop is one flat colour. */
  ink?: RGB;
  /** Share of the crop the surface covers. */
  share?: number;
  reason?: string;
}

interface Bucket {
  colour: RGB;
  count: number;
}

function key(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

function distance(a: RGB, b: RGB): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
}

/**
 * Read the two colours out of a crop: the surface that covers most of it, and
 * the ink that differs from it most. Anti-aliased glyph edges land in their own
 * buckets, which is why the surface still wins the count even where text is
 * dense, and why the ink is taken as the most distinct colour in quantity rather
 * than the most common one.
 */
export function samplePixels(image: RgbaImage): PixelVerdict {
  const buckets = new Map<number, Bucket>();
  let opaque = 0;

  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] < 200) continue;
    opaque++;
    const k = key(image.data[i], image.data[i + 1], image.data[i + 2]);
    const bucket = buckets.get(k);
    if (bucket) bucket.count++;
    else buckets.set(k, { colour: { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2] }, count: 1 });
  }

  if (opaque < MIN_OPAQUE_PIXELS) {
    return { defensible: false, reason: "the screenshot of the element was too small to read a colour from" };
  }

  let surface: Bucket | undefined;
  for (const bucket of buckets.values()) if (!surface || bucket.count > surface.count) surface = bucket;
  const share = surface!.count / opaque;

  if (share < DOMINANT_SHARE) {
    return {
      defensible: false,
      share,
      reason: "the screenshot shows more than one colour behind the text",
    };
  }

  let inkTotal = 0;
  for (const bucket of buckets.values()) if (distance(bucket.colour, surface!.colour) > SAME_COLOUR) inkTotal += bucket.count;

  const threshold = Math.max(MIN_INK_PIXELS, inkTotal * MIN_INK_SHARE);
  let ink: Bucket | undefined;
  for (const bucket of buckets.values()) {
    const d = distance(bucket.colour, surface!.colour);
    if (d <= INK_DISTANCE || bucket.count < threshold) continue;
    if (!ink || d > distance(ink.colour, surface!.colour) || (d === distance(ink.colour, surface!.colour) && bucket.count > ink.count)) {
      ink = bucket;
    }
  }

  return { defensible: true, background: surface!.colour, ink: ink?.colour, share };
}

export function formatRgb({ r, g, b }: RGB): string {
  return `rgb(${r}, ${g}, ${b})`;
}

function readTextColour(finding: Finding): RGB | null {
  const line = finding.evidence.find((entry) => entry.startsWith("text colour "));
  if (!line) return null;
  return parseRgb(line.slice("text colour ".length).split(" on background ")[0]);
}

function readFont(finding: Finding): { size: number; weight: number } | null {
  const line = finding.evidence.find((entry) => /^font [\d.]+px at weight \d+$/.test(entry));
  if (!line) return null;
  const match = /^font ([\d.]+)px at weight (\d+)$/.exec(line);
  if (!match) return null;
  return { size: Number(match[1]), weight: Number(match[2]) };
}

/**
 * Replace a CSS-measured contrast finding with what the screenshot shows, or
 * withdraw it.
 *
 * - The crop shows a surface and text that clears the threshold: the claim was
 *   wrong, and the finding goes.
 * - The crop shows a surface and text still below it: the finding survives,
 *   citing the ratio read from the picture.
 * - The crop shows several surfaces, or none: unmeasured, with the reason.
 */
export function validateContrast(
  finding: Finding,
  image: RgbaImage,
): { finding?: Finding; unmeasured?: { selector: string; text: string; reason: string } } {
  const text = finding.html.replace(/^"|"$/g, "");
  const unmeasured = (reason: string) => ({ unmeasured: { selector: finding.selector, text, reason } });

  const styles = readTextColour(finding);
  const font = readFont(finding);
  if (!font) return { finding };

  const sampled = samplePixels(image);
  if (!sampled.defensible) return unmeasured(sampled.reason!);

  const background = sampled.background!;
  const share = Math.round((sampled.share ?? 0) * 100);
  const required = requiredRatio(font.size, font.weight);

  // One flat colour in the crop. If the styles agree the text is that colour,
  // the text is invisible on it and the finding stands at 1:1. If they do not,
  // the text is not in the picture at all, and there is nothing to measure.
  if (!sampled.ink) {
    if (!styles || distance(styles, background) > SAME_COLOUR) {
      return unmeasured("the screenshot of the element shows a single colour, so the text itself is not visible in it");
    }
    return {
      finding: {
        ...finding,
        impact: "serious",
        evidence: [
          `measured contrast 1:1 from the screenshot, required ${required}:1`,
          `the screenshot is a single colour, ${formatRgb(background)}, so the text is invisible against it`,
          `font ${font.size}px at weight ${font.weight}`,
        ],
      },
    };
  }

  const ink = sampled.ink;
  const ratio = contrastRatio(ink, background);
  if (ratio >= required) {
    // The styles said one thing, the paint says another. The paint wins.
    return {};
  }

  return {
    finding: {
      ...finding,
      impact: ratio < 3 ? "serious" : "moderate",
      evidence: [
        `measured contrast ${ratio}:1 from the screenshot, required ${required}:1`,
        `text colour ${formatRgb(ink)} on background ${formatRgb(background)}, both read from the screenshot, where the background covers ${share}% of the crop`,
        `font ${font.size}px at weight ${font.weight}`,
      ],
    },
  };
}
