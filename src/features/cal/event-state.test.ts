import { describe, expect, it } from "vitest";
import { isOnline, kindClass, locationKind, mapSearchUrl, openingMonth, publicLocation, upcomingSpan, whereOf } from "./event-state";

describe("openingMonth", () => {
  const at = (startTime: string, timeZone = "America/New_York") => ({ startTime, timeZone });

  it("stays on this month with nothing ahead, or with an event still to come in it", () => {
    expect(openingMonth("2026-11")).toBe("2026-11");
    expect(openingMonth("2026-11", at("2026-11-29T23:00:00.000Z"))).toBe("2026-11");
  });

  it("moves to the next event's month when this one has nothing left, in the event's own zone", () => {
    expect(openingMonth("2026-11", at("2026-12-02T23:00:00.000Z"))).toBe("2026-12");
    expect(openingMonth("2026-11", at("2027-02-10T15:00:00.000Z"))).toBe("2027-02");
    // 1 Dec 03:00 UTC is still 30 Nov in New York.
    expect(openingMonth("2026-11", at("2026-12-01T03:00:00.000Z"))).toBe("2026-11");
  });
});

describe("locationKind", () => {
  it.each([
    ["Sunnyside Bakery, 41-10 Queens Blvd", "place"],
    ["Astoria Park", "place"],
    ["https://example.org/room", "url"],
    ["Zoom", "online"],
    ["Online", "online"],
    ["Google Meet", "online"],
    ["integrations:daily", "online"],
    ["www.zoom.us/j/123", "online"],
    ["Join at https://zoom.us/j/1", "online"],
    ["meet.google.com/abc-defg-hij", "online"],
    ["meet.google.com", "online"],
    ["St. Mark’s Place, corner of 2nd Ave", "place"],
    ["No.7 Restaurant, Fort Greene", "place"],
    ["Brooklyn Museum (brooklynmuseum.org)", "place"], // a venue that names its site is still a venue
    ["meet.google.com passcode 4321", "online"], // a call provider's host with a note is still a call
    ["whereby.com, room twc, code 4321", "online"],
    ["Join on meet.google.com.", "online"],
    ["Studio-meet.google.com passcode 1234", "online"], // a wrong "online" is harmless, a wrong "place" would publish the code
    ["twc.zoom.us, code 4321", "online"],
    ["The Daily Grind (daily.co.uk), 12 Main St", "place"], // a provider's name inside a longer host is not the provider
    ["Hall B, see webex.com.au-events for parking", "place"],
  ] as const)("%s is %s", (location, kind) => expect(locationKind(location)).toBe(kind));

  it("builds Google's documented map search, encoded", () => {
    expect(mapSearchUrl(" Café & Co, Astoria ")).toBe("https://www.google.com/maps/search/?api=1&query=Caf%C3%A9%20%26%20Co%2C%20Astoria");
  });
});

describe("kindClass (the month grid's chips and legend)", () => {
  it("gives the canvas's eight kinds the canvas's own accents, by their word, whatever the case", () => {
    const kinds: [string, number][] = [
      ["Zoom", 0], ["coffee", 1], ["Coffee Connection", 1], ["PANEL", 2], ["Winter market", 3], ["Meetup", 4], ["meet-up", 4],
      ["Workshop", 5], ["Incubator", 6], ["Happy hour", 7], ["happy-hour", 7],
    ];
    for (const [category, n] of kinds) expect(kindClass(category), category).toBe(`twc-kind twc-kind--${n}`);
    // The eight are eight different fields, so the legend can be told apart.
    expect(new Set(kinds.map(([c]) => kindClass(c))).size).toBe(8);
  });

  it("only a category the canvas doesn't know falls back to the hash, always the same field; none is stone", () => {
    expect(kindClass("Supper club")).toMatch(/^twc-kind twc-kind--[0-7]$/);
    expect(kindClass("Supper club")).toBe(kindClass("Supper club"));
    expect(kindClass("Marketing")).toBe("twc-kind twc-kind--6"); // its own hash: a word that only starts like a kind (market, 3) isn't one
    expect(kindClass(null)).toBe("twc-kind");
    expect(kindClass("")).toBe("twc-kind");
  });
});

describe("a call's link never leaves for the public", () => {
  it.each([
    ["Sunnyside Bakery, 41-10 Queens Blvd", "Sunnyside Bakery, 41-10 Queens Blvd"],
    ["https://zoom.us/j/0000000000?pwd=abc", "Online"],
    ["Join at https://zoom.us/j/1", "Online"],
    ["Zoom 123 456 7890", "Online"],
    ["meet.google.com/abc-defg-hij", "Online"],
    ["https://example.org/room", "Online"],
    ["integrations:daily", "Online"],
    ["Online", "Online"],
    ["Online · North Brooklyn members", "Online · North Brooklyn members"],
    ["Online · https://zoom.us/j/1", "Online"],
    ["meet.google.com passcode 4321", "Online"],
  ])("%s leaves as %s", (location, shown) => {
    expect(publicLocation(location)).toBe(shown);
    expect(publicLocation(shown)).toBe(shown); // and stays so when read again
  });

  it("keeps nothing as nothing, and a list shows no bare link at all", () => {
    expect(publicLocation(null)).toBeNull();
    expect(publicLocation("  ")).toBeNull();
    expect(whereOf("https://example.org/room")).toBeNull();
    expect(whereOf("https://zoom.us/j/1")).toBe("Online");
  });

  it("knows an online event from a place", () => {
    expect(isOnline("Online")).toBe(true);
    expect(isOnline("https://zoom.us/j/1")).toBe(true);
    expect(isOnline("Astoria Park")).toBe(false);
    expect(isOnline(null)).toBe(false);
  });
});

describe("upcomingSpan (the upcoming list's heading)", () => {
  const at = (startTime: string) => ({ startTime, timeZone: "America/New_York" });
  const dec = [at("2026-12-09T14:00:00.000Z"), at("2026-12-22T23:00:00.000Z")];

  it("names a month only when every upcoming event is listed and all are in it", () => {
    expect(upcomingSpan(dec, 2)).toEqual({ month: "2026-12", from: "2026-12", to: "2026-12", complete: true });
  });
  it("names none when the list runs into another month", () => {
    expect(upcomingSpan([...dec, at("2027-01-08T23:00:00.000Z")], 3)).toEqual({ from: "2026-12", to: "2027-01", complete: true });
  });
  it("names none while more are still to load, since they may be in a later month", () => {
    expect(upcomingSpan(dec, 14)).toEqual({ from: "2026-12", to: "2026-12", complete: false });
  });
  it("is nothing without events, and reads the month in the event's own zone", () => {
    expect(upcomingSpan([], 0)).toBeUndefined();
    expect(upcomingSpan([at("2027-01-01T03:00:00.000Z")], 1)?.month).toBe("2026-12");
  });
});
