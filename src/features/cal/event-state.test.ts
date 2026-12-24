import { describe, expect, it } from "vitest";
import { placeName } from "@/app/canvas/program";
import { gatheringsLd } from "@/features/events/structured-data";
import { linkIn } from "./link-in";
import type { CalEvent } from "./types";
import { byEventDay, CANVAS_KINDS, comesOnline, placeText, isOnline, KIND_COLOURS, KIND_EXTRAS, kindClass, kindClasses, locationKind, mapSearchUrl, openingMonth, publicLocation, sharesNeutral, upcomingSpan, whereOf } from "./event-state";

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

describe("kindClasses (the month grid's chips, legend and day list)", () => {
  const EIGHT = ["Zoom", "Coffee", "Panel", "Market", "Meetup", "Workshop", "Incubator", "Happy hour"];
  const NEUTRAL = "twc-kind";
  const numberOf = (cls: string) => (cls === NEUTRAL ? null : Number(/^twc-kind twc-kind--(\d+)$/.exec(cls)![1]));
  // Names nobody has seen: a seeded generator, so a failure repeats.
  const generated = (count: number, seed: number) => {
    let x = seed;
    const next = () => (x = (x * 1103515245 + 12345) >>> 0);
    return Array.from({ length: count }, (_, i) => `${String.fromCharCode(65 + (next() % 26))}${next().toString(36)} ${i}`);
  };
  /** The rule itself: a colour means one category, only stone is shared, and stone is used only once the colours are out. */
  const holds = (categories: string[]) => {
    const classes = kindClasses(categories);
    expect([...classes.keys()].sort()).toEqual([...new Set(categories)].sort());
    const coloured = [...classes.values()].filter((c) => c !== NEUTRAL);
    expect(new Set(coloured).size, "no two categories share a colour").toBe(coloured.length);
    for (const c of coloured) expect(numberOf(c)).toBeLessThan(KIND_COLOURS);
    expect(coloured.length, "stone only once every colour is taken").toBe(Math.min(classes.size, KIND_COLOURS));
    return classes;
  };

  it("has thirteen colours: the canvas's eight kinds and five more", () => {
    expect(CANVAS_KINDS).toHaveLength(8);
    expect(KIND_EXTRAS).toBe(5);
    expect(KIND_COLOURS).toBe(13);
  });

  it("gives the canvas's eight kinds the canvas's own accents, by their word, whatever the case", () => {
    const kinds: [string, number][] = [
      ["Zoom", 0], ["coffee", 1], ["Coffee Connection", 1], ["PANEL", 2], ["Winter market", 3], ["Meetup", 4], ["meet-up", 4],
      ["Workshop", 5], ["Incubator", 6], ["Happy hour", 7], ["happy-hour", 7],
    ];
    for (const [category, n] of kinds) expect(kindClass(category, kindClasses([category, "Supper club", "Headshots"])), category).toBe(`twc-kind twc-kind--${n}`);
    // The eight are eight different fields, so the legend can be told apart.
    const all = kindClasses(EIGHT);
    expect(EIGHT.map((c) => numberOf(all.get(c)!))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("the eight keep their colours whatever else is in the list", () => {
    for (const extra of [[], ["Supper club"], generated(4, 1), generated(40, 2)]) {
      const classes = holds([...extra, ...EIGHT]);
      expect(EIGHT.map((c) => numberOf(classes.get(c)!))).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    }
  });

  it("a category outside the eight takes a colour no other category in the list has: the five extras, in sorted order", () => {
    const classes = holds([...EIGHT, "Walk", "Supper club", "Headshots", "Book club"]);
    expect(["Book club", "Headshots", "Supper club", "Walk"].map((c) => numberOf(classes.get(c)!))).toEqual([8, 9, 10, 11]);
    // The old hash put Supper club and Happy hour, and Headshots, Walk and Coffee, on one colour each.
    expect(classes.get("Supper club")).not.toBe(classes.get("Happy hour"));
    expect(new Set(["Headshots", "Walk", "Coffee"].map((c) => classes.get(c))).size).toBe(3);
  });

  it("a word that only starts like a kind isn't one", () => {
    const classes = kindClasses(["Market", "Marketing"]);
    expect(numberOf(classes.get("Market")!)).toBe(3);
    expect(numberOf(classes.get("Marketing")!)).toBe(8);
  });

  it("is the same whatever order the list arrives in, and for the same list every time", () => {
    const list = [...EIGHT, ...generated(9, 3)];
    expect([...kindClasses([...list].reverse())].sort()).toEqual([...kindClasses(list)].sort());
    expect(kindClasses(list)).toEqual(kindClasses(list));
  });

  it("without the eight, unknown categories take the extras first and then the kinds' colours nobody is using", () => {
    const names = generated(13, 4);
    const classes = holds(names);
    expect([...names].sort().map((c) => numberOf(classes.get(c)!))).toEqual([8, 9, 10, 11, 12, 0, 1, 2, 3, 4, 5, 6, 7]);
    // With only some of the eight: their colours stay theirs, the rest are free.
    const some = holds(["Coffee", "Zoom", ...generated(11, 5)]);
    expect([numberOf(some.get("Zoom")!), numberOf(some.get("Coffee")!)]).toEqual([0, 1]);
  });

  it("past the thirteenth category the rest share stone, and only stone is shared", () => {
    for (const [count, seed, eight] of [[6, 6, true], [20, 7, true], [14, 8, false], [60, 9, false]] as const) {
      const names = generated(count, seed);
      const classes = holds([...(eight ? EIGHT : []), ...names]);
      const sorted = [...names].sort();
      const room = KIND_COLOURS - (eight ? EIGHT.length : 0);
      for (const [i, name] of sorted.entries()) {
        expect(classes.get(name) === NEUTRAL, name).toBe(i >= room);
        expect(sharesNeutral(name, classes)).toBe(i >= room);
      }
    }
  });

  it("two categories that name the same canvas kind don't share its colour: the first keeps it", () => {
    const classes = holds(["Coffee Connection", "Coffee", "Zoom coffee"]);
    expect(numberOf(classes.get("Coffee")!)).toBe(1);
    expect(numberOf(classes.get("Coffee Connection")!)).toBe(8);
    expect(numberOf(classes.get("Zoom coffee")!)).toBe(0);
  });

  it("stone for no category, or one the list doesn't hold; blanks and repeats are one category", () => {
    const classes = kindClasses(["Coffee", " Coffee ", "", null, undefined, "Walk"]);
    expect([...classes.keys()]).toEqual(["Coffee", "Walk"]);
    expect(kindClass(" Coffee", classes)).toBe("twc-kind twc-kind--1");
    for (const none of [null, undefined, "", "Never listed"]) expect(kindClass(none, classes)).toBe(NEUTRAL);
    expect(sharesNeutral(null, classes)).toBe(false);
    expect(sharesNeutral("Never listed", classes)).toBe(true);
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

describe("byEventDay (the month grid)", () => {
  const over = (startTime: string, endTime: string) => [...byEventDay([{ startTime, endTime, timeZone: "America/New_York" }]).keys()];
  it("puts an event of several days under each of them, across a month's end", () => {
    expect(over("2027-01-30T14:00:00.000Z", "2027-02-01T20:00:00.000Z")).toEqual(["2027-01-30", "2027-01-31", "2027-02-01"]);
  });
  it("leaves an evening that runs past midnight on its own day", () => {
    expect(over("2027-01-30T01:00:00.000Z", "2027-01-30T07:00:00.000Z")).toEqual(["2027-01-29"]);
  });
  it("draws an event with a broken end on its first day, and one with a wrong year only so far", () => {
    expect(over("2027-01-30T14:00:00.000Z", "nonsense")).toEqual(["2027-01-30"]);
    expect(over("2027-01-30T14:00:00.000Z", "2099-01-30T14:00:00.000Z")).toHaveLength(62);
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

describe("a stored mode decides, never the text (audit A-35, task E-9: C's samples)", () => {
  const VENUES = ["Brooklyn Workshop, 12 Main St (also on Zoom)", "The Virtual Lounge, 5 Bedford Ave", "Zoom Bar, 99 Wythe Ave", "Livestream from 12 Main St"];
  const at = (location: string, mode: CalEvent["mode"]): CalEvent => ({
    uid: "e", slug: "e", title: "Supper", description: null, category: null, coverImageUrl: null, startTime: "2027-01-01T18:00:00Z",
    endTime: "2027-01-01T20:00:00Z", timeZone: "America/New_York", location, capacity: null, status: "SCHEDULED",
    host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], mode,
  });

  it("a venue in person is its address in every list, wherever its words point; the guess alone would call it online", () => {
    for (const venue of VENUES) {
      expect(whereOf(venue)).toBe("Online");
      expect(placeText(at(venue, "in_person"))).toBe(venue);
      expect(comesOnline(at(venue, "in_person"))).toBe(false);
      expect(placeName(at(venue, "in_person"))).toBe(venue.split(",")[0]);
    }
  });

  it("structured data: in person is a Place, both is mixed with its address and our own page, online is only our page", () => {
    const ld = (e: CalEvent) => gatheringsLd("https://club.example", [e])!["@graph"][1] as { eventAttendanceMode: string; location?: unknown };
    expect(ld(at("Zoom Bar, 99 Wythe Ave", "in_person"))).toMatchObject({ eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode", location: { "@type": "Place", name: "Zoom Bar, 99 Wythe Ave" } });
    expect(ld(at("Zoom Bar, 99 Wythe Ave", "hybrid"))).toMatchObject({
      eventAttendanceMode: "https://schema.org/MixedEventAttendanceMode",
      location: [{ "@type": "Place", name: "Zoom Bar, 99 Wythe Ave" }, { "@type": "VirtualLocation", url: "https://club.example/events/e" }],
    });
    expect(ld(at("Online", "online"))).toMatchObject({ eventAttendanceMode: "https://schema.org/OnlineEventAttendanceMode", location: { "@type": "VirtualLocation" } });
  });

  it("a copy from before the mode (an older page's cache) is read as it always was", () => {
    expect(placeText({ location: "https://zoom.us/j/1" })).toBe("Online");
    expect(comesOnline({ location: "https://zoom.us/j/1" })).toBe(true);
  });
});

describe("linkIn (the joining details' link)", () => {
  it("finds the call's link in what was typed, with or without its scheme, and leaves a dial-in as text", () => {
    expect(linkIn("https://zoom.us/j/1 passcode 4411")).toBe("https://zoom.us/j/1");
    expect(linkIn("Join at zoom.us/j/555, code 42")).toBe("https://zoom.us/j/555");
    expect(linkIn("Dial in 646-555-0100 PIN 4411")).toBeNull();
    expect(linkIn("javascript:alert(1)")).toBeNull();
    // A link typed on its own is kept exactly; one in brackets without a scheme is still found.
    expect(linkIn("https://meet.example/j?pwd=ab!")).toBe("https://meet.example/j?pwd=ab!");
    expect(linkIn("Call (zoom.us/j/777)")).toBe("https://zoom.us/j/777");
    expect(linkIn("zoom.us/j/1")).toBe("https://zoom.us/j/1");
    expect(linkIn("meet.example/j?pwd=ab!")).toBe("https://meet.example/j?pwd=ab!");
  });
});
