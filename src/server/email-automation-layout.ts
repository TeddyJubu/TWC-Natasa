// Server-only: the designed layout of an admin's automation email (kind `automation.email`; the owner's design of
// 2026-12-24, docs/agents/notifications.md, "The automation emails' layout"). Black banner with the white logo, a band in
// the reader's own constellation colour with its number and name, the headline (the subject), a picture, the words, black
// buttons and the constellation's seal. A reader with no single constellation gets the black banner, no band, no seal and
// white behind the picture. The words come from the same reading as every email (email-text.ts) and are never rewritten;
// the closing "The Women’s Collective" line of the words is dropped, since the layout ends with it. Email-safe: tables and
// inline styles. The pictures are remote (`public/email/` at APP_URL), a decision of the design, unlike every other mail.
import { appUrl } from "./config";
import { ARTS, HOODS, HOOD_NEIGHBORHOOD, headlineOf, type ArtKey } from "./email-hoods";
import { BUTTON_MAX, FACT, URL_RE, buttonOf, labelled, readText, trimUrl, type Block, type Line } from "@/features/notifications/email-text";
import type { Look } from "./email-layout";

const INK = "#151414";
const SERIF = "'Instrument Serif', Georgia, 'Times New Roman', serif";
const SANS = "Archivo, Helvetica, Arial, sans-serif";
const WRAP = "overflow-wrap:anywhere;word-break:break-word;";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** The club's own sign-off, which the words may end with and the layout draws itself. */
const SIGN_OFF = "The Women’s Collective";

const link = (href: string, label: string, style = "") => `<a href="${esc(href)}" style="color:${INK};text-decoration:underline;${style}">${label}</a>`;
function inline(line: string): string {
  let out = "";
  let at = 0;
  for (const m of line.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    out += esc(line.slice(at, m.index)) + link(url, esc(url), WRAP);
    at = m.index + url.length;
  }
  return out + esc(line.slice(at));
}

const row = (cls: string, align: string, pad: string, inner: string, extra = "") =>
  `<tr><td class="${cls}" align="${align}" style="padding:${pad};${extra}">${inner}</td></tr>`;
const P = `${WRAP}margin:0;font-family:${SANS};font-size:17px;line-height:1.6;color:${INK}`;
const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${INK}" style="background:${INK};border:1.5px solid ${INK};border-radius:999px;mso-padding-alt:12px 22px"><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;font-family:${SANS};font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${esc(label)}</a></td></tr></table>`;

const isSignOff = (line: string) => line.trim().replace(/[’']/g, "’").replace(/[.!]$/, "") === SIGN_OFF;
/** The words' blocks, without a closing sign-off line (either apostrophe), alone or ending a paragraph; a paragraph left empty goes. */
function withoutSignOff(blocks: Block[]): Block[] {
  const last = blocks.at(-1);
  if (last?.kind !== "para") return blocks;
  const end = last.lines.at(-1);
  if (end?.kind !== "text" || !isSignOff(end.text)) return blocks;
  const rest = last.lines.slice(0, -1);
  return rest.length ? [...blocks.slice(0, -1), { kind: "para", lines: rest }] : blocks.slice(0, -1);
}

/** The three small pictures beside a numbered list's first three steps (the design's `symbol-*.png`), in order. */
export const STEP_SYMBOLS = ["symbol-star.png", "symbol-constellation.png", "symbol-star-map.png"] as const;
const STEP = /^(\d{1,2})\.\s+(\S.*)$/;
/** A paragraph that is a numbered list ("1. …", "2. …": two to nine lines, counting up from 1): its lines without their numbers, else null. */
function stepsOf(lines: Line[]): string[] | null {
  if (lines.length < 2 || lines.length > 9) return null;
  const steps: string[] = [];
  for (const l of lines) {
    const m = l.kind === "text" ? STEP.exec(l.text.trim()) : null;
    if (!m || Number(m[1]) !== steps.length + 1) return null;
    steps.push(m[2]!);
  }
  return steps;
}
/** A step's opening phrase, up to its first full stop or comma, is drawn bold (as the design's welcome does); a step without a short one is not. */
const LEAD = /^([^.,:;]{3,70}?[.,])(\s+[\s\S]*)?$/;
function stepRows(steps: string[], img: (file: string) => string): string {
  const rule = `1px solid ${INK}`;
  const rows = steps.map((text, i) => {
    const m = LEAD.exec(text);
    const words = m ? `<b>${inline(m[1]!)}</b>${inline(m[2] ?? "")}` : inline(text);
    const last = i === steps.length - 1;
    const edge = `border-top:${rule};${last ? `border-bottom:${rule};` : ""}padding:18px 0;`;
    const symbol = STEP_SYMBOLS[i];
    return `<tr><td width="44" valign="top" style="${edge}font-family:${SERIF};font-size:30px;line-height:27px;color:${INK}">${i + 1}</td><td valign="top" style="${edge}padding-right:12px"><p style="${WRAP}margin:0;font-family:${SANS};font-size:17px;line-height:1.5;color:${INK}">${words}</p></td><td width="52" valign="top" style="${edge}">${symbol ? `<img src="${esc(img(symbol))}" width="52" height="52" alt="" border="0" style="display:block;border:0">` : ""}</td></tr>`;
  });
  return row("px", "left", "24px 40px 0", `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows.join("")}</table>`);
}
/** The last words of a letter that has said its piece: one short sentence on a line of its own is drawn large and italic ("We’re so glad you’re here."). */
const CLOSING_MAX = 48;
function closingLine(blocks: Block[]): string | null {
  const last = blocks.at(-1);
  if (blocks.length < 4 || last?.kind !== "para" || last.lines.length !== 1) return null;
  const only = last.lines[0]!;
  if (only.kind !== "text") return null;
  const text = only.text.trim();
  return text.length <= CLOSING_MAX && /[A-Za-z].*[.!]$/.test(text) && !/https?:\/\//.test(text) && !FACT.test(text) ? text : null;
}

function bodyRows(blocks: Block[], look: Look, img: (file: string) => string): string {
  const primary = buttonOf(blocks, look.button);
  const closing = closingLine(blocks);
  const rows: string[] = [];
  for (const b of blocks) {
    if (closing && b === blocks.at(-1)) {
      rows.push(row("px", "left", "40px 40px 0", `<p style="${WRAP}margin:0;font-family:${SERIF};font-style:italic;font-size:34px;line-height:1.1;color:${INK}">${esc(closing)}</p>`));
      continue;
    }
    if (b.kind === "section") {
      rows.push(row("px", "left", "28px 40px 0", `<h2 style="${WRAP}margin:0;font-family:${SERIF};font-weight:400;font-size:26px;line-height:1.2;color:${INK}">${esc(b.title)}</h2>`));
      continue;
    }
    if (b.kind === "list") {
      const items = b.items.map((item) => {
        const m = labelled(item, appUrl());
        return `<li style="margin:0 0 8px">${m ? link(m.url, esc(m.label), WRAP) : inline(item)}</li>`;
      }).join("");
      rows.push(row("px", "left", "16px 40px 0", `<ul style="${P};padding:0 0 0 20px">${items}</ul>`));
      continue;
    }
    const steps = stepsOf(b.lines);
    if (steps) {
      rows.push(stepRows(steps, img));
      continue;
    }
    let text: string[] = [];
    const flush = () => {
      if (text.length) rows.push(row("px", "left", "16px 40px 0", `<p style="${P}">${text.join("<br>")}</p>`));
      text = [];
    };
    for (const l of b.lines) {
      if (l.kind === "text") {
        const fact = FACT.exec(l.text.trim());
        text.push(fact ? `<strong style="font-weight:600">${esc(fact[1]!)}:</strong> ${inline(fact[2]!)}` : inline(l.text));
        continue;
      }
      flush();
      const label = l.label ?? look.button;
      if (label && (l === primary || label.length <= BUTTON_MAX)) rows.push(row("px", "left", "28px 40px 0", button(l.url, label)));
      else rows.push(row("px", "left", "16px 40px 0", `<p style="${P}">${l.label !== null ? link(l.url, esc(l.label), WRAP) : inline(l.raw.trim())}</p>`));
    }
    flush();
  }
  return rows.join("\n");
}

/** The mail's HTML part in the designed layout; `look.hood` is the reader's own constellation, if she has one. */
export function automationHtml(mail: { to: string; subject: string; text: string; look?: Look; contact?: string }, look: Look): string {
  const base = appUrl();
  const img = (file: string) => `${base}/email/${file}`;
  const hood = look.hood ? HOODS[look.hood] : undefined;
  const { blocks, footer } = readText(mail.text, base);
  const designed = headlineOf(mail.subject, esc);
  const artKey: ArtKey | undefined = look.art ?? designed?.art;
  const art = artKey ? ARTS[artKey] : undefined;
  const headline = designed ? designed.html("") : esc(mail.subject);
  const under = designed?.under;
  const picGround = hood ? hood.colour : "#ffffff";
  const contact = mail.contact || process.env.EMAIL_FROM || "info@thewomenscollective.club";
  const band = hood
    ? `<tr><td class="px" bgcolor="${hood.colour}" style="background:${hood.colour};padding:16px 40px;border-bottom:1px solid ${INK}"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="st" style="font-family:${SANS};font-size:15px;line-height:20px;color:${INK};white-space:nowrap">${esc(hood.number)}&nbsp; <b>${esc(hood.name.toUpperCase())}</b></td><td class="st" align="right"><img src="${esc(img(hood.nameImage))}" width="${hood.nameWidth}" class="nm" alt="${esc(hood.place)}" border="0" style="display:block;max-width:100%;height:auto;border:0;font-family:${SANS};font-weight:bold;color:${INK}"></td></tr></table></td></tr>`
    : "";
  const picture = art
    ? `<tr><td bgcolor="${picGround}" style="background:${picGround};font-size:0;line-height:0"><img src="${esc(img(art.file))}" width="${art.width}" height="${art.height}" alt="${esc(art.alt)}" border="0" style="display:block;border:0;width:100%;height:auto"></td></tr>`
    : "";
  const seal = hood
    ? row("px", "center", "22px 40px 0", `<img src="${esc(img(hood.seal))}" width="124" height="124" alt="Seal of ${esc(hood.name)}, ${esc(HOOD_NEIGHBORHOOD[look.hood!])}" border="0" style="display:block;border:0;margin:0 auto">`)
    : "";
  const foot = [
    ...footer.map((f) => `<p style="margin:0;font-family:${SANS};font-size:13px;line-height:1.55;color:#525a66">${link(f.url, esc(f.label), "color:#525a66;display:inline-block;padding:12px 0;")}</p>`),
    `<p style="${WRAP}margin:0 0 8px;font-family:${SANS};font-size:13px;line-height:1.55;color:#525a66">This email was sent to ${esc(mail.to)}. Questions? Write to ${link(`mailto:${contact}`, esc(contact), "color:#525a66;")}.</p>`,
  ].join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${esc(mail.subject)}</title>
<style>
:root { color-scheme: light; supported-color-schemes: light; }
body { margin: 0; padding: 0; -webkit-text-size-adjust: 100%; }
@media (max-width: 480px) {
  .px { padding-left: 24px !important; padding-right: 24px !important; }
  .h1 { font-size: 54px !important; }
  .st { display: block !important; width: 100% !important; text-align: left !important; }
  .nm { margin-top: 8px; }
}
</style>
</head>
<body style="margin:0;padding:0;background:#ececec">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ececec" style="background:#ececec"><tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:600px;background:#ffffff">
<tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:20px 40px"><img src="${esc(img("logo-white.png"))}" width="174" height="90" alt="The Women’s Collective" border="0" style="display:block;border:0;font-family:${SANS};font-weight:bold;color:#ffffff"></td></tr>
${band}
<tr><td class="px" align="left" style="padding:40px 40px 30px"><h1 class="h1" style="${WRAP}margin:0;font-family:${SERIF};font-weight:400;font-size:${headline.length > 40 ? 66 : 76}px;line-height:.98;letter-spacing:-.02em;color:${INK}">${headline}</h1>${under ? `<p style="margin:10px 0 0;font-family:${SERIF};font-style:italic;font-size:27px;line-height:1.25;color:${INK}">${esc(under)}</p>` : ""}</td></tr>
${picture}
${bodyRows(withoutSignOff(blocks), look, img)}
${row("px", "center", "44px 40px 0", `<img src="${esc(img("star-divider.png"))}" width="220" height="30" alt="" border="0" style="display:block;border:0;margin:0 auto">`)}
${seal}
${row("px", "center", "22px 40px 40px", `<p style="margin:0;font-family:${SERIF};font-size:26px;line-height:1.1;letter-spacing:-.01em;color:${INK}">The Women’s <i>Collective</i></p>`)}
</table>
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px"><tr><td class="px" style="padding:22px 40px 8px">${foot}</td></tr></table>
</td></tr></table>
</body>
</html>
`;
}
