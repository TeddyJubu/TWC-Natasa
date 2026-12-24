// An event's own words, set as its page's cover sets them (DESIGN.md, "Event page"): plain text in,
// plain text out, every word of it kept and in order. Nothing is read as markup and nothing is added; only where a line stands changes.
import { constellationName } from "@/app/canvas/program";
import type { CalEvent } from "./types";

/** One paragraph, with the short line it opened on as its title ("Join the Collective\nA community of women…"). */
export type StoryBlock = { title?: string; text: string };
export type EventStory = {
  /** A short first line on its own ("A Tree Grows in Brooklyn (1943) by Betty Smith"): the poster's caption. */
  caption?: string;
  /** The opening sentence or short paragraph, set large. */
  lead?: string;
  /** What runs on beside the poster, and what goes under it: practical details, and whatever a long text has left. */
  body: StoryBlock[]; more: StoryBlock[];
};

const CAPTION_MAX = 80, TITLE_MAX = 60, LEAD_MIN = 40, LEAD_MAX = 240, BODY_MAX = 900, MORE_MIN = 200;
/** A line that names something: short, no sentence's end, no list mark, no address. */
const isLabel = (line: string, max: number) => line.length <= max && !/[.!?:;,]$/.test(line) && !/^[•\-*–—\d]/.test(line) && !/:\/\/|www\.|@/.test(line);

/** Where the first sentence ends, or 0 when none ends at a lead's length: "St." and "Dr." end no sentence. */
function sentenceEnd(text: string): number {
  for (const m of text.matchAll(/([\p{L}\p{N})”’"]+)[.!?][”’")]*\s+(?=[\p{Lu}“"‘])/gu)) {
    const end = m.index + m[0].trimEnd().length;
    if (end > LEAD_MAX) return 0;
    if (end >= LEAD_MIN && m[1].length > 3) return end;
  }
  return 0;
}

const block = (text: string): StoryBlock => {
  const [first, ...rest] = text.split("\n");
  return rest.length && isLabel(first.trim(), TITLE_MAX) ? { title: first.trim(), text: rest.join("\n").trim() } : { text };
};
const size = (blocks: StoryBlock[]) => blocks.reduce((n, b) => n + (b.title?.length ?? 0) + b.text.length, 0);

export function eventStory(description: string | null | undefined): EventStory {
  const paragraphs = (description ?? "").replace(/\r\n?/g, "\n").split(/\n[^\S\n]*\n/).map((p) => p.trim()).filter(Boolean);
  const story: EventStory = { body: [], more: [] };
  if (paragraphs.length > 1 && !paragraphs[0].includes("\n") && isLabel(paragraphs[0], CAPTION_MAX)) story.caption = paragraphs.shift();
  const first = paragraphs[0];
  if (first && !first.includes("\n") && !/^[•\-*]/.test(first)) {
    const end = first.length <= LEAD_MAX ? first.length : sentenceEnd(first);
    if (end) {
      story.lead = first.slice(0, end);
      paragraphs.splice(0, 1, ...(end < first.length ? [first.slice(end).trim()] : []));
    }
  }
  const blocks = paragraphs.map(block);
  // Beside the poster until a titled part, or until the column would outgrow it.
  let n = 0;
  while (n < blocks.length && !blocks[n].title && size(blocks.slice(0, n + 1)) <= BODY_MAX) n++;
  // A long text always has something beside the poster, and a scrap is never sent under it alone.
  if (n === 0 && blocks.length && !story.lead) n = 1;
  if (blocks.slice(n).every((b) => !b.title) && size(blocks.slice(n)) < MORE_MIN) n = blocks.length;
  return { ...story, body: blocks.slice(0, n), more: blocks.slice(n) };
}

/** The title as its page sets it: without a club's initials in front ("NBWC | January Book Club"), which the line above it says in full. */
export function eventHeadline(e: Pick<CalEvent, "title" | "location" | "mode">): string {
  return (constellationName(e) && e.title.replace(/^(NBWC|WQWC)\s*[|:–—-]\s*/i, "").trim()) || e.title;
}

/** Instrument Serif's rough widths, in ems, at the cover's tight tracking. */
const em = (c: string) => (/[\sil.,:;'’!|()]/i.test(c) && c !== "L" ? 0.21 : /[mwMW@&]/.test(c) ? 0.68 : /[\p{Lu}\p{N}]/u.test(c) ? 0.5 : 0.35);
/** Whether a title fits across the page on one line at the cover's size (15.1vw, so 6 ems and a little). */
export const fitsOneLine = (title: string) => [...title].reduce((w, c) => w + em(c), 0) <= 6.1;

/** A place in two lines: its name, then the rest of its address. A short one with no street number stays whole. */
export function placeLines(location: string): [name: string, rest?: string] {
  const at = location.indexOf(",");
  if (at < 1 || (location.length <= 28 && !/\d/.test(location))) return [location];
  return [location.slice(0, at).trim(), location.slice(at + 1).trim() || undefined];
}
