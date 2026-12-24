// The Lexicon's rules on a real database: who reads what (rulings 2 and 6, per-tab visibility, the directory switch),
// deterministic matching, the profile star and what she may save.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { canSee, checkAnswer, lexiconDirectory, lexiconProfile, meToo, ownLexicon, saveLexicon, setMemberTier, starOf, tabVisibleTo } from "./lexicon.server";
import { matchKeys, normalise } from "./normalise";
import { directory, intros, memberPage } from "@/features/members/members.server";
import { PROMPTS, PROMPT_ORDER, REQUIRED_PROMPTS, TABS, type LexiconPatch } from "./prompts";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, CORA, DORA, PEN] = ["a1", "b1", "c1", "d1", "e1", "f1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
function member(who: string, name: string, hood: string, listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ?, role_title = 'Founder' where id = ?", listed ? 1 : 0, name, hood, who);
  run("update profiles set founding = 0 where id = ?", who); // the badge of 2026 (0085) would follow today's date
}
const num = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const slug = (who: string) => `x-${num(who)}`;
const save = (who: string, patch: LexiconPatch) => saveLexicon(as(who), patch);

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-lexicon-")));
  db = openDb(":memory:");
  member(ADMIN, "Admin", "Astoria", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  member(ANA, "Ana", "Astoria");          // Western Queens
  member(BEA, "Bea", "Sunnyside");        // Western Queens
  member(CORA, "Cora", "Greenpoint");     // North Brooklyn
  member(DORA, "Dora", "Astoria", false); // approved, directory switch off
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Pen', 'pen@x.test', 1, ?, ?)`, PEN, now(), now()); // pending
  save(ANA, {
    answers: {
      grew_up: { kind: "place", place: "Belgrade", country: "Serbia" },
      book: { kind: "title", title: "Tomorrow, and Tomorrow, and Tomorrow" },
      spot: { kind: "name", name: "Café Grumpy" },
      looking_for: { kind: "line", text: "A photographer" },
      first_job: { kind: "line", text: "Lifeguard" },
    },
    cardPrompts: ["grew_up", "book", "first_job"], currently: "launching my spring collection",
  });
  save(BEA, { answers: { grew_up: { kind: "place", place: "Novi Sad", country: "Serbia" }, book: { kind: "title", title: "tomorrow and tomorrow and tomorrow" }, spot: { kind: "name", name: "cafe grumpy" } } });
  save(CORA, { answers: { book: { kind: "title", title: "The Tomorrow, and Tomorrow, and Tomorrow" }, spot: { kind: "name", name: "Cafe Grumpy" } }, visibility: { favorites: "constellation" } });
  save(DORA, { answers: { book: { kind: "title", title: "Tomorrow and Tomorrow and Tomorrow" } } });
});
afterAll(() => vi.unstubAllEnvs());
afterEach(() => vi.unstubAllEnvs());

describe("prompt catalogue", () => {
  it("has the spec's four required prompts (the cover is the fifth) and every prompt in a tab", () => {
    expect(REQUIRED_PROMPTS).toEqual(["live_now", "what_i_do", "looking_for", "spot"]);
    expect(PROMPT_ORDER).toHaveLength(Object.keys(PROMPTS).length);
    // Spec §3: My business and Articles and socials default to Everyone, every other tab to Members.
    const everyone: string[] = ["business", "articles"];
    for (const t of everyone) expect(TABS.find((x) => x.id === t)!.defaultVisibility).toBe("everyone");
    expect(TABS.filter((t) => !everyone.includes(t.id)).every((t) => t.defaultVisibility === "members")).toBe(true);
  });
});

describe("matching is deterministic on normalised answers", () => {
  it("forgives case, accents, punctuation, a leading article and a few aliases", () => {
    expect(normalise("  The Café   Grumpy! ")).toBe("cafe grumpy");
    expect(normalise("NYC")).toBe("new york");
    expect(normalise("U.S.A.")).toBe("united states");
    expect(matchKeys("grew_up", { kind: "place", place: "Belgrade", country: "Serbia" }).map((k) => k.key)).toEqual(["place:belgrade|serbia", "country:serbia"]);
    expect(normalise("The")).toBe("");
  });
  it("keeps the marks that are part of a letter outside Latin, so different words stay different", () => {
    expect(normalise("Лёд")).toBe(normalise("лед")); // Russian ё, written е as often as not
    for (const [a, b] of [["কি", "কে"], ["मीना", "मोना"], ["が", "か"], ["й", "и"]]) expect(normalise(a!)).not.toBe(normalise(b!));
    expect(normalise("ঢাকা")).toBe("ঢাকা".normalize("NFC"));
    // Vowel points written or left out, and an accent typed as its own character, still match.
    expect(normalise("مُحَمَّد")).toBe(normalise("محمد"));
    expect(normalise("Cafe\u0301 Ελλάδα")).toBe(normalise("café ελλαδα"));
    expect(normalise("Tea ❤️")).toBe("tea");
  });
  it("never matches free text", () => {
    expect(matchKeys("first_job", { kind: "line", text: "Lifeguard" })).toEqual([]);
    // Motto is a favorite, and every favorite has Me too (spec §3, §5): matched only when the whole line is the same, normalised.
    expect(matchKeys("motto", { kind: "line", text: "Carpe diem!" })).toEqual([{ key: "line:carpe diem", shown: "Carpe diem!" }]);
  });
});

describe("ruling 2: nobody but an approved member or admin reads a card or profile", () => {
  it.each([["signed out", null], ["pending", PEN]])("%s gets no cards, profile, Me too or tab", (_w, who) => {
    if (who === null) expect(() => lexiconDirectory(as(who))).toThrow(/sign in/i);
    else expect(lexiconDirectory(as(who))).toEqual([]);
    expect(lexiconProfile(as(who), slug(ANA))).toBeNull();
    if (who !== null) expect(meToo(as(who), { slug: slug(ANA), prompt: "book" })).toEqual([]);
    expect(tabVisibleTo(db, as(who).actor, ANA, "month")).toBe(false);
  });
  it("lists only members whose directory switch is on", () => {
    const names = lexiconDirectory(as(BEA)).map((c) => c.name);
    expect(names).toEqual(["Ana", "Bea", "Cora"]); // Dora's switch is off
    expect(lexiconDirectory(as(ADMIN)).map((c) => c.name)).toEqual(["Ana", "Bea", "Cora"]);
    for (const who of [BEA, ADMIN]) expect(lexiconProfile(as(who), slug(DORA))).toBeNull();
  });
  it("places Business and Nonprofit members first, each group in catalogue order (spec §8)", () => {
    run("update profiles set tier = 'nonprofit' where id = ?", CORA);
    run("update profiles set tier = 'business' where id = ?", BEA);
    try {
      expect(lexiconDirectory(as(ADMIN)).map((c) => c.name)).toEqual(["Bea", "Cora", "Ana"]);
    } finally {
      run("update profiles set tier = 'member' where id in (?, ?)", BEA, CORA);
    }
  });
  it("marks the member picked for this week's Monday Highlights, from her Monday to the Sunday after, in her place", () => {
    const picked = (at: string) => lexiconDirectory(as(ADMIN), new Date(at)).filter((c) => c.featured).map((c) => c.name);
    run("insert into monday_highlights (week, member_id) values ('2026-12-14', ?)", CORA);
    try {
      expect(picked("2026-12-14T15:00:00Z")).toEqual(["Cora"]);
      expect(picked("2026-12-21T03:00:00Z")).toEqual(["Cora"]); // still Sunday in New York
      expect(picked("2026-12-13T15:00:00Z")).toEqual([]);
      expect(picked("2026-12-21T15:00:00Z")).toEqual([]);
      expect(lexiconDirectory(as(ADMIN), new Date("2026-12-14T15:00:00Z")).map((c) => c.name)).toEqual(["Ana", "Bea", "Cora"]);
      run("update profiles set tier = 'guest' where id = ?", CORA); // no longer one who can be picked
      expect(picked("2026-12-14T15:00:00Z")).toEqual([]);
      run("update monday_highlights set member_id = ?", DORA); // unlisted
      expect(picked("2026-12-14T15:00:00Z")).toEqual([]);
    } finally {
      run("delete from monday_highlights");
      run("update profiles set tier = 'member' where id = ?", CORA);
    }
  });
  it("sends her specialty for the directory's search, never on a Guest's basic card", () => {
    run("update profiles set specialty = ' Catering ' where id = ?", ANA);
    const of = () => lexiconDirectory(as(ADMIN)).map((c) => c.specialty);
    try {
      expect(of()).toEqual(["Catering", undefined, undefined]);
      run("update profiles set tier = 'guest' where id = ?", ANA);
      expect(of()).toEqual([undefined, undefined, undefined]);
    } finally {
      run("update profiles set specialty = '', tier = 'member' where id = ?", ANA);
    }
  });
  it("sends the line about her: her own where My business lets this reader in, else the roster's, else her bio's first sentence", () => {
    const data = mkdtempSync(join(tmpdir(), "twc-lexicon-roster-"));
    vi.stubEnv("DATA_DIR", data);
    const dir = join(data, "roster");
    run("update profiles set tier = 'business' where id = ?", CORA); // a plan that reads members in every constellation
    const card = (reader: string) => lexiconDirectory(as(reader)).find((c) => c.name === "Ana")!;
    try {
      expect(card(BEA).line).toBeUndefined();
      run("update profiles set bio = ? where id = ?", "I bake bread in Astoria. Then I sell it.", ANA);
      expect(card(BEA).line).toBe("I bake bread in Astoria.");
      mkdirSync(dir);
      writeFileSync(join(dir, "roster.json"), JSON.stringify({ members: [
        { name: "Ana", email: ` ${ANA}@X.test`, file: "a.webp", line: "Sourdough, daily.", industry: "Food & hospitality", founder: true },
        { name: "Cora", file: "c.webp", line: "Not hers for sure.", industry: "Creative & media" }, // never keyed: nobody is matched by name
      ] }));
      expect(card(BEA)).toMatchObject({ line: "Sourdough, daily.", industry: "Food & hospitality", founder: true });
      const cora = lexiconDirectory(as(ADMIN)).find((c) => c.name === "Cora")!;
      expect([cora.line, cora.industry, cora.founder]).toEqual([undefined, undefined, undefined]);
      save(ANA, { answers: { what_i_do: { kind: "line", text: "I bake." } }, visibility: { business: "constellation" } });
      expect(card(BEA).line).toBe("I bake."); // Bea lives in Western Queens too
      expect(card(CORA).line).toBe("Sourdough, daily.");
      run("update profiles set tier = 'guest' where id = ?", ANA);
      expect([card(BEA).line, card(BEA).industry, card(BEA).website]).toEqual([undefined, undefined, undefined]); // the basic card
      expect(lexiconDirectory(as(PEN))).toEqual([]);
    } finally {
      rmSync(data, { recursive: true, force: true });
      run("update profiles set bio = '', tier = 'member' where id in (?, ?)", ANA, CORA);
      save(ANA, { answers: { what_i_do: null }, visibility: { business: "everyone" } });
    }
  });
  it("sends her website, and her socials only to a reader who may see Articles and socials", () => {
    const card = (reader: string) => lexiconDirectory(as(reader)).find((c) => c.name === "Ana")!;
    run("update profiles set website = 'https://ana.test' where id = ?", ANA);
    run("update profiles set tier = 'business' where id = ?", CORA);
    save(ANA, { answers: { instagram: { kind: "link", url: "https://www.instagram.com/ana" } }, visibility: { articles: "constellation" } });
    try {
      expect(card(BEA)).toMatchObject({ website: "https://ana.test", socials: [{ label: "Instagram", url: "https://www.instagram.com/ana" }] });
      expect(card(CORA).website).toBe("https://ana.test");
      expect(card(CORA).socials).toBeUndefined();
    } finally {
      run("update profiles set website = '' where id = ?", ANA);
      run("update profiles set tier = 'member' where id = ?", CORA);
      save(ANA, { answers: { instagram: null }, visibility: { articles: "everyone" } });
    }
  });
  it("lets her open her own page while she is unlisted", () => {
    expect(lexiconProfile(as(DORA), slug(DORA))!.own).toBe(true);
  });
  it("never carries the account id", () => {
    expect(JSON.stringify(lexiconDirectory(as(BEA)))).not.toContain(ANA);
    expect(JSON.stringify(lexiconProfile(as(BEA), slug(ANA)))).not.toContain(ANA);
  });
  it("reads \"everyone\" as \"members\" until the switch is on", () => {
    const owner = { id: ANA, con: "wq" as const };
    vi.stubEnv("LEXICON_EVERYONE", "");
    expect(canSee(null, owner, "everyone")).toBe(false);
    vi.stubEnv("LEXICON_EVERYONE", "on");
    expect(canSee(null, owner, "everyone")).toBe(true);
    expect(canSee(null, owner, "members")).toBe(false);
    expect(lexiconProfile(as(null), slug(ANA))).toBeNull(); // no visitor read exists, switch or not
  });
});

describe("per-tab visibility, enforced in every read", () => {
  it("shows the card front, her picked answers and Looking for", () => {
    const ana = lexiconDirectory(as(BEA)).find((c) => c.name === "Ana")!;
    expect(ana).toMatchObject({ catalogueNumber: num(ANA), constellation: "wq", currently: "launching my spring collection", tier: "member", founding: false, ambassador: false });
    expect(ana.back.answers.map((a) => a.text)).toEqual(["Belgrade, Serbia", "Tomorrow, and Tomorrow, and Tomorrow", "Lifeguard"]);
    expect(ana.back.lookingFor).toBe("A photographer");
  });
  it("hides a hidden tab from everyone but her, admins too, everywhere", () => {
    save(ANA, { visibility: { story: "hidden", looking: "hidden" } });
    for (const who of [BEA, ADMIN]) {
      const card = lexiconDirectory(as(who)).find((c) => c.name === "Ana")!;
      expect(card.back.answers.map((a) => a.prompt)).toEqual(["book"]);
      expect(card.back.lookingFor).toBeUndefined();
      const page = lexiconProfile(as(who), slug(ANA))!;
      expect(page.tabs.map((t) => t.id)).not.toContain("story");
      expect(page.tabs.map((t) => t.id)).not.toContain("looking");
      expect(JSON.stringify(page)).not.toContain("Lifeguard");
      expect(JSON.stringify(page)).not.toContain("Belgrade");
    }
    expect(lexiconProfile(as(BEA), slug(ANA))!.youBoth!.map((y) => y.prompt)).not.toContain("grew_up");
    expect(lexiconProfile(as(ANA), slug(ANA))!.tabs.map((t) => t.id)).toContain("story");
    save(ANA, { visibility: { story: "members", looking: "members" } });
  });
  it("tells only her what others don't get of her page: the switch, the hidden parts, the constellation's", () => {
    save(CORA, { visibility: { story: "hidden" } });
    run("update profiles set market_visibility = 'hidden', guestbook_visibility = 'constellation' where id = ?", CORA);
    const own = lexiconProfile(as(CORA), slug(CORA))!;
    expect(own.seen).toEqual({ listed: true, hidden: ["story", "market"], constellation: ["favorites", "guestbook"] });
    expect(own.tabs.map((t) => t.id)).toContain("story"); // hers stays hers; the page leaves it out
    expect(lexiconProfile(as(DORA), slug(DORA))!.seen!.listed).toBe(false);
    expect("seen" in lexiconProfile(as(ADMIN), slug(CORA))!).toBe(false);
    save(CORA, { visibility: { story: "members" } });
    run("update profiles set market_visibility = 'members', guestbook_visibility = 'members' where id = ?", CORA);
  });
  it("shows a constellation-only tab to her constellation and admins only, and keeps it out of Me too", () => {
    run("update profiles set tier = 'business' where id = ?", BEA); // Business reads members in every constellation, not their constellation-only tabs
    expect(lexiconProfile(as(BEA), slug(CORA))!.tabs.map((t) => t.id)).not.toContain("favorites");
    expect(lexiconProfile(as(ADMIN), slug(CORA))!.tabs.map((t) => t.id)).toContain("favorites");
    expect(meToo(as(BEA), { slug: slug(ANA), prompt: "book" }).map((c) => c.name)).toEqual([]);
    expect(meToo(as(ADMIN), { slug: slug(ANA), prompt: "book" }).map((c) => c.name)).toEqual(["Bea", "Cora"]);
    expect(meToo(as(BEA), { slug: slug(CORA), prompt: "book" })).toEqual([]);
    run("update profiles set tier = 'member' where id = ?", BEA);
  });
  it("gives a free member no page, You both or Me too of a member in another constellation, whatever her tabs say; a Member reads her", () => {
    expect(lexiconProfile(as(ANA), slug(CORA))).not.toBeNull();
    run("update profiles set tier = 'guest' where id = ?", ANA);
    try {
      expect(lexiconProfile(as(ANA), slug(CORA))).toBeNull();
      expect(meToo(as(ANA), { slug: slug(CORA), prompt: "spot" })).toEqual([]);
      expect(tabVisibleTo(db, as(ANA).actor, CORA, "story")).toBe(false);
    } finally {
      run("update profiles set tier = 'member' where id = ?", ANA);
    }
  });
  it("keeps a hidden Looking for out of the older directory, member page and introductions too", () => {
    save(BEA, { answers: { looking_for: { kind: "line", text: "A venue" } }, visibility: { looking: "hidden" } });
    expect(directory(as(ANA)).find((m) => m.name === "Bea")!.lookingFor).toBe("");
    expect(memberPage(as(ANA), num(BEA))!.member.lookingFor).toBe("");
    expect(intros(as(ANA), "Sunnyside").find((m) => m.name === "Bea")!.lookingFor).toBe("");
    expect(directory(as(BEA)).find((m) => m.name === "Bea")!.lookingFor).toBe("A venue");
    save(BEA, { visibility: { looking: "members" } });
    expect(directory(as(ANA)).find((m) => m.name === "Bea")!.lookingFor).toBe("A venue");
    save(BEA, { answers: { looking_for: null } });
  });
  it("gates other features' reads of a tab the same way", () => {
    save(BEA, { visibility: { month: "hidden" } });
    expect(tabVisibleTo(db, as(ANA).actor, BEA, "month")).toBe(false);
    expect(tabVisibleTo(db, as(BEA).actor, BEA, "month")).toBe(true);
    expect(tabVisibleTo(db, as(ANA).actor, DORA, "month")).toBe(false);
    save(BEA, { visibility: { month: "members" } });
    expect(tabVisibleTo(db, as(ANA).actor, BEA, "month")).toBe(true);
  });
});

describe("You both and Me too", () => {
  it("finds what two members share, a city over a country, one line per prompt", () => {
    const page = lexiconProfile(as(BEA), slug(ANA))!;
    expect(page.youBoth).toEqual([
      { prompt: "grew_up", text: "grew up in Serbia" },
      { prompt: "spot", text: "love Café Grumpy" },
      { prompt: "book", text: "are reading Tomorrow, and Tomorrow, and Tomorrow" },
    ]);
    expect(lexiconProfile(as(ANA), slug(ANA))!.youBoth).toBeNull();
    expect(lexiconProfile(as(ADMIN), slug(ANA))!.youBoth).toEqual([]);
  });
  it("Me too covers her motto, even one saved before it was matched", () => {
    save(ANA, { answers: { motto: { kind: "line", text: "Done is better than perfect" } } });
    save(BEA, { answers: { motto: { kind: "line", text: "Done is better than perfect!" } } });
    run("delete from lexicon_keys where prompt = 'motto'");
    const fav = lexiconProfile(as(ADMIN), slug(ANA))!.tabs.find((t) => t.id === "favorites")!;
    expect(fav.answers.find((a) => a.prompt === "motto")!.meToo).toEqual({ count: 1, you: false });
    save(ANA, { answers: { motto: null } });
    save(BEA, { answers: { motto: null } });
  });
  it("counts other listed members the viewer may see, and says whether she shares it", () => {
    const fav = lexiconProfile(as(BEA), slug(ANA))!.tabs.find((t) => t.id === "favorites")!;
    expect(fav.answers.find((a) => a.prompt === "book")!.meToo).toEqual({ count: 0, you: true }); // Cora: constellation only; Dora unlisted
    expect(fav.answers.find((a) => a.prompt === "spot")!.meToo).toEqual({ count: 0, you: true });
    const asAdmin = lexiconProfile(as(ADMIN), slug(ANA))!.tabs.find((t) => t.id === "favorites")!;
    expect(asAdmin.answers.find((a) => a.prompt === "book")!.meToo).toEqual({ count: 2, you: false });
  });
});

describe("the profile star (§6)", () => {
  it("lights a point per part of her page", () => {
    const star = ownLexicon(as(ANA)).star;
    expect(star.points).toEqual({ cover: false, story: false, business: false, favorites: false, looking: true });
    save(ANA, { answers: {
      live_now: { kind: "place", place: "Astoria" }, school: { kind: "name", name: "Parsons" },
      what_i_do: { kind: "line", text: "I make dresses" }, project: { kind: "line", text: "A spring line" },
      podcast: { kind: "title", title: "Fresh Air" },
    } });
    run("update profiles set avatar_path = ? where id = ?", `${ANA}/avatar-1.png`, ANA);
    expect(ownLexicon(as(ANA)).star).toMatchObject({ lit: 5, full: true });
    expect(lexiconDirectory(as(BEA)).find((c) => c.name === "Ana")!.starFull).toBe(true);
  });
  it("drops a promotion after its end date", () => {
    const row = { avatar_path: null, role_title: "", neighborhood: null } as never;
    expect(starOf({ row, answers: { what_i_do: { kind: "line", text: "x" }, promotion: { kind: "promotion", text: "y" } } }).points.business).toBe(true);
    save(BEA, { answers: { promotion: { kind: "promotion", text: "10% off", ends: "2020-01-01" } } });
    // Hers to renew or clear in her own editor, though it lights nothing and nobody else is sent it.
    save(BEA, { answers: { what_i_do: { kind: "line", text: "I roast coffee" } } });
    expect(ownLexicon(as(BEA)).answers.promotion).toEqual({ kind: "promotion", text: "10% off", ends: "2020-01-01" });
    expect(ownLexicon(as(BEA)).star.points.business).toBe(false);
    run("update profiles set tier = 'business' where id = ?", BEA);
    expect(lexiconDirectory(as(ANA)).find((c) => c.name === "Bea")!.back.promotion).toBeUndefined();
    save(BEA, { answers: { promotion: { kind: "promotion", text: "10% off", ends: "2999-01-01" } } });
    expect(lexiconDirectory(as(ANA)).find((c) => c.name === "Bea")!.back.promotion).toBe("10% off");
    expect(lexiconDirectory(as(ANA)).find((c) => c.name === "Ana")!.back.promotion).toBeUndefined();
    run("update profiles set tier = 'member' where id = ?", BEA);
  });
});

describe("tiers on the card and page (§8)", () => {
  afterEach(() => run("update profiles set tier = 'member' where id in (?, ?)", ANA, BEA));
  it("gives a Nonprofit member's card her promotion, as Business", () => {
    save(BEA, { answers: { promotion: { kind: "promotion", text: "Free consult", ends: "2999-01-01" } } });
    run("update profiles set tier = 'nonprofit' where id = ?", BEA);
    expect(lexiconDirectory(as(ANA)).find((c) => c.name === "Bea")!.back.promotion).toBe("Free consult");
    save(BEA, { answers: { promotion: null } });
  });
  it("draws a Guest's basic card and her page's cover only: no back, no Currently, no tabs, no You both", () => {
    run("update profiles set tier = 'guest', bio = 'Call me', website = 'https://ana.test', specialty = 'Candles' where id = ?", ANA);
    const card = lexiconDirectory(as(ADMIN)).find((c) => c.name === "Ana")!;
    expect(card.basic).toBe(true);
    // The older reads keep to the same card.
    for (const m of [directory(as(BEA)).find((c) => c.name === "Ana")!, memberPage(as(BEA), num(ANA))!.member, intros(as(BEA), null).find((c) => c.name === "Ana")!]) {
      expect(m).toMatchObject({ bio: "", specialty: "" });
      expect(JSON.stringify(m)).not.toContain("ana.test");
    }
    expect(card.back).toEqual({ answers: [] });
    expect(card.currently).toBeUndefined();
    const page = lexiconProfile(as(BEA), slug(ANA))!;
    expect(page.tabs).toEqual([]);
    expect(page.youBoth).toBeNull();
    expect(page.socials).toBeUndefined();
    expect([page.bio, page.website]).toEqual([undefined, undefined]);
    const own = lexiconProfile(as(ANA), slug(ANA))!;
    expect(own.card.basic).toBe(true);
    expect([own.bio, own.website]).toEqual(["Call me", "https://ana.test"]);
    expect(own.tabs.map((t) => t.id)).toContain("favorites"); // her own page keeps what she has written, for her alone
    expect(lexiconDirectory(as(ADMIN)).find((c) => c.name === "Bea")!.basic).toBeUndefined();
  });
});

describe("her socials (spec §3, Articles and socials)", () => {
  it("takes only a full https link, and keeps them off My business and the card", () => {
    for (const url of ["http://www.instagram.com/bea", "instagram.com/bea", "javascript:alert(1)", "https://user:pw@example.com", "https://exa mple.com", "https:/www.instagram.com/bea", "https:www.instagram.com/bea"]) {
      expect(() => save(BEA, { answers: { instagram: { kind: "link", url } } })).toThrow();
    }
    save(BEA, { answers: { instagram: { kind: "link", url: " https://www.instagram.com/bea " }, linkedin: { kind: "link", url: "https://www.linkedin.com/in/bea" } }, cardPrompts: ["instagram"] });
    const page = lexiconProfile(as(ANA), slug(BEA))!;
    expect(page.socials).toEqual([
      { prompt: "instagram", label: "Instagram", url: "https://www.instagram.com/bea" },
      { prompt: "linkedin", label: "LinkedIn", url: "https://www.linkedin.com/in/bea" },
    ]);
    expect(page.tabs.flatMap((t) => t.answers).some((a) => a.value.kind === "link")).toBe(false);
    expect(lexiconDirectory(as(ANA)).find((c) => c.name === "Bea")!.back.answers.some((a) => a.prompt === "instagram")).toBe(false);
    expect(ownLexicon(as(BEA)).cardPrompts).not.toContain("instagram");
  });
  it("go with the Articles and socials tab's own visibility, which the page reads too, and none set sends none", () => {
    expect(lexiconProfile(as(ANA), slug(BEA))!.articles).toBe(true);
    save(BEA, { visibility: { business: "hidden" } });
    expect(lexiconProfile(as(ANA), slug(BEA))!.socials).toHaveLength(2);
    save(BEA, { visibility: { business: "everyone", articles: "hidden" } });
    expect(lexiconProfile(as(ANA), slug(BEA))!.socials).toBeUndefined();
    expect(lexiconProfile(as(ANA), slug(BEA))!.articles).toBeUndefined();
    expect(lexiconProfile(as(ANA), slug(BEA))!.tabs.map((t) => t.id)).not.toContain("articles");
    expect(lexiconProfile(as(BEA), slug(BEA))!.socials).toHaveLength(2);
    expect(lexiconProfile(as(BEA), slug(BEA))!.articles).toBe(true);
    expect(tabVisibleTo(db, as(ANA).actor, BEA, "articles")).toBe(false);
    save(BEA, { visibility: { articles: "constellation" } });
    expect(lexiconProfile(as(ANA), slug(BEA))!.articles).toBe(true);
    run("update profiles set tier = 'business' where id = ?", CORA);
    expect(lexiconProfile(as(CORA), slug(BEA))!.articles).toBeUndefined();
    run("update profiles set tier = 'member' where id = ?", CORA);
    save(BEA, { visibility: { articles: "everyone" }, answers: { instagram: null, linkedin: null } });
    expect(lexiconProfile(as(ANA), slug(BEA))!.socials).toBeUndefined();
  });
});

describe("what she may save", () => {
  it("refuses tier, founding, ambassador and unknown fields", () => {
    for (const key of ["tier", "founding", "ambassador", "status", "catalogue_number"]) {
      expect(() => saveLexicon(as(ANA), { [key]: "business" })).toThrow(/can’t change/);
    }
    expect(ownLexicon(as(ANA))).toMatchObject({ tier: "member", founding: false, ambassador: false });
  });
  it("checks each answer's shape and length", () => {
    expect(() => checkAnswer("book", { kind: "name", name: "x" })).toThrow(/Invalid/);
    expect(() => checkAnswer("spot", { kind: "name", name: "x".repeat(81) })).toThrow(/80 characters/);
    expect(() => checkAnswer("spot", { kind: "name", name: "two\nlines" })).toThrow(/Invalid/);
    expect(() => checkAnswer("promotion", { kind: "promotion", text: "x", ends: "2027-02-31" })).toThrow(/end date/);
    expect(() => checkAnswer("promotion", { kind: "promotion", text: "x", ends: "2027-13-45" })).toThrow(/end date/);
    expect(() => saveLexicon(as(ANA), { answers: { nope: { kind: "line", text: "x" } } } as never)).toThrow(/Invalid/);
    expect(() => saveLexicon(as(ANA), { cardPrompts: ["book", "spot", "school", "podcast"] })).toThrow(/up to 3/);
    expect(() => saveLexicon(as(ANA), { visibility: { story: "public" } } as never)).toThrow(/Invalid/);
    expect(() => saveLexicon(as(ANA), { currently: "x".repeat(81) })).toThrow(/80 characters/);
    expect(checkAnswer("spot", { kind: "name", name: "  " })).toBeNull();
  });
  it("clears an answer sent empty or null, and its match keys with it", () => {
    save(BEA, { answers: { spot: null } });
    expect(ownLexicon(as(BEA)).answers.spot).toBeUndefined();
    expect(db.prepare("select count(*) as n from lexicon_keys where user_id = ? and prompt = 'spot'").get(BEA)).toEqual({ n: 0 });
  });
  it("keeps Looking for in the profile's own looking_for", () => {
    save(BEA, { answers: { looking_for: { kind: "line", text: "A venue" } } });
    expect(db.prepare("select looking_for from profiles where id = ?").get(BEA)).toEqual({ looking_for: "A venue" });
    save(BEA, { answers: { looking_for: null } });
    expect(ownLexicon(as(BEA)).answers.looking_for).toBeUndefined();
  });
  it("needs a session", () => {
    expect(() => saveLexicon(as(null), {})).toThrow(/sign in/i);
    expect(() => ownLexicon(as(null))).toThrow(/sign in/i);
  });
});

describe("ruling 6: tier, founding and ambassador are admin-set and logged", () => {
  it("refuses members, the signed out and a pending account", () => {
    for (const who of [null, ANA, PEN]) expect(() => setMemberTier(as(who), { id: ANA, tier: "business" })).toThrow(/sign in|only/i);
    expect(ownLexicon(as(ANA)).tier).toBe("member");
  });
  it("lets an admin set them, with one audit_log row in the same change", () => {
    expect(setMemberTier(as(ADMIN), { id: ANA, tier: "business", founding: true, ambassador: true })).toEqual({ tier: "business", founding: true, ambassador: true });
    expect(lexiconDirectory(as(BEA)).find((c) => c.name === "Ana")).toMatchObject({ tier: "business", founding: true, ambassador: true });
    const log = db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind = 'member.tier'").all() as { detail: string }[];
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ actor_id: ADMIN, subject_type: "member", subject_id: ANA });
    expect(JSON.parse(log[0]!.detail)).toMatchObject({ from_tier: "member", tier: "business", founding: true, ambassador: true });
    expect(() => setMemberTier(as(ADMIN), { id: ANA, tier: "gold" })).toThrow(/Invalid/);
    expect(() => setMemberTier(as(ADMIN), { id: id("999"), tier: "guest" })).toThrow(/find/);
    expect(db.prepare("select count(*) as n from audit_log where kind = 'member.tier'").get()).toEqual({ n: 1 });
  });
  it("an admin's tier change takes the tier from her payment, in the same change as its audit row, so a later sync can't overwrite it", () => {
    const source = () => db.prepare("select tier, tier_source from profiles where id = ?").get(ANA);
    db.prepare("update profiles set tier_source = 'payment' where id = ?").run(ANA);
    const before = db.prepare("select max(id) as id from audit_log").get() as { id: number | null };
    setMemberTier(as(ADMIN), { id: ANA, founding: true });
    expect(source()).toMatchObject({ tier_source: "payment" });
    setMemberTier(as(ADMIN), { id: ANA, tier: "nonprofit" });
    expect(source()).toEqual({ tier: "nonprofit", tier_source: "admin" });
    const details = (db.prepare("select detail from audit_log where kind = 'member.tier' and id > ? order by id").all(before.id ?? 0) as { detail: string }[]).map((r) => JSON.parse(r.detail));
    expect(details[0]).not.toHaveProperty("tier_source");
    expect(details[1]).toMatchObject({ tier: "nonprofit", tier_source: "admin" });
    expect(() => setMemberTier(as(ADMIN), { id: ANA, tier: "gold" })).toThrow(/Invalid/);
    expect(source()).toEqual({ tier: "nonprofit", tier_source: "admin" });
  });
  it("defaults every approved member to tier member", () => {
    expect(ownLexicon(as(CORA))).toMatchObject({ tier: "member", founding: false, ambassador: false });
  });
});
