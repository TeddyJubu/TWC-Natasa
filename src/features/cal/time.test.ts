// The date helpers never throw (audit A-43): a bad month from an address, or a bad time or zone from Cal, gives an
// empty value instead of ending the page.
import { describe, expect, it } from "vitest";
import { buildIcs, dayKey, formatDay, formatRange, formatTime, isoToWall, monthCells, monthKey, shiftMonth, zoneLabel } from "./time";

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

  it("an event with a bad time still makes a calendar file", () => {
    expect(() => buildIcs({ uid: "e1", title: "Supper", startTime: "abc", endTime: "abc" })).not.toThrow();
  });
});
