// What the messages page says about time and words: day headings, runs of one writer, links, the list's last line. Pure
// (no React, no clock but the `now` it is given), so tests read it directly. Dates are New York days, as the feed's are.
import { postedAgo, postedAt } from "@/features/feed/format";
import type { Message } from "./wire.ts";

export { postedAgo, postedAt };
const TZ = "America/New_York";
const dayKey = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: TZ });
const daysBetween = (a: Date, b: Date) => Math.round((Date.parse(dayKey(b)) - Date.parse(dayKey(a))) / 86_400_000);

/** "Today", "Yesterday", the weekday for the last week, then "Nov 3" ("Nov 3, 2025" in another year). */
export function dayHeading(iso: string, now = new Date()): string {
  const then = new Date(iso), days = daysBetween(then, now);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return then.toLocaleDateString("en-US", { weekday: "long", timeZone: TZ });
  const sameYear = then.toLocaleDateString("en-US", { year: "numeric", timeZone: TZ }) === now.toLocaleDateString("en-US", { year: "numeric", timeZone: TZ });
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: TZ });
}

/** "3:04 PM". */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });

/** Two messages by one writer this close together read as one run. */
export const RUN_GAP_MS = 5 * 60_000;

/** A message of mine that hasn't been confirmed: shown in its place at the foot, beside the confirmed ones. */
export type Outgoing = { clientId: string; body: string; createdAt: string; state: "sending" | "failed"; /** Sending it again can work. */ retry: boolean; error?: string };

export type Item = { key: string; from: string; createdAt: string; message?: Message; out?: Outgoing };
export type Row =
  | { kind: "day"; key: string; label: string; iso: string }
  | { kind: "run"; key: string; from: string; mine: boolean; createdAt: string; items: Item[] };

/** Confirmed messages, then mine still on their way, as day headings and runs of one writer. */
export function rowsOf(messages: readonly Message[], outgoing: readonly Outgoing[], me: string, now = new Date()): Row[] {
  const items: Item[] = [
    ...messages.map((m) => ({ key: `m${m.id}`, from: m.from, createdAt: m.createdAt, message: m })),
    ...outgoing.map((o) => ({ key: `o${o.clientId}`, from: me, createdAt: o.createdAt, out: o })),
  ];
  const rows: Row[] = [];
  let run: Extract<Row, { kind: "run" }> | null = null, last: Item | null = null;
  for (const item of items) {
    const day = dayKey(new Date(item.createdAt));
    if (!last || dayKey(new Date(last.createdAt)) !== day) {
      rows.push({ kind: "day", key: `d${day}`, label: dayHeading(item.createdAt, now), iso: item.createdAt });
      run = null;
    }
    const gap = last ? Date.parse(item.createdAt) - Date.parse(last.createdAt) : 0;
    if (!run || last?.from !== item.from || gap > RUN_GAP_MS) {
      run = { kind: "run", key: `r${item.key}`, from: item.from, mine: item.from === me, createdAt: item.createdAt, items: [] };
      rows.push(run);
    }
    run.items.push(item);
    last = item;
  }
  return rows;
}

/** Whose message to mark "Seen" under: my newest confirmed one that she has read. */
export function seenUnder(messages: readonly Message[], me: string, theirRead: number): number | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.from === me && !m.deleted && m.id <= theirRead) return m.id;
  }
  return null;
}

export type Piece = { text: string; href?: string };
const URL_AT = /https:\/\/[^\s<>"'`]+/gi;
const TRAILING = /[.,;:!?)\]}'"’”]+$/;

/** A body as text and https links. A link is only ever `https:` (never `javascript:` or `data:`), and everything else stays text. */
export function pieces(body: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const found of body.matchAll(URL_AT)) {
    let raw = found[0];
    // A closing bracket belongs to the link only if it opened inside it: "(see https://x.org/a_(b))" keeps its own pair.
    const cut = TRAILING.exec(raw)?.[0] ?? "";
    let keep = raw.slice(0, raw.length - cut.length);
    for (const ch of cut) { if (ch === ")" && count(keep, "(") > count(keep, ")")) keep += ch; else break; }
    raw = keep;
    let href: string | null = null;
    try { const u = new URL(raw); href = u.protocol === "https:" && u.hostname ? u.href : null; } catch { href = null; }
    const start = found.index ?? 0;
    if (!href) continue;
    if (start > at) out.push({ text: body.slice(at, start) });
    out.push({ text: raw, href });
    at = start + raw.length;
  }
  if (at < body.length) out.push({ text: body.slice(at) });
  return out;
}
const count = (s: string, c: string) => s.split(c).length - 1;

/** One line for the list: "You: Thank you!", her words as they were, "Message deleted", or nothing. */
export function lastLine(last: Message | null, me: string): string {
  if (!last) return "";
  if (last.deleted) return "Message deleted";
  const flat = last.body.replace(/\s+/g, " ").trim();
  return last.from === me ? `You: ${flat}` : flat;
}

/** Newest first, by what was last said (an empty one by when it was begun). */
export const byRecent = <T extends { updatedAt: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
