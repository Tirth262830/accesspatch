import { contrastRatio, requiredRatio, type RGB } from "../auditors/contrast-math.js";
import type { Finding } from "../types.js";
import type { RgbaImage } from "./png.js";

/**
 * The claim, checked against the picture the report shows.
 *
 * A contrast number computed from CSS can disagree with what was painted: a
 * photograph laid over the white card the walk found, a gradient, a blend mode,
 * a text fill set by something other than `color`. The screenshot is the thing a
 * developer will look at, so it decides.
 *
 * Text over a picture is not skipped. The ink is found in the pixels, and every
 * ink pixel is measured against the backdrop immediately around it, so a
 * photograph gives a ratio per glyph instead of one invented colour for the box.
 * The number reported is the fifth-percentile ratio: the worst a reader will
 * meet, not the average that hides it. The crop and the pixel it came from are
 * named, so anyone can check the arithmetic on the same picture.
 */

/** Below this many pixels of text the crop cannot support a measurement. */
const MIN_INK_PIXELS = 40;

/** How close a pixel must be to the text colour to count as ink. */
const INK_TOLERANCE = 10;

/** How far a colour must be from the surface before it can be the text at all. */
const INK_DISTANCE = 60;

/** A row belongs to a text line when this share of it is ink. */
const ROW_DENSITY = 0.005;

/** Radii, in pixels, searched for the backdrop beside an ink pixel. */
const BACKDROP_RADII = [3, 6, 10];

/** The ratio reported: the fifth percentile, so the worst case leads. */
const REPORTED_PERCENTILE = 0.05;

export interface PixelMeasurement {
  /** Fifth-percentile ratio between the ink and the backdrop beside it. */
  ratio: number;
  medianRatio: number;
  ink: RGB;
  /** The backdrop the reported pixel was measured against. */
  backdrop: RGB;
  /** Where in the crop that pixel is, so the number can be checked by hand. */
  x: number;
  y: number;
  inkPixels: number;
}

function key(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

function distance(a: RGB, b: RGB): number {
  return Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));
}

export function formatRgb({ r, g, b }: RGB): string {
  return `rgb(${r}, ${g}, ${b})`;
}

interface Bucket {
  colour: RGB;
  count: number;
}

function histogram(image: RgbaImage): { buckets: Bucket[]; opaque: number } {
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
  return { buckets: [...buckets.values()], opaque };
}

function pixelAt(image: RgbaImage, x: number, y: number): RGB {
  const i = (y * image.width + x) * 4;
  return { r: image.data[i], g: image.data[i + 1], b: image.data[i + 2] };
}

/**
 * Measure the text in a crop against the pixels immediately around it.
 *
 * The text line is found first, by how much of each row is painted in the text
 * colour: a photograph has stray pixels near any colour, but not rows of them.
 * Inside that band every glyph pixel is compared with the median of the pixels
 * beside it, so a picture behind the words gives a ratio per glyph instead of one
 * invented colour for the whole box. The fifth-percentile ratio is reported, with
 * the pixel it came from.
 */
export function measureContrast(image: RgbaImage, stylesInk: RGB | null): { measurement?: PixelMeasurement; reason?: string } {
  const { buckets, opaque } = histogram(image);
  if (opaque < 200) return { reason: "the screenshot of the element was too small to read a colour from" };

  const surface = buckets.reduce((best, bucket) => (bucket.count > best.count ? bucket : best), buckets[0]);
  const countNear = (colour: RGB) => {
    let count = 0;
    for (const bucket of buckets) if (distance(bucket.colour, colour) <= INK_TOLERANCE) count += bucket.count;
    return count;
  };

  // Text the same colour as the surface, filling the crop: invisible, and 1:1 is
  // the honest number for it. Checked first, because there is no glyph to find.
  if (stylesInk && distance(stylesInk, surface.colour) <= INK_TOLERANCE && surface.count / opaque >= 0.95) {
    return { measurement: { ratio: 1, medianRatio: 1, ink: stylesInk, backdrop: surface.colour, x: 0, y: 0, inkPixels: 0 } };
  }

  let ink: RGB | null = null;
  if (stylesInk && distance(stylesInk, surface.colour) > INK_DISTANCE && countNear(stylesInk) >= MIN_INK_PIXELS) {
    ink = stylesInk;
  }
  if (!ink) {
    // Text painted by something other than `color`: take the most distinct colour
    // in quantity, which is the glyph core rather than its antialiased edge.
    let best: Bucket | null = null;
    for (const bucket of buckets) {
      const d = distance(bucket.colour, surface.colour);
      if (d <= INK_DISTANCE || bucket.count < MIN_INK_PIXELS) continue;
      if (!best || d > distance(best.colour, surface.colour) || (d === distance(best.colour, surface.colour) && bucket.count > best.count)) {
        best = bucket;
      }
    }
    if (best) ink = best.colour;
  }

  if (!ink) {
    if (stylesInk && distance(stylesInk, surface.colour) <= INK_TOLERANCE) {
      return { measurement: { ratio: 1, medianRatio: 1, ink: stylesInk, backdrop: surface.colour, x: 0, y: 0, inkPixels: 0 } };
    }
    return { reason: "the screenshot of the element shows a single colour, so the text itself is not visible in it" };
  }

  const inkColour: RGB = ink;
  const matchesInk = (x: number, y: number) => distance(pixelAt(image, x, y), inkColour) <= INK_TOLERANCE;

  // The text line: the run of rows with the most ink in it. Everything outside it
  // is background, including the parts of a photograph that happen to share the
  // text colour.
  const rowCounts: number[] = new Array(image.height).fill(0);
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) if (matchesInk(x, y)) rowCounts[y]++;
  }
  const rowFloor = Math.max(2, Math.floor(image.width * ROW_DENSITY));
  let bestTop = -1;
  let bestBottom = -1;
  let bestTotal = 0;
  for (let y = 0; y < image.height; y++) {
    if (rowCounts[y] < rowFloor) continue;
    let bottom = y;
    let total = rowCounts[y];
    while (bottom + 1 < image.height && rowCounts[bottom + 1] >= rowFloor) {
      bottom++;
      total += rowCounts[bottom];
    }
    if (total > bestTotal) {
      bestTotal = total;
      bestTop = y;
      bestBottom = bottom;
    }
    y = bottom;
  }

  if (bestTop < 0) return { reason: "no line of text could be found in the screenshot of the element" };

  const inBand = (x: number, y: number) => y >= bestTop && y <= bestBottom;
  const isInk = (x: number, y: number) => inBand(x, y) && matchesInk(x, y);

  const ratios: { ratio: number; x: number; y: number; backdrop: RGB }[] = [];
  let inkPixels = 0;

  for (let y = bestTop; y <= bestBottom; y++) {
    for (let x = 0; x < image.width; x++) {
      if (!matchesInk(x, y)) continue;
      inkPixels++;

      let backdrop: RGB | null = null;
      const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
      for (const radius of BACKDROP_RADII) {
        const near: RGB[] = [];
        const any: RGB[] = [];
        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy;
          if (ny < bestTop || ny > bestBottom) continue;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= image.width) continue;
            // Antialiased edges are a blend of the ink and the surface; counting
            // them as surface drags the backdrop towards the text colour.
            const px = pixelAt(image, nx, ny);
            if (distance(px, inkColour) <= 60) continue;
            any.push(px);
            if (distance(px, surface.colour) <= 24) near.push(px);
          }
        }
        // The surface itself when it is beside the glyph, otherwise whatever the
        // picture has there, so text over a photograph is measured against the
        // photograph rather than against a colour nobody painted.
        const chosen = near.length >= 4 ? near : any;
        if (chosen.length >= 4) {
          backdrop = { r: median(chosen.map((p) => p.r)), g: median(chosen.map((p) => p.g)), b: median(chosen.map((p) => p.b)) };
          break;
        }
      }

      if (!backdrop) continue;
      ratios.push({ ratio: contrastRatio(inkColour, backdrop), x, y, backdrop });
    }
  }

  if (ratios.length < MIN_INK_PIXELS) {
    return { reason: "the screenshot shows the text but no surface beside it to measure against" };
  }

  ratios.sort((a, b) => a.ratio - b.ratio);
  const reported = ratios[Math.floor((ratios.length - 1) * REPORTED_PERCENTILE)];
  const median = ratios[Math.floor((ratios.length - 1) / 2)];

  return {
    measurement: {
      ratio: reported.ratio,
      medianRatio: median.ratio,
      ink: inkColour,
      backdrop: reported.backdrop,
      x: reported.x,
      y: reported.y,
      inkPixels,
    },
  };
}

function readTextColour(finding: Finding): RGB | null {
  const line = finding.evidence.find((entry) => entry.startsWith("text colour "));
  if (!line) return null;
  const match = /rgb\(\s*(\d+),\s*(\d+),\s*(\d+)\s*\)/.exec(line);
  if (!match) return null;
  return { r: Number(match[1]), g: Number(match[2]), b: Number(match[3]) };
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
 * - The measured ratio clears the threshold: the claim was wrong, and the finding
 *   goes.
 * - It is still below: the finding survives, citing the fifth-percentile ratio,
 *   the pixel it came from and the crop that holds it.
 * - The crop cannot support a measurement: unmeasured, with the reason.
 */
export function validateContrast(
  finding: Finding,
  image: RgbaImage,
): { finding?: Finding; unmeasured?: { selector: string; text: string; reason: string } } {
  const text = finding.html.replace(/^"|"$/g, "");
  const unmeasured = (reason: string) => ({ unmeasured: { selector: finding.selector, text, reason } });

  const font = readFont(finding);
  if (!font) return { finding };

  const measured = measureContrast(image, readTextColour(finding));
  if (!measured.measurement) return unmeasured(measured.reason!);

  const { ratio, medianRatio, ink, backdrop, x, y, inkPixels } = measured.measurement;
  const required = requiredRatio(font.size, font.weight);

  if (ratio >= required) {
    // The styles said one thing, the paint says another. The paint wins.
    return {};
  }

  return {
    finding: {
      ...finding,
      impact: ratio < 3 ? "serious" : "moderate",
      evidence: [
        `measured contrast ${ratio}:1 from the screenshot (5th percentile of ${inkPixels} text pixels; median ${medianRatio}:1), required ${required}:1`,
        `text colour ${formatRgb(ink)} on backdrop ${formatRgb(backdrop)} sampled beside the text at (${x}, ${y}) of the crop`,
        `font ${font.size}px at weight ${font.weight}`,
      ],
    },
  };
}
