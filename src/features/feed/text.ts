// What a post's plain words hold: web addresses, #tags and the members it names with @. The page draws them as links
// (FeedText.tsx) and the server finds a tag's posts by the same reading (feed.server.ts), so the two can't disagree.

/** A member named with @: `name` is what stands after it in the words; `slug` when this reader may open her page. */
export type Mention = { name: string; slug?: string };
export type Piece =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string }
  | { kind: "tag"; text: string; tag: string }
  | { kind: "mention"; text: string; slug?: string };

// A tag has a letter in it ("#1" is a number) and stands on its own ("a#b" is not one), as an address does.
const TAG = String.raw`(?<![\p{L}\p{N}_&/#])#(?=[\p{N}_]*\p{L})[\p{L}\p{N}\p{M}_]{1,50}`;
const LINK = String.raw`(?<![\p{L}\p{N}_@/.])(?:https?:\/\/|www\.)[^\s<>"]+`;
const PIECES = new RegExp(`${LINK}|${TAG}`, "giu");

/** One spelling per tag: "#PopUp" and "#popup" are the same one. */
export const tagKey = (tag: string) => tag.replace(/^#/, "").normalize("NFC").toLowerCase();
/** The tag a search is for ("#popup" → "popup"), or null when it is for words. */
export const tagSearched = (q: string): string | null => {
  const [first] = q.trim().match(new RegExp(`^${TAG}$`, "iu")) ?? [];
  return first ? tagKey(first) : null;
};
/** Every tag in a post's words, once each, as `tagKey` spells it. */
export const tagsIn = (body: string): string[] => [...new Set((body.match(PIECES) ?? []).filter((m) => m.startsWith("#")).map(tagKey))];

/** What a sentence puts after an address isn't part of it: its full stop, and a bracket it never opened. */
function trimLink(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1)!;
    if (/[.,!?;:'"’”…]/.test(last) || (last === ")" && url.split(")").length > url.split("(").length)) url = url.slice(0, -1);
    else return url;
  }
}
/** A web address she can press, or null for one that isn't: only http and https ever become a link. */
function hrefOf(text: string): string | null {
  try {
    const url = new URL(/^www\./i.test(text) ? `https://${text}` : text);
    return (url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".") && !url.username ? url.href : null;
  } catch { return null; }
}
/** An address as it reads in a sentence: no https://, and its middle and end left out when it is long. */
export function shortLink(text: string, max = 38): string {
  const bare = text.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
  return bare.length > max ? `${bare.slice(0, max - 1)}…` : bare;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Finds "@Name" where it stands on its own, for the names given; the longest first, so "@Ana Maria" isn't "@Ana". */
export function mentionPattern(names: string[]): RegExp | null {
  const known = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length);
  return known.length ? new RegExp(String.raw`(?<![\p{L}\p{N}_])@(${known.map(escape).join("|")})(?![\p{L}\p{N}_])`, "gu") : null;
}

/** The words as pieces, in order. Nothing is dropped or rewritten: the pieces' `text` joined is the body again. */
export function piecesOf(body: string, mentions: Mention[] = []): Piece[] {
  const out: Piece[] = [];
  const names = mentionPattern(mentions.map((m) => m.name));
  const words = (text: string) => {
    let from = 0;
    if (names) for (const m of text.matchAll(names)) {
      if (m.index > from) out.push({ kind: "text", text: text.slice(from, m.index) });
      out.push({ kind: "mention", text: m[0], slug: mentions.find((x) => x.name === m[1])?.slug });
      from = m.index + m[0].length;
    }
    if (from < text.length) out.push({ kind: "text", text: text.slice(from) });
  };
  let from = 0;
  for (const m of body.matchAll(PIECES)) {
    const text = m[0].startsWith("#") ? m[0] : trimLink(m[0]);
    const href = m[0].startsWith("#") ? null : hrefOf(text);
    if (!m[0].startsWith("#") && !href) continue;
    if (m.index > from) words(body.slice(from, m.index));
    out.push(href ? { kind: "link", text, href } : { kind: "tag", text, tag: tagKey(text) });
    from = m.index + text.length;
  }
  if (from < body.length) words(body.slice(from));
  return out;
}

/** The "@…" she is typing at the caret, or null: what stands between the @ and the caret, at most three words. */
export function mentionAt(text: string, caret: number): { from: number; query: string } | null {
  const m = /(?:^|[^\p{L}\p{N}_])@([\p{L}\p{M}'’.-]*(?: [\p{L}\p{M}'’.-]+){0,2})$/u.exec(text.slice(0, caret));
  return m ? { from: caret - m[1].length - 1, query: m[1] } : null;
}

/** A long post's opening, cut between words, or null when it is short enough to show whole. */
export function opening(body: string, max = 700, lines = 14): string | null {
  const byLine = body.split("\n");
  const cut = byLine.length > lines ? byLine.slice(0, lines).join("\n") : body;
  if (cut === body && body.length <= max * 1.25) return null; // never fold away a line or two
  if (cut.length <= max) return cut.trimEnd();
  const at = cut.slice(0, max).search(/\s\S*$/);
  return cut.slice(0, at > max / 2 ? at : max).trimEnd();
}
