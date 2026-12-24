// Server-only: the one HTML layout every email the site sends wears (TWCN-19; docs/agents/notifications.md). It wraps
// the mail's own subject and text, which it never rewrites: each line of the text is in the HTML, a "Label: link" line
// as that label linked (the first one a pill button), the one-click unsubscribe lines in the footer. The plain-text part
// still goes as it is. Email-safe: tables and inline styles, system fonts after the canvas's, at most 600px, a dark
// mode for the clients that honour one, no remote image (the logo is an inline attachment, email-logo.ts), no script,
// no tracking. A member's portrait never goes in a mail: a notice about a person gets her initials, drawn in HTML.
import { conFullName } from "@/features/directory/constellations";
import { CONSTELLATION_COLOURS, type Constellation } from "@/features/mail/senders";
import { DEFAULTS, KINDS, groupOf, isRequired, type Kind } from "@/features/notifications/catalogue";
import { BUTTON_MAX, FACT, URL_RE, buttonOf, labelled, readText, trimUrl, type Block } from "@/features/notifications/email-text";
import { appUrl } from "./config";
import { automationHtml } from "./email-automation-layout";
import { emailLogo } from "./email-logo";
import { isArtKey, type ArtKey } from "@/features/automations/art";
import type { ConId } from "@/features/directory/constellations";

/**
 * What the layout knows of a mail besides its words, kept with it in the outbox (migration 0072): its kind (the badge
 * naming its group, and the footer's reason for a mail that always goes), the person it is about (her initials), the
 * label of its button when its main link is a bare address (the account mails), the constellation a notice is about
 * (its colour as the banner, the group's whole name in place of the logo, a black ground behind the sheet; which kinds
 * carry one is `email-constellation.ts`), and a reply from admin Mail (a letter: no heading, badge or button).
 */
export type Look = {
  kind?: Kind; person?: string; button?: string; constellation?: Constellation; reply?: true;
  /** An admin's automation email (kind `automation.email`): the designed layout, in the reader's own constellation (`hood`, none for a reader with no single one) and its picture (`art`, else the one its subject has). */
  automation?: true; hood?: ConId; art?: ArtKey;
};

const isKind = (k: unknown): k is Kind => typeof k === "string" && Object.hasOwn(KINDS, k);
const isHood = (v: unknown): v is ConId => typeof v === "string" && Object.hasOwn(CONSTELLATION_COLOURS, v);
const isConstellation = (v: unknown): v is Constellation => typeof v === "string" && Object.hasOwn(CONSTELLATION_COLOURS, v);
const short = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined);

/** A look as stored (JSON) or given: only the fields the layout knows, each checked; anything else is no look at all. */
export function readLook(value: unknown): Look | undefined {
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value);
    } catch {
      return undefined;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const person = short(r.person, 120);
  const label = short(r.button, 60);
  const look: Look = {
    ...(isKind(r.kind) ? { kind: r.kind } : {}),
    ...(person ? { person } : {}),
    ...(label ? { button: label } : {}),
    ...(isConstellation(r.constellation) ? { constellation: r.constellation } : {}),
    ...(r.reply === true ? { reply: true as const } : {}),
    ...(r.automation === true ? { automation: true as const } : {}),
    ...(r.automation === true && isHood(r.hood) ? { hood: r.hood } : {}),
    ...(r.automation === true && isArtKey(r.art) ? { art: r.art } : {}),
  };
  return Object.keys(look).length ? look : undefined;
}

// The canvas as an email can carry it (DESIGN.md): the Programme ground, white sheets, ink, muted, cobalt links, lime.
const C = { ground: "#f1f4f8", paper: "#ffffff", ink: "#151414", muted: "#525a66", cobalt: "#1f2bd8", lime: "#d5f57b", rule: "#d9dee6" };
/**
 * The colours of a constellation mail's banner and the black around it, for the contrast test to read: the banner's
 * words are ink on the constellation's own colour (white fails AA on every one of the five), the ground behind the sheet
 * is the canvas's ink, and the footer on it is the Programme ground's pale (the muted grey is only for the pale ground).
 * In a client's dark mode the ground goes to `DARK_GROUND` and the footer to `DARK_MUTED`; the banner is never recoloured.
 */
export const BANNER = { words: C.ink, ground: C.ink, footer: C.ground, darkGround: "#0e0d0d", darkMuted: "#aab2bf" } as const;
const SERIF = "'Instrument Serif', Georgia, 'Times New Roman', Times, serif";
const SANS = "Archivo, -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO = "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
/** An address wraps to its own line first and breaks inside only when it can't fit there (never mid-word on a line that had room). */
const WRAP = "overflow-wrap:anywhere;word-break:break-word;";
/** A link that stands alone on its line (a paragraph's own, a list item's, or the footer's) is a 44px touch target on a phone: 12px above and below its line. */
const TAP = "display:inline-block;padding:12px 0;";
const link = (href: string, label: string, style = "") =>
  `<a href="${esc(href)}" class="lnk" style="color:${C.cobalt};text-decoration:underline;${style}">${label}</a>`;

/** One line of text, escaped, each address in it linked as itself. */
function inline(line: string, style = WRAP): string {
  let out = "";
  let at = 0;
  for (const m of line.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    out += esc(line.slice(at, m.index)) + link(url, esc(url), style);
    at = m.index + url.length;
  }
  return out + esc(line.slice(at));
}

/** The text's blocks and footer lines, with the site's own address (email-text.ts). */
export { BUTTON_MAX };
export const parseText = (text: string) => readText(text, appUrl());

const initials = (name: string) =>
  name.split(/\s+/).map((w) => w.match(/\p{L}/u)?.[0] ?? "").filter(Boolean).slice(0, 2).join("").toUpperCase();

/** Whether a mail's header is the logo image (every mail but a constellation's, whose banner is its name in words): the one mail that sends the inline attachment. */
export const wearsLogo = (look?: Look): boolean => !look?.constellation && !look?.automation;

/** A constellation mail's banner: the group's whole name, in capitals, in ink on the constellation's own colour. */
const constellationBanner = (con: Constellation) =>
  `<tr><td class="pad banner" bgcolor="${CONSTELLATION_COLOURS[con]}" style="background:${CONSTELLATION_COLOURS[con]};border-radius:28px 28px 0 0;padding:30px 36px 26px;font-family:${SANS};font-size:17px;line-height:1.35;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${BANNER.words}">${esc(conFullName(con))}</td></tr>`;

/** The ink pill: 44px tall (13 + 18 + 13), its own link, a table cell so Outlook draws it too. */
const button = (url: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 20px"><tr><td class="btn" bgcolor="${C.ink}" style="background:${C.ink};border-radius:999px;mso-padding-alt:13px 26px"><a href="${esc(url)}" class="btn-a" style="display:inline-block;padding:13px 26px;font-family:${SANS};font-size:16px;line-height:18px;font-weight:600;color:${C.paper};text-decoration:none;border-radius:999px">${esc(label)}</a></td></tr></table>`;

/** Everything written in the mail breaks a word too long for a phone's width, or the whole mail grows past it. */
const P = `${WRAP}margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.ink}`;
/** A paragraph that is one standalone link: its link's 12px padding stands in for the paragraph's margin below it. */
const PL = `${WRAP}margin:0 0 4px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.ink}`;
/** Footer text: muted on the plain ground, pale on a constellation mail's black ground (where muted fails contrast). */
const F = (color: string) => `${WRAP}margin:0 0 8px;font-family:${SANS};font-size:13px;line-height:1.55;color:${color}`;
/** A footer link's paragraph: its link's padding keeps it apart from the next, so the paragraphs touch. */
const FL = (color: string) => `margin:0;font-family:${SANS};font-size:13px;line-height:1.55;color:${color}`;

/** The first ordinary sentence of the text, for the inbox's preview line (never the greeting, never an address). */
function preheader(blocks: Block[]): string {
  for (const b of blocks) {
    if (b.kind !== "para") continue;
    const text = b.lines.flatMap((l) => (l.kind === "text" ? [l.text.trim()] : [])).join(" ");
    if (!text || /^(Hi|Dear|Hello)\b[^.!?]*,$/.test(text)) continue;
    const plain = text.replace(URL_RE, "").replace(/\s+/g, " ").trim();
    if (plain) return plain.length > 140 ? `${plain.slice(0, 139)}…` : plain;
  }
  return "";
}

/** The address the footer offers for questions: the site's own From (email.ts's `siteFrom`, read here to keep this module leaf). */
const contactAddress = () => process.env.EMAIL_FROM || "info@thewomenscollective.club";

/** The mail's HTML part. `sender`: the club address it goes out from, when not EMAIL_FROM, whose logo heads it (emailLogo).
 *  `logoSrc` stands in for the inline attachment's `cid:` address (the preview's own copy). */
/** `contact`: the address it is sent from when it isn't EMAIL_FROM (an admin Mail send), which the footer offers instead. */
export function emailHtml(mail: { to: string; subject: string; text: string; look?: Look; contact?: string; sender?: string }, options: { logoSrc?: string } = {}): string {
  const look = mail.look ?? {};
  if (look.automation) return automationHtml(mail, look);
  const { blocks, footer } = parseText(mail.text);
  const primary = look.reply ? null : buttonOf(blocks, look.button);
  const body = blocks.map((b) => {
    if (b.kind === "section") {
      return `<h2 class="ink" style="${WRAP}margin:28px 0 10px;padding-top:20px;border-top:1px solid ${C.rule};font-family:${SERIF};font-size:22px;line-height:1.25;font-weight:400;color:${C.ink}">${esc(b.title)}</h2>`;
    }
    if (b.kind === "list") {
      const items = b.items.map((item) => {
        const m = labelled(item, appUrl());
        return m ? `<li style="margin:0">${link(m.url, esc(m.label), TAP)}</li>` : `<li style="margin:0 0 8px">${inline(item)}</li>`;
      }).join("");
      return `<ul class="ink" style="${WRAP}margin:0 0 16px;padding:0 0 0 20px;font-family:${SANS};font-size:16px;line-height:1.6;color:${C.ink}">${items}</ul>`;
    }
    // A paragraph: its text lines together, each link line on its own (the button, or its label linked).
    const out: string[] = [];
    let text: string[] = [];
    const flush = () => {
      if (text.length) out.push(`<p class="ink" style="${P}">${text.join("<br>")}</p>`);
      text = [];
    };
    for (const l of b.lines) {
      if (l.kind === "text") {
        const fact = FACT.exec(l.text.trim());
        text.push(fact ? `<strong style="font-weight:600">${esc(fact[1]!)}:</strong> ${inline(fact[2]!)}` : inline(l.text));
        continue;
      }
      flush();
      if (l === primary) out.push(button(l.url, l.label ?? look.button!));
      else if (l.label !== null) out.push(`<p class="ink" style="${PL}">${link(l.url, esc(l.label), TAP)}</p>`);
      else out.push(`<p class="ink" style="${PL}">${inline(l.raw.trim(), TAP + WRAP)}</p>`);
    }
    flush();
    return out.join("");
  }).join("");

  const kind = look.kind;
  const group = kind ? groupOf(kind) : null;
  const person = look.person ? initials(look.person) : "";
  const badge = look.reply ? ""
    : person
      ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px"><tr><td aria-hidden="true" width="44" height="44" align="center" valign="middle" class="badge" bgcolor="${C.lime}" style="width:44px;height:44px;border-radius:22px;background:${C.lime};font-family:${SANS};font-size:16px;line-height:44px;font-weight:700;color:${C.ink};text-align:center">${esc(person)}</td></tr></table>`
      : group
        ? `<p style="margin:0 0 16px"><span class="flag" style="display:inline-block;padding:5px 12px;border:1px dashed ${C.ink};border-radius:999px;font-family:${MONO};font-size:11px;line-height:1.2;letter-spacing:.08em;text-transform:uppercase;color:${C.ink}">${esc(DEFAULTS[group].label)}</span></p>`
        : "";
  const heading = look.reply ? ""
    : `<h1 class="ink" style="${WRAP}margin:0 0 20px;font-family:${SERIF};font-size:34px;line-height:1.12;font-weight:400;color:${C.ink}">${esc(mail.subject)}</h1>`;
  const why = kind && group && isRequired(kind) ? DEFAULTS[group].required?.reason : undefined;
  const contact = mail.contact || contactAddress();
  // A notice about a constellation wears its colour as the banner and sits on black; any other, the club's black banner on the Programme ground.
  const ground = look.constellation ? BANNER.ground : C.ground;
  const footInk = look.constellation ? BANNER.footer : C.muted;
  const foot = [
    ...footer.map((f) => `<p class="muted" style="${FL(footInk)}">${link(f.url, esc(f.label), `color:${footInk};${TAP}`)}</p>`),
    why ? `<p class="muted" style="${F(footInk)}">${esc(why)}</p>` : "",
    `<p class="muted" style="${F(footInk)}">This email was sent to ${esc(mail.to)}. Questions? Write to ${link(`mailto:${contact}`, esc(contact), `color:${footInk};`)}.</p>`,
    `<p class="muted" style="${F(footInk)};font-family:${MONO};font-size:11px;letter-spacing:.08em;text-transform:uppercase">The Women’s Collective · New York</p>`,
  ].join("");
  const pre = preheader(blocks);
  const mark = emailLogo(mail.sender);
  const logo = options.logoSrc ?? `cid:${mark.cid}`;
  const head = look.constellation ? constellationBanner(look.constellation)
    : `<tr><td class="pad" bgcolor="${C.ink}" style="background:${C.ink};border-radius:28px 28px 0 0;padding:26px 36px 22px"><img src="${esc(logo)}" width="${mark.width}" height="${mark.height}" alt="${esc(mark.alt)}" style="display:block;border:0;outline:none;text-decoration:none;width:${mark.width}px;height:${mark.height}px;color:${C.paper};font-family:${SANS};font-size:16px;font-weight:700"></td></tr>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${esc(mail.subject)}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; -webkit-text-size-adjust: 100%; }
@media (max-width: 480px) {
  .pad { padding-left: 20px !important; padding-right: 20px !important; }
  .outer { padding: 12px 8px !important; }
  h1 { font-size: 28px !important; }
  .banner { font-size: 15px !important; }
}
@media (prefers-color-scheme: dark) {
  .bg { background: ${BANNER.darkGround} !important; }
  .card { background: #1d1c1c !important; }
  .ink, .ink li, .flag { color: #f1f4f8 !important; }
  .flag { border-color: #f1f4f8 !important; }
  .muted, .muted a { color: ${BANNER.darkMuted} !important; }
  a.lnk { color: #a9b0ff !important; }
  .btn { background: #f1f4f8 !important; }
  .btn-a { color: #151414 !important; }
  h2.ink { border-top-color: #3a3838 !important; }
}
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:${ground}">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all" aria-hidden="true">${esc(pre)}${pre ? "&#8199;&#847; ".repeat(40) : ""}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" bgcolor="${ground}" style="background:${ground}">
<tr><td align="center" class="outer" style="padding:28px 12px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
${head}
<tr><td class="card pad" bgcolor="${C.paper}" style="background:${C.paper};border-radius:0 0 28px 28px;padding:32px 36px 20px">
${badge}${heading}${body}
</td></tr>
<tr><td class="pad" style="padding:22px 36px 8px">${foot}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
}
