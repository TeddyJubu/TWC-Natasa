// Who reads whom by constellation (reach.ts; owner's request, 2026-12-24), through every read and write that names a member
// or a post: a free (guest) member reads her own constellation, every paid plan and admins all five, and a post stays in its
// writer's constellation on every plan unless she shares it wider (src/features/feed/audience.test.ts).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import type { Ctx } from "./context.server";
import { serveMedia } from "./media";
import { areaNames, constellationOf, feedWriters, postReach, postsTo, reachOf, readsMember } from "./reach";
import { viewer } from "@/features/auth/viewer.server";
import { memberArticles, publishArticle, readArticle, saveArticle } from "@/features/articles/articles.server";
import { bookCoffee } from "@/features/coffee/coffee.server";
import { createPost, deleteReply, feed, feedPost, love, reply } from "@/features/feed/feed.server";
import { guestbook, writeGuestbookNote } from "@/features/guestbook/guestbook.server";
import { introduce } from "@/features/introductions/introductions.server";
import { lexiconDirectory, lexiconProfile } from "@/features/lexicon/lexicon.server";
import { marketTab, saveMarketItem } from "@/features/market/market.server";
import { directory, intros, memberPage } from "@/features/members/members.server";
import { TINY } from "@/test/images";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Nia and Noor in North Brooklyn, Wren in Western Queens, Bo (Business) and Pax (Nonprofit) in Uptown Manhattan,
// Hope with no neighborhood yet, Ada the admin with none, Pen pending; on the guest tier Gia in North Brooklyn, Gwen in
// Western Queens and Greta with no neighborhood.
const [NIA, NOOR, WREN, BO, PAX, HOPE, GIA, ADA, PEN, GWEN, GRETA] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const cat = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const slug = (who: string) => `m-${cat(who)}`;
const apply = (who: string, area: string, status: string) =>
  run("insert into applications (user_id, email, full_name, neighborhood, answers, status) values (?, ?, 'X', 'Astoria', ?, ?)", who, `${who}@x.test`, JSON.stringify({ area }), status);

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-reach-"))); });
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db = openDb(":memory:");
  const at = new Date().toISOString();
  run("insert into neighborhoods (slug, name, color, sort_order) values ('upper-west-side', 'Upper West Side', '#123456', 99)");
  for (const [who, name, hood, tier] of [
    [NIA, "Nia", "Greenpoint", "member"], [NOOR, "Noor", "Williamsburg", "member"], [WREN, "Wren", "Astoria", "member"],
    [BO, "Bo", "Upper West Side", "business"], [PAX, "Pax", "Upper West Side", "nonprofit"], [HOPE, "Hope", null, "member"],
    [GIA, "Gia", "Greenpoint", "guest"], [ADA, "Ada", null, "member"], [PEN, "Pen", "Greenpoint", "member"],
    [GWEN, "Gwen", "Astoria", "guest"], [GRETA, "Greta", null, "guest"],
  ] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, at, at);
    run("update profiles set status = ?, directory_visible = ?, full_name = ?, neighborhood = ?, tier = ? where id = ?", who === PEN || who === ADA ? "pending" : "approved", who === ADA ? 0 : 1, name, hood, tier, who);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});

describe("her constellation", () => {
  // Owner's request, 2026-12-24: a member's place shows as one of the five areas, never her neighborhood.
  it("is the name shown for her place, and nothing while she has none", () => {
    expect([NIA, NOOR, WREN, BO, HOPE].map(areaNames(db))).toEqual(["North Brooklyn", "North Brooklyn", "Western Queens", "Uptown Manhattan", ""]);
  });
  it("is her neighborhood's, or her approved application's area until she picks one", () => {
    expect([NIA, NOOR, WREN, BO, HOPE].map((who) => constellationOf(db, who))).toEqual(["nb", "nb", "wq", "uptown", undefined]);
    apply(HOPE, "Manhattan", "pending");
    expect(constellationOf(db, HOPE)).toBeUndefined();
    apply(HOPE, "Queens", "approved");
    expect(constellationOf(db, HOPE)).toBe("wq");
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", HOPE);
    expect(constellationOf(db, HOPE)).toBe("nb");
    expect(viewer(as(HOPE)).constellation).toBe("nb");
    expect(viewer(as(PEN)).constellation).toBeUndefined();
  });
});

describe("members: a free member reads her own constellation, every paid plan and admins all five", () => {
  const LISTED = ["Nia", "Noor", "Wren", "Bo", "Pax", "Hope", "Gia", "Gwen", "Greta"];
  it.each([
    ["a Guest", GIA, ["Nia", "Noor", "Gia"]], ["a Guest elsewhere", GWEN, ["Gwen", "Wren"]], ["a Guest with no neighborhood", GRETA, ["Greta"]],
    ["a Member", NIA, LISTED], ["a Member with no neighborhood", HOPE, LISTED],
    ["Business", BO, LISTED], ["Nonprofit", PAX, LISTED], ["an admin", ADA, LISTED], ["a pending account", PEN, []],
  ])("the directory, for %s", (_who, reader, names) => {
    expect(lexiconDirectory(as(reader)).map((c) => c.name).sort()).toEqual([...names].sort());
    expect(directory(as(reader)).map((m) => m.name).sort()).toEqual([...names].sort());
  });
  it("a page, and everything on it, is a page that doesn't exist to a Guest elsewhere", () => {
    saveMarketItem(as(WREN), { kind: "give", title: "Lamp" });
    const article = saveArticle(as(WREN), { title: "On bread", body: "Words." });
    publishArticle(as(WREN), { id: article.id });
    const opens = (reader: string) => [
      lexiconProfile(as(reader), slug(WREN)) !== null, memberPage(as(reader), cat(WREN)) !== null, guestbook(as(reader), slug(WREN)) !== null,
      marketTab(as(reader), slug(WREN)) !== null, memberArticles(as(reader), { slug: slug(WREN) }).length === 1, readsMember(db, as(reader).actor, WREN),
    ];
    expect(opens(GIA)).toEqual([false, false, false, false, false, false]);
    expect(opens(GRETA)).toEqual([false, false, false, false, false, false]);
    for (const who of [GWEN, NIA, HOPE, BO, PAX, ADA, WREN]) expect(opens(who)).toEqual([true, true, true, true, true, true]);
    // An article is still every member's to read, without the way to a page she can't open.
    const read = readArticle(as(GIA), article.slug) as { article: { author: { slug?: string } } };
    expect(read.article.author.slug).toBeUndefined();
  });
  it("the area an approved application came through places her on her card and in a constellation-only tab, until she picks a neighborhood", () => {
    apply(HOPE, "Queens", "approved");
    const card = (reader: string) => lexiconDirectory(as(reader)).find((c) => c.name === "Hope");
    expect([card(WREN), card(BO), card(HOPE)].map((c) => [c?.constellation, c?.neighborhood])).toEqual([["wq", ""], ["wq", ""], ["wq", ""]]);
    expect(card(GIA)).toBeUndefined();
    run("update profiles set market_visibility = 'constellation', guestbook_visibility = 'constellation' where id in (?, ?)", HOPE, WREN);
    for (const who of [HOPE, WREN]) saveMarketItem(as(who), { kind: "give", title: "Lamp" });
    const reads = (reader: string, owner: string) => [marketTab(as(reader), slug(owner)) !== null, guestbook(as(reader), slug(owner)) !== null];
    expect([reads(WREN, HOPE), reads(HOPE, WREN), reads(BO, HOPE)]).toEqual([[true, true], [true, true], [false, false]]);
  });
  it("a tab open to everyone is still closed to a Guest elsewhere, with the Lexicon's Everyone switch on", () => {
    vi.stubEnv("LEXICON_EVERYONE", "on");
    try {
      run("update profiles set market_visibility = 'everyone', guestbook_visibility = 'everyone' where id = ?", WREN);
      saveMarketItem(as(WREN), { kind: "give", title: "Lamp" });
      const opens = (who: string) => [marketTab(as(who), slug(WREN)) !== null, guestbook(as(who), slug(WREN)) !== null];
      expect([opens(GIA), opens(NIA), opens(BO), opens(WREN)]).toEqual([[false, false], [true, true], [true, true], [true, true]]);
    } finally {
      vi.stubEnv("LEXICON_EVERYONE", "");
    }
  });
  it("she meets, writes to, asks for a coffee and introduces only members she can read", () => {
    expect(intros(as(GIA), null).map((m) => m.name).sort()).toEqual(["Nia", "Noor"]);
    // Reading her neighbors gives a Guest none of the ways to write to them, which come with Member.
    for (const write of [() => writeGuestbookNote(as(GIA), { slug: slug(NIA), body: "Hi" }), () => bookCoffee(as(GIA), { member: cat(NIA) }), () => introduce(as(GIA), { a: cat(NIA), b: cat(NOOR) })]) {
      expect(write).toThrow(/comes with Member|come with a paid/);
    }
    expect(bookCoffee(as(NIA), { member: cat(WREN) })).toEqual({ sent: true });
    expect(introduce(as(BO), { a: cat(NOOR), b: cat(WREN) })).toEqual({ sent: true });
  });
  it("is asked of the constellation, and never of a visitor", () => {
    expect([reachOf(db, null)(NIA), postReach(db, null)(NIA), readsMember(db, null, NIA)]).toEqual([false, false, false]);
    expect([reachOf(db, as(GRETA).actor)(GRETA), reachOf(db, as(GRETA).actor)(ADA)]).toEqual([true, false]); // two members without one share nothing
  });
});

describe("feed posts stay in the writer's constellation, on every plan; admins read them all", () => {
  const post = (who: string, body: string, photos: { bytes: Uint8Array; alt: string }[] = []) => createPost(as(who), { kind: "update", body, photos }).id;
  const bodies = (who: string) => feed(as(who), {}).posts.map((p) => p.body).sort();
  it("the list and the week's count", () => {
    post(NIA, "From Nia"); post(WREN, "From Wren"); post(BO, "From Bo");
    expect(bodies(NIA)).toEqual(["From Nia"]);
    expect(bodies(NOOR)).toEqual(["From Nia"]);
    expect(bodies(GIA)).toEqual(["From Nia"]);
    expect(bodies(WREN)).toEqual(["From Wren"]);
    expect(bodies(PAX)).toEqual(["From Bo"]);
    expect(bodies(BO)).toEqual(["From Bo"]); // Business too
    expect(bodies(HOPE)).toEqual([]);
    expect(bodies(ADA)).toEqual(["From Bo", "From Nia", "From Wren"]);
    expect([NOOR, HOPE, ADA].map((who) => feed(as(who), {}).week)).toEqual([1, 0, 3]);
    expect(feedWriters(db, as(ADA).actor!)).toBeNull();
  });
  it("a shared link, a love, a reply and a photo", () => {
    const p = post(NIA, "Bread", [{ bytes: TINY.png, alt: "A loaf" }]);
    const url = feed(as(NIA), {}).posts[0]!.photos[0]!.url;
    const photo = (who: string | null) => serveMedia(db, as(who).actor, url, undefined, postReach(db, as(who).actor)).status;
    for (const who of [WREN, BO, HOPE]) {
      expect(() => feedPost(as(who), { id: p })).toThrow(/removed/);
      expect(() => love(as(who), { postId: p, on: true })).toThrow(/removed/);
      expect(() => reply(as(who), { postId: p, body: "Hi" })).toThrow(/removed/);
      expect(photo(who)).toBe(404);
    }
    expect(feedPost(as(NOOR), { id: p }).body).toBe("Bread");
    expect(love(as(NOOR), { postId: p, on: true }).loves).toBe(1);
    expect(reply(as(ADA), { postId: p, body: "Lovely" })).toHaveLength(1);
    expect([NIA, NOOR, ADA].map(photo)).toEqual([200, 200, 200]);
    expect(photo(null)).toBe(404);
  });
  it("a member with no neighborhood picks one before she posts; an admin with none writes to every member", () => {
    expect([NIA, BO, HOPE, ADA].map((who) => postsTo(db, as(who).actor!))).toEqual(["nb", "uptown", null, "everyone"]);
    expect(feed(as(HOPE), {}).to).toBeNull();
    expect(() => post(HOPE, "Hello")).toThrow(/Choose your neighborhood/);
    post(ADA, "From the club");
    for (const who of [NIA, WREN, BO, HOPE, GIA]) expect(bodies(who)).toEqual(["From the club"]);
    run("update profiles set neighborhood = 'Astoria' where id = ?", ADA); // with one of her own her posts go there
    expect([bodies(WREN), bodies(NIA)]).toEqual([["From the club"], []]);
  });
  it("posts follow her when she moves", () => {
    post(NIA, "From Nia");
    run("update profiles set neighborhood = 'Astoria' where id = ?", NIA);
    expect([bodies(NOOR), bodies(WREN), bodies(NIA)]).toEqual([[], ["From Nia"], ["From Nia"]]);
  });
  it("a composer that named her old constellation posts nothing", () => {
    const send = (to?: unknown) => createPost(as(NIA), { kind: "update", body: "Hello", photos: [], to });
    run("update profiles set neighborhood = 'Astoria' where id = ?", NIA);
    for (const to of ["nb", "everyone", ""]) expect(() => send(to)).toThrow(expect.objectContaining({ status: 409, code: "AUDIENCE_CHANGED" }));
    expect(bodies(ADA)).toEqual([]);
    send("wq");
    send(); // a page opened before the composer said it
    expect(bodies(WREN)).toEqual(["Hello", "Hello"]);
  });
  it("after a move she may still take back her reply, and reads none of the others", () => {
    const p = post(NIA, "Bread");
    reply(as(NIA), { postId: p, body: "Nia's" });
    const own = () => reply(as(NOOR), { postId: p, body: "Noor's" }).find((r) => r.body === "Noor's")!.id;
    expect(deleteReply(as(NOOR), { id: own() }).map((r) => r.body)).toEqual(["Nia's"]);
    const left = own();
    run("update profiles set neighborhood = 'Astoria' where id = ?", NOOR);
    expect(deleteReply(as(NOOR), { id: left })).toEqual([]);
    expect(feedPost(as(NIA), { id: p }).replies.map((r) => r.body)).toEqual(["Nia's"]);
  });
});
