// Server-only: the designed layout of an admin's automation email (kind `automation.email`; the owner's design of
// 2026-12-24, docs/agents/notifications.md, "The automation emails' layout"). Black banner with the white logo, a band in
// the reader's own constellation colour with its number and name, the headline (the subject), a picture, the words, black
// buttons and the constellation's seal. A reader with no single constellation gets the black banner, no band, no seal and
// white behind the picture. The words come from the same reading as every email (email-text.ts) and are never rewritten;
// the closing "The Women’s Collective" line of the words is dropped, since the layout ends with it. Email-safe: tables and
// inline styles. The pictures are remote (`public/email/` at APP_URL), a decision of the design, unlike every other mail.
import { appUrl } from "./config";
import { ARTS, HOODS, HOOD_NEIGHBORHOOD, headlineOf, type ArtKey } from "./email-hoods";
import { BUTTON_MAX, FACT, URL_RE, buttonOf, labelled, readText, trimUrl, type Block } from "@/features/notifications/email-text";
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

function bodyRows(blocks: Block[], look: Look): string {
  const primary = buttonOf(blocks, look.button);
  const rows: string[] = [];
  for (const b of blocks) {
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
${bodyRows(withoutSignOff(blocks), look)}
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
