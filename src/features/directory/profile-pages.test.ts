import { describe, expect, it } from "vitest";
import { lexMonth, lexOwnProfile, lexProfile } from "@/showcase/lexicon-fixtures";
import { PROMPTS, TABS } from "@/features/lexicon/prompts";
import { hides, instagramHandle, linksOf, offerSize, PAGE_LABELS, pagesOf, spreadsOf } from "./profile-pages";

const ids = (p = lexProfile, events = lexMonth) => pagesOf(p, events, linksOf(p)).map((x) => x.id);

describe("the pages of her book", () => {
  it("has a label in her own voice for every question its pages can carry", () => {
    const inBook = Object.entries(PROMPTS).filter(([, p]) => p.tab !== "articles" && TABS.some((t) => t.id === p.tab)).map(([id]) => id);
    expect(inBook.filter((id) => !(id in PAGE_LABELS))).toEqual(["promotion"]); // the coupon has its own heading, "On offer now"
  });

  it("are the ones with something on them, in the book's order, her answers in the design's", () => {
    expect(ids()).toEqual(["story", "business", "looking", "favorites", "fun"]);
    expect(pagesOf(lexProfile, [], [])[1]!.answers.map((a) => a.prompt)).toEqual(["what_i_do", "can_help", "services", "project", "promotion"]);
    expect(ids({ ...lexProfile, website: undefined, socials: undefined }, [])).not.toContain("fun");
    expect(ids(lexOwnProfile, [])).toEqual(["business"]);
  });

  it("leave out a part she hides from everyone, on her own page too", () => {
    const own = { ...lexProfile, own: true, seen: { listed: true, hidden: ["story" as const, "articles" as const], constellation: [] } };
    expect(hides(own, "story")).toBe(true);
    expect(ids(own)).not.toContain("story");
    expect(linksOf(own).map((l) => l.icon)).toEqual(["globe"]);
  });

  it("share a side where the book does, two sides to a spread", () => {
    const shape = spreadsOf(pagesOf(lexProfile, lexMonth, [])).map((spread) => spread.map((side) => side.map((p) => p.id)));
    expect(shape).toEqual([[["story"], ["business", "looking"]], [["favorites"], ["fun"]]]);
    const noBusiness = pagesOf({ ...lexProfile, tabs: lexProfile.tabs.filter((t) => t.id !== "business") }, [], []);
    expect(spreadsOf(noBusiness).map((spread) => spread.map((side) => side.map((p) => p.id)))).toEqual([[["story"], ["looking"]], [["favorites"]]]);
  });
});

describe("the small readings", () => {
  it("an Instagram handle only from an Instagram address that names one", () => {
    expect(instagramHandle("https://www.instagram.com/softearth/")).toBe("@softearth");
    for (const url of ["https://instagram.com/", "https://notinstagram.com/softearth", "https://instagram.com/a%20b", "softearth"]) expect(instagramHandle(url), url).toBeNull();
  });

  it("the size of an offer only when her words name one", () => {
    expect(["15% off a first session", "$20 off in June", "Take 10 % off", "Free consult", "Session 15 of 20", "2026 dates open"].map(offerSize)).toEqual(["15%", "$20", "10%", null, null, null]);
  });

  it("links only to http(s) addresses, named by account or host", () => {
    expect(linksOf({ website: "https://www.softearth.example/shop", socials: [{ prompt: "instagram", label: "Instagram", url: "javascript:alert(1)" }, { prompt: "linkedin", label: "LinkedIn", url: "https://www.linkedin.com/in/rosa" }] }))
      .toEqual([{ label: "LinkedIn", href: "https://www.linkedin.com/in/rosa", icon: "arrow-up-right" }, { label: "softearth.example", href: "https://www.softearth.example/shop", icon: "globe" }]);
  });
});
