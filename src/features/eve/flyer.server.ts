// Server-only: an event flyer in Eve's chat. The app hands the picture to Eve's service for the vision model to read twice
// (`flyer`), takes the two readings back and decides what they say (`flyer_read`, flyer.ts), and builds the draft event
// from what it kept, never from anything the chat model retyped (create_event_from_flyer, ops/flyer.server.ts).
import { adminEvents, isPast, knownCategory } from "@/features/cal/cal.server";
import { dayKey, formatTime } from "@/features/cal/time";
import { checkEvent, type EventInput } from "@/features/cal/types";
import type { Ctx } from "@/server/context.server";
import { AccessError, requireAdmin } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { ok, type In } from "./cards.server";
import { checkReading, clock, FLYER_ZONE, flyerTimes, longDay, nyDay, settleFlyer, type Settled, type Settlement } from "./flyer";
import { flyerFile, FLYER_READS, uploadFor, type EveUpload } from "./uploads.server";

export const READ_FAILED = "The flyer couldn’t be read just now. Try again in a minute, or tell me the details.";

// ---------- the picture goes out, the readings come back ----------

/** The flyer's picture for Eve's service, to read: its bytes and type, at most `FLYER_READS` times, never into a tool's answer. */
export function flyerPicture(c: Ctx, body: Record<string, unknown>): { mediaType: string; base64: string } {
  const upload = uploadFor(c, body.upload, "event-flyer");
  if ((upload.flyerReads ?? 0) >= FLYER_READS) {
    throw new AccessError(`This flyer has been read ${FLYER_READS} times already, the most there are. Ask the admin for the details instead, or to attach it again.`, 409);
  }
  const { bytes, mediaType } = flyerFile(upload);
  upload.flyerReads = (upload.flyerReads ?? 0) + 1;
  return { mediaType, base64: Buffer.from(bytes).toString("base64") };
}

/** Events already on a New York day, for the card and for Eve; null where the calendar could not be read. */
async function eventsOn(c: Ctx, day: string, now: number): Promise<{ uid: string; title: string; startsAt: string; endsAt: string }[] | null> {
  try {
    const tab = day < nyDay(now) ? "past" : "upcoming";
    const found: { uid: string; title: string; startsAt: string; endsAt: string }[] = [];
    for (let page = 0, skip = 0; page < 10; page++) {
      const { events, total } = await adminEvents(c, { tab, skip, take: 100 });
      for (const e of events) {
        if (e.status === "CANCELLED" || dayKey(e.startTime, FLYER_ZONE) !== day) continue;
        found.push({ uid: e.uid, title: e.title, startsAt: formatTime({ iso: e.startTime, timeZone: FLYER_ZONE }), endsAt: formatTime({ iso: e.endTime, timeZone: FLYER_ZONE }) });
      }
      skip += events.length;
      // Upcoming run oldest first and past newest first: once a page has gone beyond the day, no later one has it.
      const last = events.at(-1);
      const beyond = last && (tab === "upcoming" ? dayKey(last.startTime, FLYER_ZONE) > day : dayKey(last.startTime, FLYER_ZONE) < day);
      if (!events.length || skip >= total || beyond) break;
    }
    return found;
  } catch {
    return null;
  }
}

/** The settled facts in words for Eve, each with its plain reading. */
function settledFor(s: Settled, endsNextDay: boolean) {
  return {
    ...(s.title !== undefined ? { title: s.title } : {}),
    ...(s.date ? { date: s.date, dateWords: longDay(s.date) } : {}),
    ...(s.start ? { start: s.start, startWords: clock(s.start) } : {}),
    ...(s.end ? { end: s.end, endWords: clock(s.end), ...(endsNextDay ? { endsNextDay: true } : {}) } : {}),
    ...(s.online !== undefined ? { online: s.online } : {}),
    ...(s.place ? { place: s.place } : {}),
    ...(s.address ? { address: s.address } : {}),
  };
}

/** What the two readings of a flyer were: kept on its upload, and what Eve is told. Needs the picture to have been handed out first. */
export async function recordReadings(c: Ctx, body: Record<string, unknown>, now = Date.now()) {
  const upload = uploadFor(c, body.upload, "event-flyer");
  if (!upload.flyerReads) throw new AccessError("Read the flyer first.", 409);
  const [first, second, ...more] = Array.isArray(body.readings) ? body.readings : [];
  const a = checkReading(first);
  const b = checkReading(second);
  if (!a || !b || more.length) throw new AccessError(READ_FAILED, 400);
  const settlement = settleFlyer([a, b], now);
  const day = settlement.settled.date ?? settlement.datedAs;
  const same = day ? await eventsOn(c, day, now) : null;
  upload.flyerRead = { at: now, settlement, ...(same ? { sameDay: same.map((e) => e.title) } : {}) };
  const times = settlement.settled.date && settlement.settled.start && settlement.settled.end ? flyerTimes(settlement.settled.date, settlement.settled.start, settlement.settled.end) : null;
  return {
    upload: upload.id,
    settled: settledFor(settlement.settled, !!times && "endsNextDay" in times && times.endsNextDay),
    open: settlement.open,
    details: settlement.details,
    membersOnly: settlement.membersOnly,
    sameDay: !day ? { checked: false, note: "No date is settled yet, so I can’t say whether it is on the calendar." }
      : same ? { checked: true, day, events: same }
        : { checked: false, note: "The calendar couldn’t be read just now, so I can’t say whether it is already there." },
  };
}

// ---------- the draft event ----------

export type Answers = { title?: string; date?: string; start?: string; end?: string; place?: string; address?: string; online?: boolean; joinDetails?: string };
const ANSWER_KEYS = ["title", "date", "start", "end", "place", "address", "online", "joinDetails"];
export const ANSWER_PATHS = ANSWER_KEYS.map((k) => `answers.${k}`);

/** A time as "21:30", from that or from "9:30 PM" as she says it; null for anything else, a "9:30" that could be either half of the day included. */
export function answeredTime(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return text;
  const said = /^(0?[1-9]|1[0-2])(?::([0-5]\d))?\s*([ap])\.?m\.?$/i.exec(text);
  if (!said) return null;
  return `${String((Number(said[1]) % 12) + (said[3]!.toLowerCase() === "p" ? 12 : 0)).padStart(2, "0")}:${said[2] ?? "00"}`;
}

/** What the admin told Eve, strictly: only these keys, each the right kind of value. */
export function checkAnswers(raw: unknown): Answers {
  if (raw === undefined) return {};
  if (!isObject(raw)) throw bad("answers");
  const out: Answers = {};
  const text = (key: "title" | "place" | "address" | "joinDetails", max: number, empty = false) => {
    const value = raw[key];
    if (value === undefined) return;
    if (typeof value !== "string" || value.length > max || (!empty && !value.trim())) throw bad(`answers.${key}`);
    out[key] = value.replace(/\s+/g, " ").trim();
  };
  for (const key of Object.keys(raw)) if (!ANSWER_KEYS.includes(key)) throw new AccessError(`This change doesn’t take “answers.${key}”.`, 400);
  text("title", 200);
  text("place", 200, true);
  text("address", 300, true);
  text("joinDetails", 500, true);
  const { date, start, end, online } = raw;
  if (date !== undefined) {
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || dayKey(`${date}T12:00:00Z`, "UTC") !== date) throw bad("answers.date");
    out.date = date;
  }
  for (const [key, value] of [["start", start], ["end", end]] as const) {
    if (value === undefined) continue;
    const time = answeredTime(value);
    if (!time) throw new AccessError(`Send answers.${key} on the 24-hour clock, such as "21:30".`, 400);
    out[key] = time;
  }
  if (online !== undefined) {
    if (typeof online !== "boolean") throw bad("answers.online");
    out.online = online;
  }
  return out;
}

const NAME: Record<string, string> = { title: "the event’s name", date: "the date", start: "the start time", end: "the end time", online: "whether it is online or in person", place: "the venue or address" };
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const SAID_LABEL: Record<string, string> = { title: "name", date: "date", start: "start time", end: "end time", online: "way people come", place: "venue", address: "address" };

export type FlyerPlan = {
  upload: EveUpload; settlement: Settlement; answers: Answers; sameDay: string[];
  event: EventInput; notes: string[];
};

/**
 * Everything about the event this flyer makes, from what the app kept of the reading and what the admin told Eve since.
 * Refuses, saying what to do, until the flyer has been read, its questions have been put to the admin and every fact
 * the event needs is settled or answered. The same plan builds the card and the save, so the card is what is saved.
 */
export async function planFlyerEvent(c: Ctx, input: In): Promise<FlyerPlan> {
  const me = requireAdmin(c.db, c.actor);
  const upload = uploadFor(c, input.upload, "event-flyer");
  if (upload.flyerEvent) throw new AccessError(`This flyer already made “${upload.flyerEvent.title}” (/admin/events/${upload.flyerEvent.uid}). One flyer makes one event: change that one with update_event instead.`, 409);
  const read = upload.flyerRead;
  if (!read) throw new AccessError("This flyer hasn’t been read yet. Call read_flyer with its upload id first.", 409);
  const { settlement } = read;
  const answers = checkAnswers(input.answers);

  // "Eve asks" is a rule of the server: her questions go to the admin, and her answer comes after the reading.
  if (settlement.open.length) {
    const { lastMessageAt } = await import("./eve.server");
    const at = lastMessageAt(me.id);
    if (at === undefined || at <= read.at) {
      throw new AccessError(`The flyer left questions open, so ask the admin them first, in one short message, and prepare this after she answers: ${settlement.open.map((q) => q.ask).join(" ")}`, 409);
    }
  }

  const facts = { ...settlement.settled, ...Object.fromEntries(Object.entries(answers).filter(([key]) => key !== "joinDetails")) } as Answers & Settled;
  const online = facts.online === true;
  const missing = [
    facts.title === undefined && "title", facts.date === undefined && "date", facts.start === undefined && "start", facts.end === undefined && "end", facts.online === undefined && "online",
    !online && facts.online !== undefined && !facts.place && !facts.address && "place",
  ].filter((key): key is string => !!key);
  if (missing.length) throw new AccessError(`Still needed, not read the same twice or told to you: ${list(missing.map((key) => NAME[key]!))}. Ask the admin, then send her answers in answers.`, 409);
  // A question about a venue or an address the readings disagreed on is answered by the admin, not by leaving it out.
  const unanswered = settlement.open.filter((q) => (q.field === "address" && answers.address === undefined) || (q.field === "place" && answers.place === undefined && answers.address === undefined && !facts.place && !facts.address));
  if (unanswered.length && !online) throw new AccessError(`The readings of the flyer disagreed about the venue or address: ${unanswered.map((q) => q.ask).join(" ")} Ask the admin, then send her answer in answers.`, 409);

  const times = flyerTimes(facts.date!, facts.start!, facts.end!);
  if ("ask" in times) throw new AccessError(`${times.ask} Ask the admin, then send her answer in answers.`, 409);
  const where = [facts.place, facts.address].filter((part): part is string => !!part).join(", ");
  const description = input.description === undefined || input.description === null ? null : input.description;
  if (description !== null && typeof description !== "string") throw bad("description");
  if (input.category !== undefined && typeof input.category !== "string") throw bad("category");
  const event = ok(checkEvent((await knownCategory({ event: {
    title: facts.title, description, ...(input.category === undefined ? {} : { category: input.category }),
    coverImageUrl: upload.coverUrl, startTime: times.startTime, endTime: times.endTime, timeZone: FLYER_ZONE,
    mode: online ? "online" : "in_person", ...(!online && where ? { location: where } : {}), ...(online && answers.joinDetails ? { joinDetails: answers.joinDetails } : {}),
    // Never published or emailed from here: a flyer only ever makes a draft.
    visibility: "draft", ...(input.access === undefined ? {} : { access: input.access }),
  } })).event, true));

  const label = (field: string, said: string | null | undefined) => (said == null ? "The flyer doesn’t print it." : `The flyer says ${said}.`);
  const told = Object.entries(answers).flatMap(([key, value]) => {
    const field = key === "joinDetails" ? null : key as keyof Settlement["said"];
    if (!field || value === undefined) return [];
    const shownValue = field === "start" || field === "end" ? clock(value as string) : field === "date" ? longDay(value as string) : field === "online" ? (value ? "Online" : "In person") : (value as string) || "none";
    const same = settlement.settled[field] === value;
    return same ? [] : [`${SAID_LABEL[field]![0]!.toUpperCase()}${SAID_LABEL[field]!.slice(1)} comes from you, not the flyer: ${shownValue}. ${label(field, settlement.said[field])}`];
  });
  const alike = settlement.alike.filter((field) => answers[field] === undefined || settlement.settled[field] === answers[field]);
  const sameDay = read.sameDay ?? [];
  const notes = [
    alike.length > 0 && `Read the same both times: ${list(alike.map((f) => SAID_LABEL[f]!))}.`,
    ...told,
    settlement.differed.length > 0 && `The two readings differed on ${list(settlement.differed)}: check ${settlement.differed.length === 1 ? "it" : "them"} against the flyer above.`,
    settlement.unsure.length > 0 && `The flyer may be unclear about the ${list(settlement.unsure)}: check ${settlement.unsure.length === 1 ? "it" : "them"} against the flyer above.`,
    sameDay.length > 0 && `Already on the calendar that day: ${sameDay.map((t) => `“${t}”`).join(", ")}. Check this isn’t the same event.`,
    isPast(event) && "This day is in the past.",
    "Check the address against the flyer above.",
    "Saved as a draft: only admins see it until you publish it. Nobody is emailed.",
    "There is no Undo for this change.",
  ].filter((note): note is string => !!note);
  return { upload, settlement, answers, sameDay, event, notes };
}
