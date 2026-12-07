// The profile's share link and its QR code as files for print (Nataša's Lexicon spec, §3 "Share (link and QR code)" and
// §5.8 "each profile has one for business cards and name tags"). The link is the site's own origin (APP_URL, siteUrl())
// and /members/<slug>, never a host written here; the QR code is drawn by the design system's encoder, in the page.
import { encodeQr, qrPath, type QrCode } from "@/index";
import { siteUrl } from "@/app/site-url";

/** Her profile's address: the site's origin (APP_URL; in a page without one, the page's own) and /members/<slug>. */
export function profileUrl(slug: string, origin = siteUrl() ?? (typeof location !== "undefined" ? location.origin : "")): string {
  return `${origin.replace(/\/+$/, "")}/members/${encodeURIComponent(slug)}`;
}

/** "Star #12", her catalogue number as the card's tab says it; nothing without one. */
export const starLabel = (n: number | undefined) => (n === undefined ? "" : `Star #${n}`);

const xml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The card's faces for the caption: her name in the italic Instrument Serif, the star number in IBM Plex Mono. */
export const NAME_FONT = "'Instrument Serif', Georgia, serif";
export const STAR_FONT = "'IBM Plex Mono', ui-monospace, monospace";
/** Ink on white: 18.6:1, past AA (and AAA) for text of any size; the code itself is black on white. */
const INK = "#151414";
const MODULE = 10;

/** The print layout, in SVG user units: the code with its 4-module quiet zone, then her name, then the star line. */
export function layout(code: QrCode, name: string, star: string) {
  const width = (code.size + 8) * MODULE;
  const nameSize = Math.min(44, Math.floor((width * 1.7) / Math.max(name.length, 1)));
  const nameY = width + nameSize * 0.9;
  const starY = nameY + (star ? 34 : 0);
  return { width, height: Math.ceil(starY + 26), nameSize, nameY, starY };
}

/**
 * A standalone SVG of the code and her caption, for a business card or a name tag. `fontFaces` are @font-face rules
 * carried inside it (the page's own Instrument Serif and Plex files, as data), so it prints in the card's type anywhere.
 */
export function qrSvg(url: string, name: string, catalogueNumber: number | undefined, fontFaces = ""): string {
  const code = encodeQr(url);
  const star = starLabel(catalogueNumber);
  const { width, height, nameSize, nameY, starY } = layout(code, name, star);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
    `<title>${xml(`${name}, The Women’s Collective: ${url}`)}</title>`,
    fontFaces && `<style>${fontFaces}</style>`,
    `<rect width="${width}" height="${height}" fill="#ffffff"/>`,
    `<path transform="scale(${MODULE})" shape-rendering="crispEdges" fill="#000000" d="${qrPath(code)}"/>`,
    `<text x="${width / 2}" y="${nameY}" text-anchor="middle" fill="${INK}" font-family="${NAME_FONT}" font-style="italic" font-size="${nameSize}">${xml(name)}</text>`,
    star && `<text x="${width / 2}" y="${starY}" text-anchor="middle" fill="${INK}" font-family="${STAR_FONT}" font-weight="500" font-size="16" letter-spacing="1.5">${xml(star.toUpperCase())}</text>`,
    "</svg>",
  ].filter(Boolean).join("");
}

/**
 * The page's @font-face rules for the caption's two faces, each file read from the page's own origin and carried as data;
 * "" when any of it can't be read (the SVG then names the faces and prints in a fallback where they aren't installed).
 */
export async function captionFontFaces(doc: Document = document): Promise<string> {
  try {
    const rules: CSSFontFaceRule[] = [];
    for (const sheet of Array.from(doc.styleSheets)) {
      for (const rule of Array.from(sheet.cssRules)) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "").trim();
        const style = rule.style.getPropertyValue("font-style").trim() || "normal";
        const weight = rule.style.getPropertyValue("font-weight").trim() || "400";
        if ((family === "Instrument Serif" && style === "italic") || (family === "IBM Plex Mono" && weight === "500")) rules.push(rule);
      }
    }
    const faces = await Promise.all(rules.map(async (rule) => {
      const src = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      if (!src) throw new Error("no src");
      const file = new URL(src, rule.parentStyleSheet?.href ?? doc.baseURI);
      if (file.origin !== new URL(doc.baseURI).origin) throw new Error("not ours");
      const bytes = new Uint8Array(await (await fetch(file)).arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return rule.cssText.replace(/url\([^)]*\)/, `url(data:font/woff2;base64,${btoa(binary)})`);
    }));
    return faces.join("");
  } catch {
    return "";
  }
}

/** The same picture as a PNG, about 1200px wide (4 inches at 300 dpi), drawn with the page's loaded faces; null where the
 *  browser can't draw one. */
export async function qrPng(url: string, name: string, catalogueNumber: number | undefined): Promise<Blob | null> {
  const code = encodeQr(url);
  const star = starLabel(catalogueNumber);
  const box = layout(code, name, star);
  const scale = Math.max(2, Math.round(1200 / box.width * 10) / 10);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(box.width * scale);
  canvas.height = Math.round(box.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  await Promise.all([
    document.fonts?.load(`italic 400 ${box.nameSize}px ${NAME_FONT}`, name),
    star ? document.fonts?.load(`500 16px ${STAR_FONT}`, star) : undefined,
  ]).catch(() => undefined);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, box.width, box.height);
  ctx.fillStyle = "#000000";
  code.modules.forEach((row, y) => row.forEach((dark, x) => { if (dark) ctx.fillRect((x + 4) * MODULE, (y + 4) * MODULE, MODULE, MODULE); }));
  ctx.fillStyle = INK;
  ctx.textAlign = "center";
  ctx.font = `italic 400 ${box.nameSize}px ${NAME_FONT}`;
  ctx.fillText(name, box.width / 2, box.nameY);
  if (star) {
    ctx.font = `500 16px ${STAR_FONT}`;
    if ("letterSpacing" in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = "1.5px";
    ctx.fillText(star.toUpperCase(), box.width / 2, box.starY);
  }
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/png"));
}

/** Saves `blob` as `filename` through a link the page clicks, then lets the object URL go. */
export function download(blob: Blob, filename: string): void {
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
