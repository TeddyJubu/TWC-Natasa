// settleFlyer: two readings of a flyer become settled facts and plain questions. Every venue and address here is invented.
import { describe, expect, it } from "vitest";
import { checkReading, clock, flyerTimes, sameKey, settleFlyer, type Reading } from "./flyer";

/** A Monday noon in New York, 2026-12-28 (EST). */
const NOW = Date.parse("2026-12-28T17:00:00Z");
const reading = (over: Partial<Reading> = {}): Reading => ({
  title: "Rooftop Supper", weekday: "Saturday", month: 1, day: 9, year: null, start: "19:00", end: "21:30", online: false,
  place: "The Test Loft", address: "12 Example St, Brooklyn", members_only: false, problems: [], details: null, ...over,
});
const settle = (a: Partial<Reading> = {}, b: Partial<Reading> = {}, now = NOW) => settleFlyer([reading(a), reading(b)], now);
const fields = (s: ReturnType<typeof settle>) => s.open.map((q) => q.field);

describe("two readings that agree", () => {
  it("settle every fact and ask nothing", () => {
    const s = settle();
    expect(s.open).toEqual([]);
    expect(s.settled).toEqual({ title: "Rooftop Supper", date: "2027-01-09", start: "19:00", end: "21:30", online: false, place: "The Test Loft", address: "12 Example St, Brooklyn" });
    expect(s.alike).toEqual(expect.arrayContaining(["title", "date", "start", "end", "online", "place", "address"]));
    expect(s.differed).toEqual([]);
  });

  it("agree through case, spacing, punctuation, accents and street words, never a digit", () => {
    expect(settle({ title: "Rooftop Supper" }, { title: "ROOFTOP  supper!" }).settled.title).toBe("Rooftop Supper");
    expect(settle({ place: "Café Test" }, { place: "cafe test" }).open).toEqual([]);
    expect(settle({ address: "12 Example St" }, { address: "12 Example Street" }).open).toEqual([]);
    expect(settle({ address: "40 N 5th Ave" }, { address: "40 North 5th Avenue" }).open).toEqual([]);
    expect(sameKey("87 Test St")).not.toBe(sameKey("67 Test St"));
    expect(fields(settle({ address: "87 Test St" }, { address: "67 Test St" }))).toEqual(["address"]);
  });
});

describe("two readings that differ", () => {
  it("ask about a street number one reading dropped, naming both", () => {
    const s = settle({ address: "87" }, { address: "67 Test St" });
    expect(s.settled.address).toBeUndefined();
    expect(s.open).toEqual([{ field: "address", ask: "The two readings of the flyer disagree about the address: 87 or 67 Test St. Which is right?" }]);
    expect(s.differed).toContain("address");
  });

  it("treat a value against nothing as a difference, for an address as for any fact", () => {
    expect(settle({ address: null }, {}).open[0]).toMatchObject({ field: "address", ask: expect.stringMatching(/12 Example St, Brooklyn in one and nothing in the other/) });
    expect(fields(settle({ title: null }, {}))).toEqual(["title"]);
    expect(fields(settle({ start: "19:00" }, { start: "19:30" }))).toEqual(["start"]);
    expect(fields(settle({ month: 1, day: 9 }, { month: 1, day: 16 }))).toEqual(["date"]);
  });

  it("ask when one reading has the year and the other has none", () => {
    expect(fields(settle({ year: 2027 }, { year: null }))).toEqual(["date"]);
  });

  it("ask for a fact both readings leave out, always for the title, date, start and end", () => {
    const s = settle({ title: null, month: null, day: null, weekday: null, start: null, end: null }, { title: null, month: null, day: null, weekday: null, start: null, end: null });
    expect(s.open.map((q) => q.ask)).toEqual([
      "The flyer prints no name for the event. What is it called?",
      "The date isn’t printed on the flyer. What day is it?",
      "The start time isn’t printed on the flyer. What time does it start?",
      "No end time is printed on the flyer. What time does it end?",
    ]);
    expect(s.said).toMatchObject({ title: null, date: null, start: null, end: null });
  });

  it("need one of the venue and the address, not both", () => {
    expect(settle({ place: null, address: "12 Example St" }, { place: null, address: "12 Example St" }).open).toEqual([]);
    expect(settle({ place: "The Test Loft", address: null }, { place: "The Test Loft", address: null }).open).toEqual([]);
    const none = settle({ place: null, address: null }, { place: null, address: null });
    expect(none.open).toEqual([{ field: "place", ask: "No venue or address is printed on the flyer. Is it online (a Zoom or live call), or in person? If in person, where?" }]);
  });

  it("need no venue for a call, and ask when the readings disagree whether it is one", () => {
    expect(settle({ online: true, place: null, address: null }, { online: true, place: null, address: null }).open).toEqual([]);
    expect(fields(settle({ online: true }, { online: false }))).toEqual(["online"]);
  });

  it("ask about members-only only where the readings disagree", () => {
    expect(settle({ members_only: true }, { members_only: true }).membersOnly).toBe(true);
    expect(fields(settle({ members_only: true }, {}))).toEqual(["access"]);
  });
});

describe("the date", () => {
  it("uses a printed year", () => {
    expect(settle({ year: 2027, weekday: "Saturday" }, { year: 2027 }).settled.date).toBe("2027-01-09");
  });

  it("is the next date on or after today in New York, over New Year", () => {
    expect(settle().settled.date).toBe("2027-01-09");
    // Today itself counts (03:00 UTC on the 10th is still the evening of the 9th in New York); the day after it is next year's.
    expect(settle({}, {}, Date.parse("2027-01-10T03:00:00Z")).settled.date).toBe("2027-01-09");
    expect(settle({ weekday: null }, { weekday: null }, Date.parse("2027-01-10T15:00:00Z")).settled.date).toBe("2028-01-09");
  });

  it("asks when the weekday does not fit, saying both, and that it may be for a past date", () => {
    const s = settle({ weekday: "Sunday" }, { weekday: "Sunday" });
    expect(s.settled.date).toBeUndefined();
    expect(s.open).toEqual([{ field: "date", ask: "The flyer says Sunday, January 9; January 9, 2027 is a Saturday. Which is right?" }]);
    expect(s.datedAs).toBe("2027-01-09");
    // January 9, 2026 was a Friday: a flyer that says Friday may be a year old.
    const old = settle({ weekday: "Friday" }, { weekday: "Fri" });
    expect(old.open[0]!.ask).toBe("The flyer says Friday, January 9; January 9, 2027 is a Saturday. January 9, 2026 was a Friday, so the flyer may be for a past date. Which is right?");
  });

  it("asks when the two readings give different weekdays for one date", () => {
    expect(settle({ weekday: "Saturday" }, { weekday: "Sunday" }).open[0]).toMatchObject({ field: "date", ask: expect.stringMatching(/weekday of January 9, with no year: Saturday or Sunday/) });
  });

  it("asks about a printed date that has passed", () => {
    const s = settle({ year: 2026, month: 12, day: 5, weekday: "Saturday" }, { year: 2026, month: 12, day: 5 });
    expect(s.open).toEqual([{ field: "date", ask: "Saturday, December 5, 2026 has already passed. Is that the right date?" }]);
  });

  it("asks about February 29: with no year, in a year without one, and settles it in a leap year", () => {
    expect(settle({ month: 2, day: 29, weekday: null }, { month: 2, day: 29, weekday: null }).open[0]!.ask).toBe("The flyer prints February 29 with no year. Which year is it?");
    expect(settle({ month: 2, day: 29, year: 2027, weekday: null }, { month: 2, day: 29, year: 2027, weekday: null }).open[0]!.ask).toBe("February 29, 2027 isn’t a real date. What day is it?");
    expect(settle({ month: 2, day: 29, year: 2028, weekday: "Tuesday" }, { month: 2, day: 29, year: 2028, weekday: "Tuesday" }).settled.date).toBe("2028-02-29");
  });

  it("refuses a reading with an impossible month, day or time", () => {
    for (const bad of [{ month: 13 }, { month: 2, day: 30 }, { month: 4, day: 31 }, { day: 0 }, { start: "25:00" }, { end: "9:5" }, { year: 1999 }]) {
      expect(checkReading({ ...reading(), ...bad }), JSON.stringify(bad)).toBeNull();
    }
    expect(checkReading({ ...reading(), extra: 1 })).toBeNull();
    expect(checkReading({ ...reading(), title: "x".repeat(201) })).toBeNull();
    // `problems` are objects of an `about` from the list and a `text`, nothing more: the old plain strings are not a reading.
    for (const problems of [["a plain string"], [{ about: "dates", text: "x" }], [{ about: "date" }], [{ text: "x" }], [{ about: "date", text: "x", more: 1 }], [{ about: "date", text: "bad\u0000" }]]) {
      expect(checkReading({ ...reading(), problems }), JSON.stringify(problems)).toBeNull();
    }
    expect(checkReading({ ...reading(), problems: [{ about: "other", text: " Spaced   out " }] })!.problems).toEqual([{ about: "other", text: " Spaced   out " }]);
    expect(checkReading(reading())).toEqual(reading());
  });
});

describe("the times", () => {
  it("are New York's, with the clock change on the right day", () => {
    // Winter (EST, UTC-5) and summer (EDT, UTC-4), either side of 2027-03-14.
    expect(flyerTimes("2027-03-13", "19:00", "21:00")).toEqual({ startTime: "2027-03-14T00:00:00.000Z", endTime: "2027-03-14T02:00:00.000Z", endsNextDay: false });
    expect(flyerTimes("2027-03-15", "19:00", "21:00")).toEqual({ startTime: "2027-03-15T23:00:00.000Z", endTime: "2027-03-16T01:00:00.000Z", endsNextDay: false });
  });

  it("run past midnight when that makes the event 12 hours or shorter", () => {
    expect(flyerTimes("2027-01-09", "21:00", "01:00")).toEqual({ startTime: "2027-01-10T02:00:00.000Z", endTime: "2027-01-10T06:00:00.000Z", endsNextDay: true });
    expect(flyerTimes("2027-01-09", "18:00", "06:00")).toMatchObject({ endsNextDay: true });
    const s = settle({ start: "21:00", end: "01:00" }, { start: "21:00", end: "01:00" });
    expect(s.open).toEqual([]);
  });

  it("ask when an end before the start would be longer than 12 hours, or equals it", () => {
    expect(flyerTimes("2027-01-09", "10:00", "09:00")).toEqual({ ask: "The flyer’s end, 9:00 AM, is not after its start, 10:00 AM. That is too long to be the next morning: what time does it end?" });
    expect(flyerTimes("2027-01-09", "19:00", "19:00")).toHaveProperty("ask");
    expect(fields(settle({ start: "10:00", end: "09:00" }, { start: "10:00", end: "09:00" }))).toEqual(["end"]);
  });

  it("count real hours across a clock change, and refuse a time the clocks skip", () => {
    // 2027-11-06 20:00 to 08:00 is 12 hours on the wall but 13 in fact: the night has an extra hour.
    expect(flyerTimes("2027-11-06", "20:00", "08:00")).toHaveProperty("ask");
    // The night the clocks go forward (2027-03-14) is an hour short: 20:00 to 08:00 is 11 hours.
    expect(flyerTimes("2027-03-13", "20:00", "08:00")).toMatchObject({ endsNextDay: true });
    expect(flyerTimes("2027-03-14", "02:30", "04:00")).toEqual({ ask: "2:30 AM doesn’t exist on Sunday, March 14, 2027: the clocks skip it. What time does it start?" });
  });

  it("show as a clock", () => {
    expect([clock("00:05"), clock("12:00"), clock("19:30")]).toEqual(["12:05 AM", "12:00 PM", "7:30 PM"]);
  });
});

const say = (about: "title" | "date" | "time" | "place" | "other", text: string) => ({ about, text });

describe("what a reading was unsure of", () => {
  it("never asks about an oddity that is no question for the admin (\"other\"), only about the title, date, time or place", () => {
    const s = settle({ problems: [say("other", "The club’s name is spelled two ways."), say("other", "No year is printed.")] }, { problems: [say("other", "The club’s name is spelled two ways.")] });
    expect(s.open).toEqual([]);
    expect(s.unsure).toEqual([]);
  });

  it("is asked on its own field even where both readings agree on the value, giving that value and the words", () => {
    const s = settle({ problems: [say("date", "Two dates are printed.")] });
    expect(s.settled.date).toBe("2027-01-09");
    expect(s.open).toEqual([{ field: "date", ask: "The two readings of the flyer agree the date is Saturday, January 9, 2027, but the flyer may be unclear: Two dates are printed. Is that right?" }]);
    expect(s.unsure).toEqual(["date"]);
    expect(settle({ problems: [say("title", "The title is cut off.")] }).open[0]).toMatchObject({ field: "title", ask: expect.stringContaining("agree the event’s name is “Rooftop Supper”") });
    expect(settle({ problems: [say("time", "The end time is blurred.")] }).open[0]).toMatchObject({ field: "start", ask: expect.stringContaining("agree the time is 7:00 PM to 9:30 PM") });
    expect(settle({ problems: [say("place", "The street number is small.")] }).open[0]).toMatchObject({ field: "place", ask: expect.stringContaining("agree the place is The Test Loft, 12 Example St, Brooklyn") });
  });

  it("is one question per field: a missing or differing value and its problems are said together", () => {
    const s = settle({ end: null, problems: [say("time", "The end time is blurred.")] }, { end: null });
    expect(s.open).toEqual([{ field: "end", ask: "No end time is printed on the flyer. What time does it end? The flyer may also be unclear about the time: The end time is blurred." }]);
    const d = settle({ address: "87 Test St", problems: [say("place", "The address is small.")] }, { address: "67 Test St", problems: [say("place", "the address is small")] });
    expect(d.open).toHaveLength(1);
    expect(d.open[0]).toMatchObject({ field: "address", ask: expect.stringMatching(/87 Test St or 67 Test St\. Which is right\? The flyer may also be unclear about the place: The address is small\.$/) });
    const two = settle({ title: null, problems: [say("title", "Cut off.")] }, { title: null, problems: [say("date", "Blurred.")] });
    expect(two.open.map((q) => q.field)).toEqual(["title", "date"]);
  });

  it("says near-identical problems from the two readings once, and caps them", () => {
    const s = settle({ problems: [say("date", "The date is blurred."), say("date", "Two dates are printed.")] }, { problems: [say("date", "the date is blurred"), say("date", "The date is blurred, I think")] });
    expect(s.open).toHaveLength(1);
    expect(s.open[0]!.ask.match(/blurred/gi)).toHaveLength(1);
    expect(s.open[0]!.ask).toContain("Two dates are printed");
    const many = settle({ problems: Array.from({ length: 12 }, (_, n) => say("date", `Problem number ${n} is unclear`)) });
    expect(many.open).toHaveLength(1);
    expect(many.open[0]!.ask.split(";")).toHaveLength(6);
  });

  it("asks whether it is online when a reading said not online and no place is printed", () => {
    const s = settle({ place: null, address: null, online: false }, { place: null, address: null, online: false });
    expect(s.open).toEqual([{ field: "place", ask: expect.stringMatching(/Is it online \(a Zoom or live call\), or in person\? If in person, where\?$/) }]);
    const withProblem = settle({ place: null, address: null, problems: [say("place", "Only “live meeting” is printed.")] }, { place: null, address: null });
    expect(withProblem.open).toHaveLength(1);
    expect(withProblem.open[0]!.ask).toMatch(/online.*live meeting/s);
  });
});

describe("the printed details", () => {
  it("are the fuller reading's, and a difference in them is noted, not asked", () => {
    const s = settle({ details: "RSVP by Friday" }, { details: "RSVP by Friday. Bring a dish." });
    expect(s.details).toBe("RSVP by Friday. Bring a dish.");
    expect(s.differed).toContain("printed details");
    expect(s.open).toEqual([]);
  });
});
