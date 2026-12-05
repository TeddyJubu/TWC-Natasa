// The date helpers never throw (audit A-43): a bad month from an address, or a bad time or zone from Cal, gives an
// empty value instead of ending the page.
import { describe, expect, it } from "vitest";
import { buildCalendar, buildIcs, dayKey, formatDay, formatRange, formatTime, googleCalendarUrl, isoToWall, monthCells, monthKey, shiftMonth, wallToIso, zoneLabel } from "./time";

describe("the date helpers, given values that aren't dates", () => {
  it("a month that isn't one gives an empty grid and comes back unshifted", () => {
    for (const month of ["abc", "2027-13", "", "2027-1"]) {
      expect(monthCells(month, 0)).toEqual([]);
      expect(shiftMonth(month, 1)).toBe(month);
    }
    expect(shiftMonth("2027-12", 1)).toBe("2028-01");
    expect(monthCells("2027-02", 1)).toHaveLength(28);
  });

  it("a time that isn't one gives empty text", () => {
    for (const iso of ["abc", ""]) {
      expect(dayKey(iso, "UTC")).toBe("");
      expect(monthKey(iso, "UTC")).toBe("");
      expect(formatDay({ iso, timeZone: "UTC" })).toBe("");
      expect(formatTime({ iso, timeZone: "UTC" })).toBe("");
      expect(zoneLabel({ iso, timeZone: "UTC" })).toBe("UTC");
      expect(isoToWall(iso, "UTC")).toBe("");
      expect(() => formatRange(iso, iso, "UTC")).not.toThrow();
    }
  });

  it("a zone Intl doesn't know is read as UTC", () => {
    const iso = "2027-01-15T23:30:00.000Z";
    expect(dayKey(iso, "Not/AZone")).toBe("2027-01-15");
    expect(formatTime({ iso, timeZone: "Not/AZone", locale: "en-US" })).toMatch(/11:30/);
    expect(() => formatRange(iso, iso, "Not/AZone")).not.toThrow();
  });

  it("a locale Intl refuses keeps the event's own zone", () => {
    const iso = "2027-01-15T23:30:00.000Z";
    const dhaka = formatTime({ iso, timeZone: "Asia/Dhaka" });
    expect(formatTime({ iso, timeZone: "Asia/Dhaka", locale: "en_US" })).toBe(dhaka);
    expect(dhaka).not.toBe(formatTime({ iso, timeZone: "UTC" }));
    expect(formatDay({ iso, timeZone: "Asia/Dhaka", locale: "en_US" })).toBe(formatDay({ iso, timeZone: "Asia/Dhaka" }));
    expect(() => zoneLabel({ iso, timeZone: "Asia/Dhaka", locale: "en_US" })).not.toThrow();
  });

  it("a date that would roll over isn't one", () => {
    expect(dayKey("2027-02-30T10:00:00Z", "UTC")).toBe("");
    expect(wallToIso("2027-02-30T10:00", "UTC")).toBeNull();
    expect(wallToIso("2027-13-01T10:00", "UTC")).toBeNull();
    expect(wallToIso("2027-01-01T24:00", "UTC")).toBeNull();
    expect(wallToIso("2027-01-01T10:60", "UTC")).toBeNull();
    expect(wallToIso("2027-01-01T10:00:61", "UTC")).toBeNull();
    expect(wallToIso("2027-02-28T10:00", "UTC")).toBe("2027-02-28T10:00:00.000Z");
  });

  it("an event with a bad time is left out of a calendar file and a Google link gets no dates", () => {
    const bad = { uid: "e1", title: "Supper", startTime: "abc", endTime: "abc" };
    const ics = buildIcs(bad);
    expect(ics).toMatch(/^BEGIN:VCALENDAR/);
    expect(ics).toContain("END:VCALENDAR");
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics).not.toMatch(/DTSTART:\r\n/);
    const good = { uid: "e2", title: "Brunch", startTime: "2027-01-15T10:00:00Z", endTime: "2027-01-15T12:00:00Z" };
    const feed = buildCalendar([bad, { ...good, endTime: "2027-02-30T12:00:00Z" }, good]);
    expect(feed.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(feed).toContain("UID:e2@");
    expect(feed).toContain("DTSTART:20270115T100000Z");
    expect(new URL(googleCalendarUrl(bad)).searchParams.has("dates")).toBe(false);
    expect(new URL(googleCalendarUrl(good)).searchParams.get("dates")).toBe("20270115T100000Z/20270115T120000Z");
  });
});
