// The "Today" brief as the server gives it and as the chat draws it (task: Eve's brief). No server import: the chat and
// the workbench read these types, and `askEve` is the one place the words of a button's message are written.

/** The five things that wait on an admin, as Home counts them. */
export type WaitingKind = "applications" | "inbox" | "reviews" | "bookings" | "zoom";

/** One thing waiting on her: who, a few fixed words, how long, and the page it is on. Never a note, a message or an address. */
export type BriefWaiting = {
  kind: WaitingKind;
  /** The record's own id, so a message about it is never about a namesake. */
  id: string;
  name: string;
  /** What it is, in the words the pages use ("Application", "Event idea"). */
  what: string;
  /** What it is called in a sentence ("application", "event idea"). */
  noun: string;
  /** A few fixed words more ("for Tue, Dec 29"), "" when the kind says it all; never what the person wrote. */
  note: string;
  /** "Today", "3 days", "2 weeks". */
  waited: string;
  page: string;
};

/** An event in the next seven New York days. `going` is null when people answer elsewhere (Luma or Partiful). */
export type BriefEvent = { uid: string; title: string; day: string; time: string; going: number | null; page: string };

/** One thing that went wrong, in a sentence, and where to look at it. */
export type BriefWrong = { text: string; page: string };

/** Up to five items, how many more there are, the page with all of them, and a plain line when a part couldn't be read. */
export type BriefList<T> = { items: T[]; more: number; rest: string; problem?: string };

export type TodayBrief = { waiting: BriefList<BriefWaiting>; coming: BriefList<BriefEvent>; wrong: BriefList<BriefWrong> };

/** How many of each list show before "and N more". */
export const BRIEF_SHOWN = 5;
/** The window of "Coming up": today and the six days after it, on New York's calendar. */
export const BRIEF_DAYS = 7;

/** Nothing waits, nothing is coming and nothing went wrong, and every part could be read. */
export const briefIsEmpty = (b: TodayBrief) =>
  [b.waiting, b.coming, b.wrong].every((list) => list.items.length === 0 && list.more === 0 && !list.problem);

/**
 * The ordinary message a button sends. It only asks Eve to look and prepare: she answers with a card the admin still
 * confirms (an approval emails a welcome and can charge a card). The record's id is in it, so two people with one name
 * are never mixed up.
 */
export function askEve(item: Pick<BriefWaiting, "kind" | "id" | "name" | "noun">): string {
  const who = `${item.name}’s ${item.noun} (id ${item.id})`;
  switch (item.kind) {
    case "applications": return `Show me ${who} and prepare the approval.`;
    case "inbox": return `Draft a reply to ${who} for me to check.`;
    case "reviews": return `Show me ${who} and tell me what it asks me to change.`;
    case "bookings": return `Show me ${who} and prepare confirming it for the day she asked for.`;
    case "zoom": return `Show me ${who} and prepare confirming it.`;
  }
}

/** The button's own label, short, with who it is for in its accessible name. */
export const askLabel = (kind: WaitingKind): string =>
  ({ applications: "Prepare approval", inbox: "Draft reply", reviews: "Look at it", bookings: "Prepare answer", zoom: "Prepare answer" })[kind];
