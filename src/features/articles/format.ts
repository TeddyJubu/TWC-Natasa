// Articles' shapes, limits and the formatting subset, shared by the server (articles.server.ts, which checks them) and
// the pages. The body is plain text: blank lines part paragraphs, "## " starts a subheading, "- " a list item,
// **bold** and *italic* mark words, and an https:// address becomes a link. It is parsed into parts the page draws as
// elements: nothing in it is ever HTML.

import type { ConId } from "@/features/directory/constellations";
import type { Audience } from "@/features/feed/audience";

export const MAX_TITLE = 160;
export const MAX_BODY = 20_000;

export type ArticleStatus = "draft" | "published";
export type ArticleAuthor = { name: string; slug?: string };
/** One article as a list shows it. */
export type ArticleSummary = { id: string; slug: string; title: string; excerpt: string; cover?: string; publishedAt: string | null; status: ArticleStatus; /** Whom its writer lets read it, once published. */ audience: Audience };
/** One article's page. `mine` and `admin` say which controls the reader gets; `indexable`: search engines may list it. */
export type ArticleView = ArticleSummary & {
  body: string; author: ArticleAuthor; mine: boolean; admin: boolean; indexable: boolean; authorId?: string;
};
/**
 * What the article's address answers: the article, a sign-in note for a reader who may not read it yet, a note to a
 * member that it is for another constellation, or nothing (404).
 */
export type ArticleRead = { article: ArticleView } | { signIn: true; title?: undefined } | { elsewhere: true } | null;
/** Her allowance this month (New York's calendar month). `limit` null: lifted by an admin. */
export type Allowance = { month: string; used: number; limit: number | null };
/** `revision` marks an article's words and cover as they stand: a save says which it was written over. */
export type MyArticles = { articles: (ArticleSummary & { body: string; revision?: string })[]; allowance: Allowance; /** Whom "her constellation" is, for the editor's choice (`audienceChoices`). */ to: ConId | "everyone" | null };

export type Inline = { text: string; bold?: true; italic?: true; href?: string };
export type Block = { kind: "p"; lines: Inline[][] } | { kind: "h"; text: Inline[] } | { kind: "ul"; items: Inline[][] };

// Balanced (…) pairs stay in an address, as in /wiki/Thing_(x); a closing one with no opener, or sentence punctuation, ends it.
const LINK = /https:\/\/(?:[^\s<>()"']|\([^\s<>()"']*\))*(?:[^\s<>()"'.,;:!?]|\([^\s<>()"']*\))/g;

/** **bold**, *italic*, then https:// links inside each piece. Unmatched marks stay as typed. */
export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  const marks = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
  let at = 0;
  const plain = (s: string, style: Omit<Inline, "text" | "href"> = {}) => {
    let i = 0;
    for (const m of s.matchAll(LINK)) {
      if (m.index! > i) out.push({ text: s.slice(i, m.index), ...style });
      out.push({ text: m[0], href: m[0], ...style });
      i = m.index! + m[0].length;
    }
    if (i < s.length) out.push({ text: s.slice(i), ...style });
  };
  for (const m of text.matchAll(marks)) {
    if (m.index! > at) plain(text.slice(at, m.index));
    if (m[1] !== undefined) plain(m[1], { bold: true });
    else plain(m[2], { italic: true });
    at = m.index! + m[0].length;
  }
  if (at < text.length) plain(text.slice(at));
  return out;
}

/**
 * The body as blocks: paragraphs (a single line break kept), "## " subheadings and "- " lists. Each line says what it is,
 * so a subheading or a list needs no blank line before or after it.
 */
export function blocks(body: string): Block[] {
  return body.replace(/\r\n?/g, "\n").split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean).flatMap((b) => {
    const out: Block[] = [];
    for (const line of b.split("\n")) {
      const last = out.at(-1);
      if (/^##\s+/.test(line)) out.push({ kind: "h", text: inline(line.replace(/^##\s+/, "")) });
      else if (/^[-*]\s+/.test(line)) {
        const item = inline(line.replace(/^[-*]\s+/, ""));
        if (last?.kind === "ul") last.items.push(item);
        else out.push({ kind: "ul", items: [item] });
      } else if (last?.kind === "p") last.lines.push(inline(line));
      else out.push({ kind: "p", lines: [inline(line)] });
    }
    return out;
  });
}

/** The first words, without marks, for lists and the feed. */
export function excerptOf(body: string, max = 220): string {
  const text = blocks(body).filter((b) => b.kind !== "h").flatMap((b) => (b.kind === "p" ? b.lines : b.items)).map((l) => l.map((p) => p.text).join(""))
    .join(" ").replace(/\s+/g, " ").trim();
  const chars = [...text];
  return chars.length > max ? `${chars.slice(0, max - 1).join("").replace(/\s+\S*$/, "")}…` : text;
}
