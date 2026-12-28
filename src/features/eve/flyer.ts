// What a flyer says is decided here, never by the chat model: two independent readings of the picture are validated
// strictly, compared fact by fact, and a fact is settled only where both agree. Everything else becomes a question for
// the admin, in plain words. Pure: no database and no clock but the `now` it is given.
import { z } from "zod";
import { dayKey, isoToWall, wallToIso } from "@/features/cal/time";

export const FLYER_ZONE = "America/New_York";
/** An end at or before the start means the next day only when that makes the event this long or shorter. */
export const LONGEST_OVERNIGHT_HOURS = 12;
const MAX_PROBLEMS = 6;
const PROBLEM_CHARS = 300;
export const PROBLEM_ABOUT = ["title", "date", "time", "place", "other"] as const;

const DAYS_IN = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// Text the model read is data: no control character may ride along into a card or a calendar.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const words = (max: number) => z.string().max(max).refine((s) => !CONTROL.test(s)).nullable().transform((s) => (s === null ? null : clean(s) || null));
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();

/** One reading as the model must return it (eve/agent/lib/flyer.ts holds the matching JSON schema). */
export const READING = z.strictObject({
  title: words(200),
  weekday: words(20),
  month: z.number().int().min(1).max(12).nullable(),
  day: z.number().int().min(1).max(31).nullable(),
  year: z.number().int().min(2000).max(2100).nullable(),
  start: hhmm,
  end: hhmm,
  online: z.boolean(),
  place: words(200),
  address: words(300),
  members_only: z.boolean(),
  // What makes the title, date, time or place unsure, and about which: "other" is read and dropped, never a question.
  problems: z.array(z.strictObject({ about: z.enum(PROBLEM_ABOUT), text: z.string().max(PROBLEM_CHARS * 2).refine((s) => !CONTROL.test(s)) })).max(20),
  details: z.string().max(1200).refine((s) => !CONTROL.test(s.replace(/[\n\r\t]/g, " "))).nullable().transform((s) => (s === null ? null : s.trim() || null)),
}).refine((r) => r.month === null || r.day === null || r.day <= DAYS_IN[r.month - 1]!, "That day is not in that month.");
export type Reading = z.infer<typeof READING>;

/** A reading, or null when it is not exactly what the schema asks for (an impossible month, day or time included). */
export function checkReading(raw: unknown): Reading | null {
  const parsed = READING.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export type FlyerField = "title" | "date" | "start" | "end" | "online" | "place" | "address" | "access";
export type Question = { field: FlyerField; ask: string };
/** The facts a flyer can settle, as the card names them. */
export type Said = Partial<Record<"title" | "date" | "start" | "end" | "online" | "place" | "address", string | null>>;
export type Settled = {
  title?: string; date?: string; start?: string; end?: string; online?: boolean; place?: string; address?: string;
};
export type Settlement = {
  settled: Settled;
  /** The date as the flyer reads, once worked out, even where a question about it is still open (for "already on that day"). */
  datedAs?: string;
  open: Question[];
  /** What the flyer said for each fact, in words: where the two readings differ, both; null when it prints none. */
  said: Said;
  /** The facts both readings gave alike. */
  alike: ("title" | "date" | "start" | "end" | "online" | "place" | "address")[];
  /** Facts the readings gave differently or one of them missed, still to be checked against the picture. */
  differed: string[];
  /** Facts both readings gave alike but that a reading said the flyer leaves unsure (it may contradict itself), to check against the picture. */
  unsure: string[];
  details: string | null;
  membersOnly: boolean;
};

// ---------- comparing ----------

const STREET: Record<string, string> = {
  st: "street", ave: "avenue", av: "avenue", blvd: "boulevard", rd: "road", dr: "drive", ln: "lane", pl: "place", ct: "court",
  hwy: "highway", pkwy: "parkway", sq: "square", n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest",
};
/** Case, accents, punctuation, spacing and common street words aside, never a digit: what two readings are compared by. */
export function sameKey(text: string): string {
  const tokens = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/&/g, " and ").split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => STREET[w] ?? w);
  return /\d/.test(text) ? tokens.join(" ") : tokens.join("");
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const weekdayIndex = (text: string | null): number | null => {
  const name = text?.toLowerCase().replace(/\.$/, "");
  if (!name || name.length < 3) return null;
  const at = WEEKDAYS.findIndex((day) => day.toLowerCase().startsWith(name));
  return at < 0 ? null : at;
};
const dow = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => (m === 2 ? (leap(y) ? 29 : 28) : DAYS_IN[m - 1]!);
const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const dayWords = (y: number, m: number, d: number) => `${MONTHS[m - 1]} ${d}, ${y}`;
/** "19:00" as "7:00 PM". */
export const clock = (hhmmText: string) => {
  const [h, m] = hhmmText.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? "AM" : "PM"}`;
};
/** "2027-01-09" as "Saturday, January 9, 2027". */
export const longDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  return `${WEEKDAYS[dow(y, m, d)]}, ${dayWords(y, m, d)}`;
};
const addDay = (iso: string) => new Date(Date.parse(`${iso}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type Pair<T> = { same: T } | { ask: "missing" } | { ask: "differ"; a: T | null; b: T | null };
function pair<T>(a: T | null, b: T | null, equal: (x: T, y: T) => boolean): Pair<T> {
  if (a === null && b === null) return { ask: "missing" };
  if (a !== null && b !== null && equal(a, b)) return { same: a };
  return { ask: "differ", a, b };
}
const textPair = (a: string | null, b: string | null) => pair(a, b, (x, y) => sameKey(x) === sameKey(y));

// ---------- the date and the times ----------

type DateRead = { month: number; day: number; year: number | null };
const dateRead = (r: Reading): DateRead | null => (r.month !== null && r.day !== null ? { month: r.month, day: r.day, year: r.year } : null);
const shown = (d: DateRead) => (d.year === null ? `${MONTHS[d.month - 1]} ${d.day}, with no year` : dayWords(d.year, d.month, d.day));

/** What a printed date means on `today` (New York's day): the date, or the question about it. */
function resolveDate(date: DateRead, weekday: number | null, printedWeekday: string | null, today: string): { iso: string } | { iso?: string; ask: string } {
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  const { month, day } = date;
  if (date.year === null && month === 2 && day === 29) return { ask: "The flyer prints February 29 with no year. Which year is it?" };
  let year = date.year;
  if (year === null) year = month < tm || (month === tm && day < td) ? ty + 1 : ty;
  if (day > daysIn(year, month)) return { ask: `${dayWords(year, month, day)} isn’t a real date. What day is it?` };
  const iso = isoOf(year, month, day);
  if (iso < today) return { iso, ask: `${longDay(iso)} has already passed. Is that the right date?` };
  if (weekday !== null && dow(year, month, day) !== weekday) {
    const name = WEEKDAYS[weekday]!;
    const was = year - 1 >= 2000 && day <= daysIn(year - 1, month) && dow(year - 1, month, day) === weekday;
    return { iso, ask: `The flyer says ${printedWeekday ?? name}, ${MONTHS[month - 1]} ${day}; ${dayWords(year, month, day)} is a ${WEEKDAYS[dow(year, month, day)]}.${was ? ` ${dayWords(year - 1, month, day)} was a ${name}, so the flyer may be for a past date.` : ""} Which is right?` };
  }
  return { iso };
}

/**
 * The start and end instants of an event on `date` (New York) from its two wall-clock times. An end at or before the
 * start is the next morning when that makes the event 12 hours or shorter, counted in real elapsed time (a clock change
 * included); otherwise, or for a time the clocks skip, it is a question and no time.
 */
export function flyerTimes(date: string, start: string, end: string): { startTime: string; endTime: string; endsNextDay: boolean } | { ask: string } {
  const at = (day: string, time: string) => {
    const wall = `${day}T${time}`;
    const iso = wallToIso(wall, FLYER_ZONE);
    return iso && isoToWall(iso, FLYER_ZONE) === wall ? iso : null;
  };
  const from = at(date, start);
  if (!from) return { ask: `${clock(start)} doesn’t exist on ${longDay(date)}: the clocks skip it. What time does it start?` };
  const sameDay = end > start;
  const until = at(sameDay ? date : addDay(date), end);
  if (!until) return { ask: `${clock(end)} doesn’t exist on ${longDay(sameDay ? date : addDay(date))}: the clocks skip it. What time does it end?` };
  if (!sameDay && (Date.parse(until) - Date.parse(from)) / 3_600_000 > LONGEST_OVERNIGHT_HOURS) {
    return { ask: `The flyer’s end, ${clock(end)}, is not after its start, ${clock(start)}. That is too long to be the next morning: what time does it end?` };
  }
  return { startTime: from, endTime: until, endsNextDay: !sameDay };
}

// ---------- settling ----------

/** The New York day of an instant. */
export const nyDay = (now: number) => dayKey(new Date(now).toISOString(), FLYER_ZONE);

type FactOptions = { show?: (value: string) => string; equal?: (a: string, b: string) => boolean; need?: boolean; missing?: string };

export function settleFlyer(readings: readonly [Reading, Reading], now: number): Settlement {
  const [a, b] = readings;
  const today = nyDay(now);
  const settled: Settled = {};
  const said: Said = {};
  const alike: Settlement["alike"] = [];
  const differed: string[] = [];
  const unsure: string[] = [];
  let datedAs: string | undefined;
  // One question per field: what is missing or differs and what a reading was unsure of are said together, below.
  const base = new Map<FlyerField, string[]>();
  const ask = (field: FlyerField, text: string) => {
    const lines = base.get(field) ?? [];
    if (!lines.includes(text)) lines.push(text);
    base.set(field, lines);
  };

  // A fact of plain words: settled when both readings agree, else a question that names what each gave.
  const fact = (field: "title" | "start" | "end" | "place" | "address", label: string, x: string | null, y: string | null, { show = (v: string) => v, equal, need = true, missing }: FactOptions = {}) => {
    const got = equal ? pair(x, y, equal) : textPair(x, y);
    if ("same" in got) { settled[field] = got.same; said[field] = show(got.same); alike.push(field); return; }
    if (got.ask === "missing") {
      said[field] = null;
      if (need) ask(field, missing ?? `The ${label} isn’t printed on the flyer. What is it?`);
      return;
    }
    differed.push(label);
    said[field] = x !== null && y !== null ? `${show(x)} / ${show(y)}` : show((x ?? y)!);
    ask(field, `The two readings of the flyer disagree about the ${label}: ${x !== null && y !== null ? `${show(x)} or ${show(y)}` : `${show((x ?? y)!)} in one and nothing in the other`}. Which is right?`);
  };

  fact("title", "event’s name", a.title, b.title, { missing: "The flyer prints no name for the event. What is it called?" });

  // The date: month and day always, the year only where it is printed.
  const da = dateRead(a);
  const db = dateRead(b);
  const wa = weekdayIndex(a.weekday);
  const wb = weekdayIndex(b.weekday);
  if (da && db && da.month === db.month && da.day === db.day && da.year === db.year) {
    if (wa !== null && wb !== null && wa !== wb) {
      differed.push("date");
      said.date = `${shown(da)} (${a.weekday} / ${b.weekday})`;
      ask("date", `The two readings of the flyer disagree about the weekday of ${shown(da)}: ${a.weekday} or ${b.weekday}. Which is right?`);
    } else {
      const day = resolveDate(da, wa ?? wb, wa !== null ? a.weekday : b.weekday, today);
      said.date = day.iso ? longDay(day.iso) : shown(da);
      datedAs = day.iso;
      if ("ask" in day) ask("date", day.ask);
      else { settled.date = day.iso; alike.push("date"); }
    }
  } else if (!da && !db) {
    said.date = null;
    ask("date", "The date isn’t printed on the flyer. What day is it?");
  } else {
    differed.push("date");
    said.date = [da, db].map((d) => (d ? shown(d) : "none")).join(" / ");
    ask("date", `The two readings of the flyer disagree about the date: ${da && db ? `${shown(da)} or ${shown(db)}` : `${shown((da ?? db)!)} in one and nothing in the other`}. Which is right?`);
  }

  fact("start", "start time", a.start, b.start, { show: clock, equal: (p, q) => p === q, missing: "The start time isn’t printed on the flyer. What time does it start?" });
  fact("end", "end time", a.end, b.end, { show: clock, equal: (p, q) => p === q, missing: "No end time is printed on the flyer. What time does it end?" });
  // The two times against the date: an end that isn't after the start, or a time the clocks skip.
  if (settled.date && settled.start && settled.end) {
    const times = flyerTimes(settled.date, settled.start, settled.end);
    if ("ask" in times) ask("end", times.ask);
  }

  // How people come: a call has no venue to settle.
  if (a.online === b.online) { settled.online = a.online; said.online = a.online ? "Online" : "In person"; alike.push("online"); }
  else {
    differed.push("how people come");
    said.online = "In person / Online";
    ask("online", "The two readings of the flyer disagree about whether it is online (a Zoom or live call) or in person. Which is it?");
  }
  if (settled.online !== true) {
    fact("place", "venue", a.place, b.place, { need: false });
    fact("address", "address", a.address, b.address, { need: false });
    // One of the two is enough; with neither printed, an in-person event has nowhere to be.
    // (A model may say "not online" of a flyer that only says "live meeting", so the one question asks that too.)
    if (settled.online === false && said.place === null && said.address === null) ask("place", "No venue or address is printed on the flyer. Is it online (a Zoom or live call), or in person? If in person, where?");
  }

  if (a.members_only !== b.members_only) ask("access", "The two readings of the flyer disagree about whether it says the event is for members only. Does it?");

  // What a reading was unsure of belongs to the fact it is about, even where both readings gave that fact alike (a flyer can
  // contradict itself). "Other" is never a question. Near-identical lines from the two readings are said once.
  type About = Exclude<(typeof PROBLEM_ABOUT)[number], "other">;
  const problems: { about: About; text: string; key: string }[] = [];
  for (const { about, text: line } of [...a.problems, ...b.problems]) {
    const text = clean(line).slice(0, PROBLEM_CHARS);
    const key = sameKey(text);
    if (about === "other" || !key) continue;
    const near = problems.findIndex((p) => p.about === about && (p.key.includes(key) || key.includes(p.key)));
    if (near < 0) problems.push({ about, text, key });
    else if (key.length > problems[near]!.key.length) problems[near] = { about, text, key };
  }
  const NAME_OF: Record<About, string> = { title: "event’s name", date: "date", time: "time", place: "place" };
  const VALUE_OF: Record<About, () => string | undefined> = {
    title: () => (settled.title ? `“${settled.title}”` : undefined),
    date: () => (settled.date ? longDay(settled.date) : undefined),
    time: () => (settled.start ? `${clock(settled.start)}${settled.end ? ` to ${clock(settled.end)}` : ""}` : undefined),
    place: () => [settled.place, settled.address].filter(Boolean).join(", ") || undefined,
  };
  const HOME: Record<About, FlyerField[]> = { title: ["title"], date: ["date"], time: ["start", "end"], place: ["place", "address"] };
  const extra: [FlyerField, string][] = [];
  for (const about of ["title", "date", "time", "place"] as const) {
    const mine = problems.filter((p) => p.about === about).slice(0, MAX_PROBLEMS);
    if (!mine.length) continue;
    const said = mine.map((p) => p.text.replace(/[.!?]+$/, "")).join("; ");
    const home = HOME[about].find((field) => base.has(field));
    if (home) {
      base.get(home)!.push(`The flyer may also be unclear about the ${NAME_OF[about]}: ${said}.`);
      continue;
    }
    const value = VALUE_OF[about]();
    unsure.push(NAME_OF[about]);
    extra.push([HOME[about][0]!, value
      ? `The two readings of the flyer agree the ${NAME_OF[about]} is ${value}, but the flyer may be unclear: ${said}. Is that right?`
      : `The flyer may be unclear about the ${NAME_OF[about]}: ${said}. What is it?`]);
  }
  const open: Question[] = [...[...base].map(([field, lines]) => ({ field, ask: lines.join(" ") })), ...extra.map(([field, ask]) => ({ field, ask }))];

  // The printed lines a guest needs: the fuller of the two readings, and a note when they are not the same words.
  const lines = [a.details, b.details].filter((v): v is string => v !== null);
  if (lines.length === 2 && sameKey(lines[0]!) !== sameKey(lines[1]!)) differed.push("printed details");
  const details = lines.sort((x, y) => y.length - x.length)[0] ?? null;

  return { settled, ...(datedAs ? { datedAs } : {}), open, said, alike, differed, unsure, details, membersOnly: a.members_only && b.members_only };
}
