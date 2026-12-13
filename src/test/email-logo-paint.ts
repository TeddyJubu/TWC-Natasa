// Dev and test only: paints the club's email logo (email-logo.ts, the white lockup on ink) in each constellation's
// colour (TWCN-27): the three stars take the colour, the wordmark stays white, every edge keeps its smoothing. The
// output is an 8-bit palette PNG, a few KB, so a mail carries it inline as cheaply as the club's own logo.
// `npx tsx scripts/email-logos.ts` writes src/server/email-logo-constellations.ts from it; email-logo.test.ts checks that
// file holds what this paints, pixel for pixel, so a changed logo or colour can't drift from the mail.
import { deflateSync, inflateSync } from "node:zlib";
import { CONSTELLATION_SENDERS, type Constellation } from "@/features/mail/senders";
import { EMAIL_LOGO_PNG_BASE64 } from "@/server/email-logo";

export type Rgb = [number, number, number];
export type Image = { width: number; height: number; rgb: Uint8Array };

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunks(png: Buffer): { type: string; data: Buffer }[] {
  if (!png.subarray(0, 8).equals(SIGNATURE)) throw new Error("not a PNG");
  const out: { type: string; data: Buffer }[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    out.push({ type: png.toString("latin1", at + 4, at + 8), data: png.subarray(at + 8, at + 8 + length) });
    at += 12 + length;
  }
  return out;
}

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** An 8-bit PNG, truecolour (RGB, or RGBA over ink) or palette, unfiltered into RGB. Enough for the logos here. */
export function decodePng(png: Buffer): Image {
  const all = chunks(png);
  const head = all.find((c) => c.type === "IHDR")!.data;
  const width = head.readUInt32BE(0), height = head.readUInt32BE(4), depth = head[8], colour = head[9], interlace = head[12];
  if (depth !== 8 || interlace !== 0 || ![2, 3, 6].includes(colour!)) throw new Error("unsupported PNG");
  const channels = colour === 2 ? 3 : colour === 6 ? 4 : 1;
  const palette = all.find((c) => c.type === "PLTE")?.data;
  const raw = inflateSync(Buffer.concat(all.filter((c) => c.type === "IDAT").map((c) => c.data)));
  const stride = width * channels;
  const rows = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const v = raw[y * (stride + 1) + 1 + x]!;
      const a = x >= channels ? rows[y * stride + x - channels]! : 0;
      const b = y > 0 ? rows[(y - 1) * stride + x]! : 0;
      const c = x >= channels && y > 0 ? rows[(y - 1) * stride + x - channels]! : 0;
      const p = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      rows[y * stride + x] = (v + p) & 0xff;
    }
  }
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    if (channels === 1) rgb.set(palette!.subarray(rows[i]! * 3, rows[i]! * 3 + 3), i * 3);
    else rgb.set(rows.subarray(i * channels, i * channels + 3), i * 3);
  }
  return { width, height, rgb };
}

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

/** An 8-bit palette PNG of `indices` into `palette`, unfiltered rows (best for flat art), deflated at level 9. */
export function encodePalettePng(width: number, height: number, palette: Rgb[], indices: Uint8Array): Buffer {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 3, 0, 0, 0], 8);
  const raw = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) raw.set(indices.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  return Buffer.concat([
    SIGNATURE, chunk("IHDR", head), chunk("PLTE", Buffer.from(palette.flat())), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0)),
  ]);
}

export const hexRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;

/** The header's ink (email-layout's C.ink, baked into the logo) and the lockup's white. */
export const INK: Rgb = [0x15, 0x14, 0x14];
const WHITE: Rgb = [255, 255, 255];
/** Smoothing steps per colour: two colours over ink stay inside one 256-entry palette, and 64 steps are past what an
 *  eye tells apart on a 2x logo. */
const STEPS = 64;

/** How far a pixel of the white-on-ink lockup is from ink towards white, 0..1. */
const coverage = (rgb: Uint8Array, i: number) =>
  Math.min(1, Math.max(0, ((rgb[i]! - INK[0]) + (rgb[i + 1]! - INK[1]) + (rgb[i + 2]! - INK[2])) / (3 * 255 - INK[0] - INK[1] - INK[2])));
/** A pixel's coverage in smoothing steps: 0 is the ink ground (the lockup's ground has a level or two of noise). */
const stepOf = (rgb: Uint8Array, i: number) => Math.round(coverage(rgb, i) * STEPS);

/**
 * Which pixels are the stars: the lockup's marks (8-connected runs of coverage) are its three stars and the wordmark's
 * words, and the stars are the marks over half as tall as the tallest, twice a capital's height. Exactly three, or the
 * art changed.
 */
export function starPixels(image: Image): Uint8Array {
  const { width, height } = image;
  const label = new Int32Array(width * height).fill(-1);
  const marks: { pixels: number[]; top: number; bottom: number }[] = [];
  for (let start = 0; start < width * height; start++) {
    if (label[start] !== -1 || stepOf(image.rgb, start * 3) === 0) continue;
    const mark = { pixels: [] as number[], top: height, bottom: 0 };
    const queue = [start];
    label[start] = marks.length;
    while (queue.length) {
      const i = queue.pop()!;
      mark.pixels.push(i);
      const x = i % width, y = (i - x) / width;
      mark.top = Math.min(mark.top, y);
      mark.bottom = Math.max(mark.bottom, y);
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, n = ny * width + nx;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || label[n] !== -1 || stepOf(image.rgb, n * 3) === 0) continue;
          label[n] = marks.length;
          queue.push(n);
        }
      }
    }
    marks.push(mark);
  }
  const tall = (m: (typeof marks)[number]) => m.bottom - m.top + 1;
  const tallest = Math.max(0, ...marks.map(tall));
  const stars = marks.filter((m) => tall(m) > tallest / 2);
  if (stars.length !== 3) throw new Error("the lockup's three stars aren't where they were");
  const out = new Uint8Array(width * height);
  for (const m of stars) for (const i of m.pixels) out[i] = 1;
  return out;
}

/** The lockup with its stars in `colour`: each pixel's coverage kept, its colour moved from white to `colour`. */
export function paintStars(image: Image, colour: Rgb): Buffer {
  const stars = starPixels(image);
  const blend = (to: Rgb, step: number): Rgb => INK.map((v, c) => Math.round(v + ((to[c]! - v) * step) / STEPS)) as Rgb;
  const palette: Rgb[] = [];
  for (let s = 0; s <= STEPS; s++) palette.push(blend(WHITE, s));
  for (let s = 1; s <= STEPS; s++) palette.push(blend(colour, s));
  const indices = new Uint8Array(image.width * image.height);
  for (let i = 0; i < image.width * image.height; i++) {
    const step = stepOf(image.rgb, i * 3);
    indices[i] = step === 0 ? 0 : stars[i] ? STEPS + step : step;
  }
  return encodePalettePng(image.width, image.height, palette, indices);
}

/** Each constellation's logo, as base64: the club's logo painted in the colour senders.ts gives it. */
export function constellationLogos(): Record<Constellation, string> {
  const club = decodePng(Buffer.from(EMAIL_LOGO_PNG_BASE64, "base64"));
  return Object.fromEntries(CONSTELLATION_SENDERS.map(([, c]) => [c.con, paintStars(club, hexRgb(c.colour)).toString("base64")])) as Record<Constellation, string>;
}

/** The source of src/server/email-logo-constellations.ts, as scripts/email-logos.ts writes it. */
export function constellationLogoModule(): string {
  const logos = constellationLogos();
  return `// Written by scripts/email-logos.ts from email-logo.ts and src/features/mail/senders.ts (TWCN-27); don't edit by hand.
// The club's email logo with its three stars in each constellation's colour, the wordmark still white on the ink: the
// header of a mail sent as that constellation's address. 336 x 176 palette PNGs, base64, sent inline like the club's.
import type { Constellation } from "@/features/mail/senders";

export const CONSTELLATION_LOGO_PNG_BASE64: Record<Constellation, string> = {
${Object.entries(logos).map(([con, b64]) => `  ${/^[a-z]+$/.test(con) ? con : JSON.stringify(con)}: "${b64}",`).join("\n")}
};
`;
}
