// Finding her neighborhood in what she types (place-match.ts): spelling, case, accents, aliases, addresses, ZIPs, ties and
// the answers that say "not yet" — all over the club's own data, never an echo of the text.
import { describe, expect, it } from "vitest";
import { conOf } from "@/features/directory/people";
import { NEIGHBORHOOD_SEED } from "./queries";
import { PLACES } from "./places";
import { OPTIONS_MAX, TEXT_MAX, editDistance, fold, matchPlace, type HoodRef, type PlaceAnswer } from "./place-match";

const HOODS: HoodRef[] = NEIGHBORHOOD_SEED.filter((h) => h.active).map(({ slug, name }) => ({ slug, name }));
const ask = (text: string, list: readonly HoodRef[] = HOODS) => matchPlace(text, list);
/** The names an answer offers, in order. */
const names = (a: PlaceAnswer) => (a.kind === "sure" ? [a.hood.name] : a.kind === "unsure" ? a.options.map((o) => o.name) : []);
const sure = (text: string, name: string) => {
  const a = ask(text);
  expect(a, text).toMatchObject({ kind: "sure", hood: { name } });
};

describe("fold and editDistance", () => {
  it("folds case, accents, punctuation and spacing", () => {
    expect(fold("  Hunter’s  Point!! ")).toBe("hunters point");
    expect(fold("Astöria, NY")).toBe("astoria ny");
    expect(fold("Rego-Park & Forest Hills")).toBe("rego park and forest hills");
    expect(fold("…")).toBe("");
  });

  it("counts a swapped pair, a dropped, an added and a changed letter as one", () => {
    expect(editDistance("astoria", "astoria", 3)).toBe(0);
    expect(editDistance("astoira", "astoria", 3)).toBe(1);
    expect(editDistance("astria", "astoria", 3)).toBe(1);
    expect(editDistance("astorria", "astoria", 3)).toBe(1);
    expect(editDistance("astorio", "astoria", 3)).toBe(1);
    expect(editDistance("xyzzy", "astoria", 2)).toBe(3);
  });
});

describe("a neighborhood typed right", () => {
  it("is one clear answer, and says which constellation it is in", () => {
    for (const h of HOODS) {
      const a = ask(h.name);
      expect(a, h.name).toEqual({ kind: "sure", hood: { name: h.name, con: conOf(h.name) ?? null } });
    }
    expect(ask("Astoria")).toEqual({ kind: "sure", hood: { name: "Astoria", con: "wq" } });
    expect(ask("Greenpoint")).toEqual({ kind: "sure", hood: { name: "Greenpoint", con: "nb" } });
  });

  it("any case, with accents, punctuation and stray spaces", () => {
    for (const t of ["ASTORIA", "astoria", "  Astoria  ", "Astoria!!", "Astöria", "astoria, ny", "Astoria, Queens, New York"]) sure(t, "Astoria");
    sure("long   island   city", "Long Island City");
    sure("Long-Island-City", "Long Island City");
    sure("Green Point", "Greenpoint");
    sure("RegoPark", "Rego Park");
  });
});

describe("a neighborhood misspelled", () => {
  it.each([
    ["Astoira", "Astoria"], ["Astorria", "Astoria"], ["Austoria", "Astoria"], ["Astria", "Astoria"],
    ["Willamsburg", "Williamsburg"], ["Williamsberg", "Williamsburg"], ["Williamsburgh", "Williamsburg"], ["Wiliamsburg", "Williamsburg"],
    ["Greenpiont", "Greenpoint"], ["Grenpoint", "Greenpoint"], ["Green pint", "Greenpoint"],
    ["Bushwik", "Bushwick"], ["Bushick", "Bushwick"],
    ["Jackson Hieghts", "Jackson Heights"], ["Jakson Heights", "Jackson Heights"], ["Jackson Hights", "Jackson Heights"],
    ["Forrest Hills", "Forest Hills"], ["Forest Hill", "Forest Hills"], ["Forst Hills", "Forest Hills"],
    ["Long Island Cty", "Long Island City"], ["Long Isand City", "Long Island City"], ["Lng Island City", "Long Island City"],
    ["Sunnyide", "Sunnyside"], ["Sunnysidde", "Sunnyside"], ["Sunyside", "Sunnyside"],
    ["Elmhrst", "Elmhurst"], ["Emlhurst", "Elmhurst"], ["Ellmhurst", "Elmhurst"],
    ["Reggo Park", "Rego Park"], ["Rego Prak", "Rego Park"],
  ])("%s is %s", (typed, name) => sure(typed, name));

  it("is still only a guess the member confirms: the answer is the club's own name for it", () => {
    expect(ask("Astoira")).toEqual({ kind: "sure", hood: { name: "Astoria", con: "wq" } });
  });

  it("does not take a name that is only close to another, or a first letter wrong", () => {
    for (const t of ["Pushwick", "Reno", "Rexo", "Aston", "Elm", "Forest", "Heights", "City", "Jackson", "Long Island"]) {
      expect(ask(t).kind, t).not.toBe("sure");
    }
    expect(names(ask("Reno"))).toEqual([]);
    expect(ask("Pushwick").kind).toBe("none");
  });
});

describe("other names for a neighborhood", () => {
  it.each([
    ["LIC", "Long Island City"], ["L.I.C.", "Long Island City"], ["lic queens", "Long Island City"], ["Hunter's Point", "Long Island City"], ["Hunters Pt", "Long Island City"], ["Queensbridge", "Long Island City"],
    ["Ditmars", "Astoria"], ["Ditmars Steinway", "Astoria"], ["Astoria Heights", "Astoria"],
    ["Sunnyside Gardens", "Sunnyside"], ["Jackson Hts", "Jackson Heights"], ["Jackson Hgts", "Jackson Heights"],
    ["Forest Hills Gardens", "Forest Hills"], ["Rego", "Rego Park"], ["Billyburg", "Williamsburg"], ["South Williamsburg", "Williamsburg"],
  ])("%s is %s", (typed, name) => sure(typed, name));

  it("a name on the line between two is offered as both", () => {
    expect(new Set(names(ask("East Williamsburg")))).toEqual(new Set(["Williamsburg", "Bushwick"]));
    expect(ask("East Williamsburg")).toMatchObject({ kind: "unsure", options: [{ con: "nb" }, { con: "nb" }] });
    expect(new Set(names(ask("east williamsburg, brooklyn")))).toEqual(new Set(["Williamsburg", "Bushwick"]));
  });
});

describe("an address", () => {
  it("is read for the neighborhood or the ZIP in it, and the street is left alone", () => {
    sure("21-10 31st Ave, Astoria, NY 11106", "Astoria");
    sure("21-10 31st Avenue Astoria NY", "Astoria");
    sure("100 Jackson Hts Rd, Jackson Heights, Queens 11372", "Jackson Heights");
    sure("5 Main St, Greenpiont, Brooklyn", "Greenpoint");
    expect(ask("21 Willamsburg Ave")).toEqual({ kind: "unsure", options: [{ name: "Williamsburg", con: "nb" }] });
    sure("Apt 4B, 37-50 Hunters Point Ave, LIC", "Long Island City");
    sure("46-12 Skillman St #3 Sunnyside NY 11104", "Sunnyside");
  });

  it("a street named for a neighborhood is a guess, not a certainty", () => {
    expect(ask("12 Astoria Blvd")).toEqual({ kind: "unsure", options: [{ name: "Astoria", con: "wq" }] });
    expect(ask("33 Greenpoint Ave").kind).toBe("unsure");
    // The same street with the neighborhood named as well is clear.
    sure("33 Steinway St, Astoria", "Astoria");
  });

  it("a street and a city with nothing of ours in it can't be placed", () => {
    expect(ask("123 Main Street, Springfield")).toEqual({ kind: "none" });
    expect(ask("31-10 Broadway")).toEqual({ kind: "none" });
  });

  it("one that names two neighborhoods asks which", () => {
    expect(new Set(names(ask("Astoria / Long Island City")))).toEqual(new Set(["Astoria", "Long Island City"]));
    expect(ask("Astoria / Long Island City").kind).toBe("unsure");
  });
});

describe("a ZIP code", () => {
  it("a neighborhood's own is that neighborhood", () => {
    for (const [slug, place] of Object.entries(PLACES)) {
      const name = NEIGHBORHOOD_SEED.find((h) => h.slug === slug)!.name;
      sure(place.zip, name);
      sure(`  ${place.zip}-1234 `, name);
    }
    expect(ask("11106")).toEqual({ kind: "sure", hood: { name: "Astoria", con: "wq" } });
  });

  it("and the name beside it agreeing is just as clear, disagreeing is a question", () => {
    sure("Astoria 11106", "Astoria");
    expect(new Set(names(ask("Astoria 11372")))).toEqual(new Set(["Astoria", "Jackson Heights"]));
    expect(ask("Astoria 11372").kind).toBe("unsure");
  });

  it("one in a constellation with a few neighborhoods of the list offers them, in the list's order", () => {
    for (const zip of ["11222", "11211", "11237", "11206"]) expect(ask(zip), zip).toEqual({
      kind: "unsure", options: [{ name: "Greenpoint", con: "nb" }, { name: "Williamsburg", con: "nb" }, { name: "Bushwick", con: "nb" }],
    });
    // One that straddles the line is the same: she lives in one of those, or she doesn't.
    expect(names(ask("11221"))).toEqual(["Greenpoint", "Williamsburg", "Bushwick"]);
  });

  it("one in a constellation with many, or with none, names the constellation and leaves the choice to the list", () => {
    expect(ask("11377")).toEqual({ kind: "con", con: "wq", via: "zip" });
    expect(HOODS.filter((h) => conOf(h.name) === "wq").length).toBeGreaterThan(OPTIONS_MAX);
    expect(ask("11217")).toEqual({ kind: "con", con: "sb", via: "zip" });
    expect(ask("10023")).toEqual({ kind: "con", con: "uptown", via: "zip" });
    expect(ask("10014")).toEqual({ kind: "con", con: "downtown", via: "zip" });
  });

  it("one none of the five covers is outside", () => {
    for (const t of ["90210", "10001", "10451", "07030", "10451-1234"]) expect(ask(t), t).toEqual({ kind: "outside" });
  });

  it("is read from the end of an address, past a house number, and not out of a longer number", () => {
    sure("12345 is not mine, Astoria NY 11106", "Astoria");
    expect(ask("2110 31 Avenue 11106").kind).toBe("sure");
    expect(ask("1234567")).toEqual({ kind: "none" });
    expect(ask("1110")).toEqual({ kind: "none" });
  });
});

describe("a place the club knows that the list doesn't", () => {
  it("names the constellation, never a neighborhood the member can't save", () => {
    expect(ask("Park Slope")).toEqual({ kind: "con", con: "sb", via: "place", place: "Park Slope" });
    expect(ask("park slop")).toEqual({ kind: "con", con: "sb", via: "place", place: "Park Slope" });
    expect(ask("Upper West Side")).toEqual({ kind: "con", con: "uptown", via: "place", place: "Upper West Side" });
    expect(ask("SoHo")).toMatchObject({ kind: "con", con: "downtown", via: "place" });
    expect(ask("UWS")).toEqual({ kind: "con", con: "uptown", via: "place", place: "Upper West Side" });
    expect(ask("Woodside")).toEqual({ kind: "con", con: "wq", via: "place", place: "Woodside" });
  });

  it("is said more fully than the neighborhood inside its name", () => {
    expect(ask("East Elmhurst")).toEqual({ kind: "con", con: "wq", via: "place", place: "East Elmhurst" });
    sure("Elmhurst", "Elmhurst");
  });

  it("a neighborhood an admin has switched off is one of these too", () => {
    const without = HOODS.filter((h) => h.name !== "Astoria");
    expect(ask("Astoria", without)).toEqual({ kind: "con", con: "wq", via: "place", place: "Astoria" });
    // Its ZIP then leads to the constellation, and the list.
    expect(ask("11106", without)).toEqual({ kind: "con", con: "wq", via: "zip" });
  });

  it("a constellation named is the constellation", () => {
    // With a few neighborhoods of the list in it, they are offered, as a ZIP's are.
    expect(ask("North Brooklyn")).toEqual({ kind: "unsure", options: [{ name: "Greenpoint", con: "nb" }, { name: "Williamsburg", con: "nb" }, { name: "Bushwick", con: "nb" }] });
    expect(ask("western queens")).toEqual({ kind: "con", con: "wq", via: "name" });
    expect(ask("Brownstone Brooklyn")).toEqual({ kind: "con", con: "sb", via: "name" });
    expect(ask("Uptown Manhattan")).toEqual({ kind: "con", con: "uptown", via: "name" });
    expect(ask("Downtown Manhattan")).toEqual({ kind: "con", con: "downtown", via: "name" });
  });
});

describe("text that is no place", () => {
  it("is empty, or nothing we know, and says so without echoing it", () => {
    for (const t of ["", "   ", "!!!", "…", "\n\t"]) expect(ask(t), JSON.stringify(t)).toEqual({ kind: "empty" });
    for (const t of ["banana", "Bronx", "Brooklyn", "Queens", "New York", "xyz", "12", "hello world, this is nowhere"]) expect(ask(t), t).toEqual({ kind: "none" });
  });

  it("the answer never carries the text, in any kind", () => {
    const secret = "zorblaxx";
    for (const t of [`${secret}`, `${secret} Astoria`, `${secret} 11106`, `${secret} Park Slope`, `${secret} 11222`, `${secret} 90210`, `${secret} North Brooklyn`, `Astoira ${secret} Blvd`]) {
      expect(JSON.stringify(ask(t)).toLowerCase(), t).not.toContain(secret);
    }
  });

  it("with no neighborhood to choose from at all, a ZIP or a place still gets its constellation", () => {
    expect(ask("11222", [])).toEqual({ kind: "con", con: "nb", via: "zip" });
    expect(ask("Greenpoint", [])).toEqual({ kind: "con", con: "nb", via: "place", place: "Greenpoint" });
    expect(ask("banana", [])).toEqual({ kind: "none" });
  });

  it("reads only so much of a long text, without trouble", () => {
    const long = `${"x".repeat(TEXT_MAX)} Astoria`;
    expect(ask(long)).toEqual({ kind: "none" });
    expect(ask(`Astoria ${"word ".repeat(2000)}`).kind).toBe("sure");
  });
});

describe("what it puts her in", () => {
  it("a neighborhood the five don't cover is offered with no constellation, not hidden", () => {
    const odd: HoodRef[] = [...HOODS, { slug: "yonkers", name: "Yonkers" }];
    expect(ask("Yonkers", odd)).toEqual({ kind: "sure", hood: { name: "Yonkers", con: null } });
    expect(ask("Yonkrs", odd)).toEqual({ kind: "sure", hood: { name: "Yonkers", con: null } });
  });

  it("every listed neighborhood's constellation is the one the feed and the rooms use", () => {
    for (const h of HOODS) expect((ask(h.name) as { hood: { con: string | null } }).hood.con).toBe(conOf(h.name) ?? null);
  });
});
