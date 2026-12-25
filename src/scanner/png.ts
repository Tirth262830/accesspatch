import { inflateSync } from "node:zlib";

/**
 * A minimal PNG reader, for the crops this tool writes itself.
 *
 * The point is to be able to look at the picture the report shows and check the
 * claim next to it. Playwright writes 8-bit non-interlaced PNGs, so that is what
 * this reads: colour types 6 (RGBA), 2 (RGB), 4 (grey+alpha) and 0 (grey). No
 * dependency, and nothing here writes anything.
 */

export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA, four bytes per pixel, row-major. */
  data: Uint8Array;
}

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function decodePng(buffer: Buffer): RgbaImage {
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (buffer[i] !== SIGNATURE[i]) throw new Error("Not a PNG file.");
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = 0;
  let interlace = 0;
  const idat: Buffer[] = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("ascii", offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colourType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(Buffer.from(data));
    } else if (type === "IEND") {
      break;
    }
  }

  if (bitDepth !== 8) throw new Error(`Unsupported PNG bit depth ${bitDepth}.`);
  if (interlace !== 0) throw new Error("Interlaced PNGs are not supported.");
  const channels = colourType === 6 ? 4 : colourType === 2 ? 3 : colourType === 4 ? 2 : colourType === 0 ? 1 : 0;
  if (!channels) throw new Error(`Unsupported PNG colour type ${colourType}.`);
  if (!width || !height) throw new Error("PNG has no size.");

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = new Uint8Array(width * height * 4);
  const previous = new Uint8Array(stride);
  let position = 0;

  for (let y = 0; y < height; y++) {
    const filter = raw[position++];
    const line = Uint8Array.prototype.slice.call(raw, position, position + stride) as Uint8Array;
    position += stride;

    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? line[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      switch (filter) {
        case 1:
          line[x] = (line[x] + left) & 0xff;
          break;
        case 2:
          line[x] = (line[x] + up) & 0xff;
          break;
        case 3:
          line[x] = (line[x] + ((left + up) >> 1)) & 0xff;
          break;
        case 4:
          line[x] = (line[x] + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          break;
      }
    }

    for (let x = 0; x < width; x++) {
      const source = x * channels;
      const target = (y * width + x) * 4;
      if (channels === 4) {
        out[target] = line[source];
        out[target + 1] = line[source + 1];
        out[target + 2] = line[source + 2];
        out[target + 3] = line[source + 3];
      } else if (channels === 3) {
        out[target] = line[source];
        out[target + 1] = line[source + 1];
        out[target + 2] = line[source + 2];
        out[target + 3] = 255;
      } else if (channels === 2) {
        out[target] = line[source];
        out[target + 1] = line[source];
        out[target + 2] = line[source];
        out[target + 3] = line[source + 1];
      } else {
        out[target] = line[source];
        out[target + 1] = line[source];
        out[target + 2] = line[source];
        out[target + 3] = 255;
      }
    }

    previous.set(line);
  }

  return { width, height, data: out };
}
