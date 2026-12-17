// How an email's plain text is read before it is drawn: blocks split on blank lines, "- " lists, "— Title" sections, a
// "Label: link" line as that label linked, and the one link that becomes the button. Shared by the layout every email
// wears (src/server/email-layout.ts) and by the automation builder's preview, so what an admin sees while she writes is
// what is sent. Pure and client-safe; `base` is the site's own address, since only its links become a button or a label.

export const URL_RE = /https?:\/\/[^\s<>"“”‘’«»]+/g;
/** An address as written in a sentence, without the sentence's own closing punctuation; a ")" stays when the address opened it. */
export function trimUrl(url: string): string {
  let out = url;
  for (;;) {
    const next = out.replace(/[.,;:!?\]']+$/, "");
    const unbalanced = next.endsWith(")") && (next.match(/\(/g)?.length ?? 0) < (next.match(/\)/g)?.length ?? 0);
    const cut = unbalanced ? next.slice(0, -1) : next;
    if (cut === out) return out;
    out = cut;
  }
}
/** Only the site's own addresses become a button or a labelled link; any other address (a visitor's, in a message she sent) shows as itself. */
const ownUrl = (url: string, base: string) => url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`);

/** "Label: https://…": a short label (one phrase, no sentence before it), then one address and nothing after it. */
const LABELLED = /^([^:]{1,60}?):\s+(https?:\/\/\S+)$/;
export const labelled = (line: string, base: string) => {
  const m = LABELLED.exec(line);
  return m && !/[.!?]\s/.test(m[1]!) && ownUrl(m[2]!, base) && trimUrl(m[2]!) === m[2]! ? { label: m[1]!, url: m[2]! } : null;
};
/** A button's label is short, one line on a 375px phone; a longer label (a clause) stays a linked phrase. */
export const BUTTON_MAX = 33;
const BARE = /^https?:\/\/\S+$/;
/** "When: …", "Where: …": a short label before a value that isn't an address. */
export const FACT = /^([A-Z][A-Za-z’' ]{0,18}):\s+(?!https?:\/\/)(.+)$/;

export type Action = { kind: "action"; label: string | null; url: string; raw: string };
export type Line = { kind: "text"; text: string } | Action;
export type Block = { kind: "para"; lines: Line[] } | { kind: "list"; items: string[] } | { kind: "section"; title: string };

/** The text's blocks (split on blank lines) and its footer lines (the one-click unsubscribe and the settings page, wherever the text has them). */
export function readText(text: string, base: string): { blocks: Block[]; footer: { label: string; url: string }[] } {
  const footerUrl = (url: string) => url.startsWith(`${base}/unsubscribe`) || url === `${base}/account/notifications`;
  const blocks: Block[] = [];
  const footer: { label: string; url: string }[] = [];
  for (const chunk of text.replace(/\r\n?/g, "\n").split(/\n[ \t]*\n/)) {
    const kept = chunk.split("\n").filter((l) => {
      if (l.trim() === "") return false;
      const m = /^(.+?):\s+(https?:\/\/\S+)$/.exec(l.trim());
      if (m && footerUrl(m[2]!)) {
        footer.push({ label: m[1]!, url: m[2]! });
        return false;
      }
      return true;
    });
    if (!kept.length) continue;
    if (kept.length === 1 && /^— \S/.test(kept[0]!)) blocks.push({ kind: "section", title: kept[0]!.slice(2) });
    else if (kept.every((l) => /^- \S/.test(l))) blocks.push({ kind: "list", items: kept.map((l) => l.slice(2)) });
    else {
      blocks.push({
        kind: "para",
        lines: kept.map((l): Line => {
          const t = l.trim();
          const m = labelled(t, base);
          if (m) return { kind: "action", label: m.label, url: m.url, raw: l };
          if (BARE.test(t) && ownUrl(t, base) && trimUrl(t) === t) return { kind: "action", label: null, url: t, raw: l };
          return { kind: "text", text: l };
        }),
      });
    }
  }
  return { blocks, footer };
}

/** The one link drawn as a button: the first link line that is its paragraph's only one (a bare address only when the mail brings a `label` for it). None in a summary, which has sections. */
export function buttonOf(blocks: readonly Block[], label?: string): Action | null {
  if (blocks.some((b) => b.kind === "section")) return null;
  for (const b of blocks) {
    if (b.kind !== "para") continue;
    const actions = b.lines.filter((l): l is Action => l.kind === "action");
    // A paragraph of several links (an introduction's two members) keeps them all as links.
    const only = actions.length === 1 ? actions[0]! : undefined;
    if (only && (only.label !== null ? only.label.length <= BUTTON_MAX : !!label)) return only;
  }
  return null;
}
