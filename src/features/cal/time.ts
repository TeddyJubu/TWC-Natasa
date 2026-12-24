// Dates for the calendar: always through Intl with the event's own time zone, so a day never shifts with the viewer.

type Zoned = { iso: string; timeZone: string; locale?: string };

// None of these helpers throws (audit A-43): a date that isn't one gives "" (or [] for a grid), a locale Intl refuses
// is read as the browser's, and a zone it refuses as UTC, so a bad value from an address or Cal never ends a page.
/** Intl's formatter: the default locale where it refuses the locale, then UTC where it refuses the zone. */
function formatter(locale: string | undefined, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  for (const [l, o] of [[locale, options], [undefined, options], [undefined, { ...options, timeZone: "UTC" }]] as const) {
    try {
      return new Intl.DateTimeFormat(l, o);
    } catch {
      continue;
    }
  }
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
}
const realDate = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};
/** An instant, or null: a date Date.parse would roll over (Feb 30 into March) isn't one. */
const instant = (iso: string): number | null => {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return day && !realDate(+day[1], +day[2], +day[3]) ? null : ms;
};

// Machine-readable parts: Gregorian with Latin digits, whatever locale a fallback lands on.
const parts = (ms: number, timeZone: string) => {
  const out = formatter("en-US", {
    calendar: "gregory", numberingSystem: "latn", timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(ms);
  return Object.fromEntries(out.map((p) => [p.type, p.value])) as Record<"year" | "month" | "day" | "hour" | "minute" | "second", string>;
};

/** The calendar day an instant falls on in `timeZone`, as YYYY-MM-DD ("" for a date that isn't one). */
export function dayKey(iso: string, timeZone: string): string {
  const ms = instant(iso);
  if (ms === null) return "";
  const p = parts(ms, timeZone);
  return `${p.year}-${p.month}-${p.day}`;
}
export const monthKey = (iso: string, timeZone: string) => dayKey(iso, timeZone).slice(0, 7);

const wallMs = (ms: number, timeZone: string) => {
  const p = parts(ms, timeZone);
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
};

/** A `datetime-local` value read in `timeZone`, as a UTC ISO string; null if malformed. */
export function wallToIso(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local);
  if (!m || !realDate(+m[1], +m[2], +m[3]) || +m[4] > 23 || +m[5] > 59 || +(m[6] ?? 0) > 59) return null;
  const target = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  let t = target - (wallMs(target, timeZone) - target);
  t += target - wallMs(t, timeZone); // a second pass settles a guess that landed across a DST change
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
/** The inverse, for a `datetime-local` default ("" for a date that isn't one). */
export const isoToWall = (iso: string, timeZone: string) => {
  const ms = instant(iso);
  return ms === null ? "" : new Date(wallMs(ms, timeZone)).toISOString().slice(0, 16);
};

export const formatDay = ({ iso, timeZone, locale }: Zoned) => {
  const ms = instant(iso);
  return ms === null ? "" : formatter(locale, { timeZone, weekday: "short", month: "short", day: "numeric", year: "numeric" }).format(ms);
};
export const formatTime = ({ iso, timeZone, locale }: Zoned) => {
  const ms = instant(iso);
  return ms === null ? "" : formatter(locale, { timeZone, hour: "numeric", minute: "2-digit" }).format(ms);
};
/** "EST", "GMT+1": the short label for this zone at this instant. */
export function zoneLabel({ iso, timeZone, locale }: Zoned) {
  const ms = instant(iso);
  if (ms === null) return timeZone;
  const part = formatter(locale, { timeZone, timeZoneName: "short" }).formatToParts(ms).find((p) => p.type === "timeZoneName");
  return part?.value ?? timeZone;
}

/** "Sat, Nov 28, 2026 · 6:00 – 8:00 PM EST", with the end's date when it runs past midnight, and each end's own zone when the clocks change between them. */
export function formatRange(start: string, end: string, timeZone: string, locale?: string) {
  const sameDay = dayKey(start, timeZone) === dayKey(end, timeZone);
  const from = `${formatDay({ iso: start, timeZone, locale })} · ${formatTime({ iso: start, timeZone, locale })}`;
  const to = sameDay ? formatTime({ iso: end, timeZone, locale }) : `${formatDay({ iso: end, timeZone, locale })} · ${formatTime({ iso: end, timeZone, locale })}`;
  const [zone, endZone] = [zoneLabel({ iso: start, timeZone, locale }), zoneLabel({ iso: end, timeZone, locale })];
  return zone === endZone ? `${from} – ${to} ${zone}` : `${from} ${zone} – ${to} ${endZone}`;
}

/** The same in two parts, for the event page's cover: "Monday, January 25, 2027", then "6:00 PM – 7:30 PM EST". */
export function longRange(start: string, end: string, timeZone: string, locale?: string): { day: string; hours: string } {
  const ms = instant(start);
  if (ms === null) return { day: "", hours: "" };
  const day = formatter(locale, { timeZone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(ms);
  return { day, hours: formatRange(start, end, timeZone, locale).split(" · ").slice(1).join(" · ") };
}

/** 0 = Sunday … 6 = Saturday: the first day of the week in this locale (Sunday where the browser can't say). */
export function firstWeekday(locale?: string): number {
  try {
    const loc = new Intl.Locale(locale ?? new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number };
    };
    const first = loc.getWeekInfo?.().firstDay ?? loc.weekInfo?.firstDay;
    return first === undefined ? 0 : first % 7;
  } catch {
    return 0;
  }
}

/** The YYYY-MM-DD cells of a month grid (whole weeks), starting on `weekStart`. */
export function monthCells(month: string, weekStart: number): string[] {
  if (!isMonth(month)) return [];
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const count = Math.ceil((lead + days) / 7) * 7;
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1, 1 - lead + i)).toISOString().slice(0, 10));
}
/** The month `by` months on; a value that isn't a month comes back as it was. */
export function shiftMonth(month: string, by: number): string {
  if (!isMonth(month) || !Number.isInteger(by)) return month;
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}
export const isMonth = (value: unknown): value is string => typeof value === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(value);

/** Every IANA zone the browser knows, with the given one first when it isn't listed. */
export function timeZones(current?: string): string[] {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : ["America/New_York", "UTC"];
  return current && !all.includes(current) ? [current, ...all] : all;
}
export const browserTimeZone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";

type CalendarEntry = { uid: string; title: string; description?: string | null; location?: string | null; startTime: string; endTime: string; url?: string; cancelled?: boolean };

const icsDate = (iso: string) => {
  const ms = instant(iso);
  return ms === null ? "" : new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
};
const icsText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
/** RFC 5545 folds lines at 75 octets; a code point is never split. */
function fold(line: string) {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let current = "";
  for (const ch of line) {
    if (bytes.encode(current + ch).length > (out.length ? 74 : 75)) {
      out.push(current);
      current = ch;
    } else current += ch;
  }
  out.push(current);
  return out.join("\r\n ");
}

/**
 * The one ICS writer: the single-event download (buildIcs) and the members' feed (/api/calendar/<token>.ics). A
 * cancelled event stays in, marked STATUS:CANCELLED with "Cancelled: " before its title, since not every app shows the status.
 * An entry whose start or end isn't a date is left out, never written with an empty DTSTART.
 */
export function buildCalendar(entries: CalendarEntry[], { name, now = new Date() }: { name?: string; now?: Date } = {}): string {
  const stamp = icsDate(now.toISOString());
  const valid = entries.filter((entry) => instant(entry.startTime) !== null && instant(entry.endTime) !== null);
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//The Women's Collective//Gatherings//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    ...(name ? [`X-WR-CALNAME:${icsText(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"] : []),
    ...valid.flatMap((entry) => [
      "BEGIN:VEVENT", `UID:${entry.uid}@thewomenscollective.club`, `DTSTAMP:${stamp}`,
      `DTSTART:${icsDate(entry.startTime)}`, `DTEND:${icsDate(entry.endTime)}`, `SUMMARY:${icsText(entry.cancelled ? `Cancelled: ${entry.title}` : entry.title)}`,
      ...(entry.cancelled ? ["STATUS:CANCELLED"] : []),
      ...(entry.description ? [`DESCRIPTION:${icsText(entry.description)}`] : []),
      ...(entry.location ? [`LOCATION:${icsText(entry.location)}`] : []),
      ...(entry.url ? [`URL:${entry.url}`] : []),
      "END:VEVENT",
    ]),
    // RFC 5545 wants at least one component: with no events (a healthy, empty feed) a UTC time zone stands in.
    ...(valid.length ? [] : ["BEGIN:VTIMEZONE", "TZID:UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE"]),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

export const buildIcs = (entry: CalendarEntry, now = new Date()): string => buildCalendar([entry], { now });

export function googleCalendarUrl(entry: CalendarEntry): string {
  const params = new URLSearchParams({ action: "TEMPLATE", text: entry.title });
  const [start, end] = [icsDate(entry.startTime), icsDate(entry.endTime)];
  if (start && end) params.set("dates", `${start}/${end}`);
  if (entry.description) params.set("details", entry.description.slice(0, 1200));
  if (entry.location) params.set("location", entry.location);
  return `https://calendar.google.com/calendar/render?${params}`;
}
