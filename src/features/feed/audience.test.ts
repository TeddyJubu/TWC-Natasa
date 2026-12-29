// Who can see it (migration 0096; Natasa's request, 2026-12-23): a post or an article for her constellation, every member
// or anyone with its link, through every read: the feed, a shared link, the public page, photos, covers, names and quotes.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "@/server/context.server";
import { openDb, type DB } from "@/server/db";
import { serveMedia } from "@/server/media";
import { postReach } from "@/server/reach";
import { memberArticles, myArticles, publishArticle, readArticle, saveArticle, unpublishArticle } from "@/features/articles/articles.server";
import { TINY } from "@/test/images";
import { audienceChoice, audienceChoices, widens } from "./audience";
import { createPost, feed, feedPost, love, publicPost, reply, type NewPost } from "./feed.server";
import { mentionable, setAudience } from "./social.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Nia and Noor in North Brooklyn, Wren in Western Queens, Gia a Guest there, Hope with no neighborhood, Ada the admin with
// none, Pen still pending.
const [NIA, NOOR, WREN, GIA, HOPE, ADA, PEN] = [1, 2, 3, 4, 5, 6, 7].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
const n = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const post = (who: string, body: string, extra: Partial<NewPost> = {}) => createPost(as(who), { kind: "update", body, photos: [], ...extra }).id;
const bodies = (who: string, input: object = {}) => feed(as(who), input).posts.map((p) => p.body).sort();
const media = (who: string | null, url: string) => serveMedia(db, as(who).actor, url, undefined, postReach(db, as(who).actor));
const code = (c: string) => expect.objectContaining({ status: 409, code: c });

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-audience-"))); vi.stubEnv("LEXICON_EVERYONE", ""); });
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db = openDb(":memory:");
  for (const [who, name, hood, tier] of [
    [NIA, "Nia Holt", "Greenpoint", "member"], [NOOR, "Noor Aziz", "Williamsburg", "member"], [WREN, "Wren Cole", "Astoria", "member"],
    [GIA, "Gia Moss", "Astoria", "guest"], [HOPE, "Hope Lee", null, "member"], [ADA, "Ada Admin", null, "member"], [PEN, "Pen Ding", "Greenpoint", "member"],
  ] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, '2026-01-01', '2026-01-01')`, who, name, `${who}@x.test`);
    run("update profiles set status = ?, directory_visible = ?, full_name = ?, neighborhood = ?, tier = ? where id = ?", who === PEN ? "pending" : "approved", who === ADA || who === PEN ? 0 : 1, name, hood, tier, who);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});

describe("a post", () => {
  it("stays in her constellation unless she says otherwise, and goes to every member or anyone when she does", () => {
    post(NIA, "Area"); post(NIA, "All", { audience: "members" }); post(NIA, "Open", { audience: "public" });
    expect(bodies(NOOR)).toEqual(["All", "Area", "Open"]);
    for (const who of [WREN, GIA, HOPE]) expect(bodies(who)).toEqual(["All", "Open"]);
    expect(bodies(ADA)).toEqual(["All", "Area", "Open"]);
    expect([NOOR, WREN].map((who) => feed(as(who), {}).week)).toEqual([3, 2]);
    expect(feed(as(WREN), {}).posts.map((p) => p.audience).sort()).toEqual(["members", "public"]);
    // By a member, by a search and by a tag, the same.
    expect(bodies(WREN, { by: n(NIA) })).toEqual(["All", "Open"]);
    expect(bodies(WREN, { q: "area" })).toEqual([]);
    expect(() => feed(as(PEN), {})).toThrow();
    expect(() => post(NIA, "x", { audience: "world" })).toThrow();
  });
  it("is liked and answered by whoever reads it, and by nobody else", () => {
    const [area, all] = [post(NIA, "Area"), post(NIA, "All", { audience: "members" })];
    expect(love(as(WREN), { postId: all, on: true }).loves).toBe(1);
    expect(reply(as(WREN), { postId: all, body: "Hi" })).toHaveLength(1);
    expect(() => reply(as(GIA), { postId: all, body: "Hi" })).toThrow(/Member/); // her plan, not the post
    for (const act of [() => love(as(WREN), { postId: area, on: true }), () => reply(as(WREN), { postId: area, body: "Hi" }), () => feedPost(as(WREN), { id: area })]) expect(act).toThrow(/removed/);
  });
  it("still needs a constellation, and names the right one only when it goes there", () => {
    expect(() => post(HOPE, "x", { audience: "public" })).toThrow(code("NO_CONSTELLATION"));
    expect(() => post(NIA, "x", { to: "wq" })).toThrow(code("AUDIENCE_CHANGED"));
    expect(post(NIA, "x", { to: "wq", audience: "members" })).toBeTruthy();
  });
  it("offers for @ only the members who will read it", () => {
    const names = (who: string, input: object) => mentionable(as(who), input).map((m) => m.name).sort();
    expect(names(NIA, {})).toEqual(["Noor Aziz"]);
    expect(names(NIA, { audience: "members" })).toEqual(["Gia Moss", "Hope Lee", "Noor Aziz", "Wren Cole"]);
    expect(names(NIA, { audience: "public" })).toEqual(names(NIA, { audience: "members" }));
    const named = (audience: string) => feedPost(as(NIA), { id: post(NIA, "Hi @Wren Cole", { audience, mentions: [n(WREN)] }) }).mentions?.map((m) => m.name) ?? [];
    expect([named("area"), named("members")]).toEqual([[], ["Wren Cole"]]);
  });
  it("leaves out of a wider post the narrower one it quotes", () => {
    const area = post(NIA, "Secret plans");
    const q = post(NIA, "See this", { quote: area, audience: "public" });
    expect(feedPost(as(NOOR), { id: q }).quote).toMatchObject({ body: "Secret plans" });
    expect(feedPost(as(WREN), { id: q }).quote).toBeNull();
    expect(publicPost(as(null), { id: q })).toMatchObject({ quotes: true });
    expect(JSON.stringify(publicPost(as(null), { id: q }))).not.toContain("Secret");
  });
});

describe("a post's public page", () => {
  it("answers anyone with a public post, and every other address with nothing at all", () => {
    const [area, all, open] = ["area", "members", "public"].map((audience) => post(NIA, audience, { audience }));
    for (const who of [null, PEN, WREN, NIA, ADA]) {
      expect(publicPost(as(who), { id: open })).toMatchObject({ id: open, body: "public", author: { name: "Nia Holt" } });
      expect([area, all, "nope"].map((p) => publicPost(as(who), { id: p }))).toEqual([null, null, null]);
    }
  });
  it("says nothing any other member did with it, and names no member who hasn't said yes to visitors", () => {
    const p = post(NIA, "Thanks @Noor Aziz and @Wren Cole! #bread", { audience: "public", mentions: [n(NOOR), n(WREN)], poll: { choices: ["Rye", "Wheat"], days: 1 } });
    love(as(WREN), { postId: p, on: true }); reply(as(WREN), { postId: p, body: "Private answer" });
    run("update profiles set directory_public = 1 where id = ?", NOOR);
    const read = publicPost(as(null), { id: p })!;
    expect(read.body).toBe("Thanks @Noor Aziz and a member! #bread");
    expect(Object.keys(read).sort()).toEqual(["author", "body", "choices", "createdAt", "id", "kind", "photos"]);
    expect(read.choices).toEqual(["Rye", "Wheat"]);
    expect(read.author).toEqual({ name: "Nia Holt" });
  });
  it("goes with her membership", () => {
    const p = post(NIA, "Open", { audience: "public" });
    run("update profiles set status = 'pending' where id = ?", NIA);
    expect(publicPost(as(null), { id: p })).toBeNull();
  });
});

describe("a photo", () => {
  it("goes where its post does, shuts with it, and is kept by no shared cache", () => {
    const p = post(NIA, "Bread", { photos: [{ bytes: TINY.png, alt: "A loaf" }] });
    const url = feedPost(as(NIA), { id: p }).photos[0]!.url;
    const seen = () => [null, PEN, WREN, NOOR, ADA].map((who) => media(who, url).status);
    expect(seen()).toEqual([404, 404, 404, 200, 200]);
    setAudience(as(NIA), { id: p, audience: "members" });
    expect(seen()).toEqual([404, 404, 200, 200, 200]);
    setAudience(as(NIA), { id: p, audience: "public" });
    expect(seen()).toEqual([200, 200, 200, 200, 200]);
    expect(media(null, url).headers.get("Cache-Control")).toBe("private, no-cache");
    setAudience(as(NIA), { id: p, audience: "area" });
    expect(seen()).toEqual([404, 404, 404, 200, 200]);
    // A public post of hers opens no other file in her folder.
    post(NIA, "Open", { audience: "public" });
    expect(media(null, url).status).toBe(404);
    setAudience(as(NIA), { id: p, audience: "public" });
    run("update profiles set status = 'pending' where id = ?", NIA);
    expect(media(null, url).status).toBe(404);
  });
});

describe("changing who can see a post", () => {
  it("is hers alone, both ways, long after she could edit its words", () => {
    const p = post(NIA, "Hello");
    run("update feed_posts set created_at = '2026-01-01T00:00:00.000Z' where id = ?", p);
    expect(setAudience(as(NIA), { id: p, audience: "public" })).toMatchObject({ id: p, audience: "public" });
    expect(publicPost(as(null), { id: p })).toBeTruthy();
    for (const who of [NOOR, WREN, ADA]) expect(() => setAudience(as(who), { id: p, audience: "area" })).toThrow(/your own/);
    expect(() => setAudience(as(null), { id: p, audience: "area" })).toThrow();
    expect(() => setAudience(as(NIA), { id: p, audience: "world" })).toThrow();
    expect(setAudience(as(NIA), { id: p, audience: "area" }).audience).toBe("area");
    expect([publicPost(as(null), { id: p }), bodies(WREN)]).toEqual([null, []]);
  });
  it("lets a member whose plan has lapsed close a post, never open one", () => {
    const p = post(NIA, "Hello", { audience: "members" });
    run("update profiles set tier = 'guest' where id = ?", NIA);
    expect(() => setAudience(as(NIA), { id: p, audience: "public" })).toThrow(/Member/);
    expect(setAudience(as(NIA), { id: p, audience: "area" }).audience).toBe("area");
  });
  it("is refused for an article's post, a Looking for, and a constellation she hasn't got", () => {
    const a = saveArticle(as(NIA), { title: "On bread", body: "Flour." });
    publishArticle(as(NIA), { id: a.id });
    const its = (db.prepare("select id from feed_posts where article_id = ?").get(a.id) as { id: string }).id;
    expect(() => setAudience(as(NIA), { id: its, audience: "public" })).toThrow(/in the article itself/);
    const p = post(NIA, "Hello", { audience: "members" });
    run("update feed_posts set looking_for = 1 where id = ?", p);
    expect(() => setAudience(as(NIA), { id: p, audience: "public" })).toThrow();
    run("update feed_posts set looking_for = 0 where id = ?", p); run("update profiles set neighborhood = null where id = ?", NIA);
    expect(() => setAudience(as(NIA), { id: p, audience: "area" })).toThrow(code("NO_CONSTELLATION"));
  });
  it("never makes a Looking for public", () => {
    const p = post(NIA, "Hello", { audience: "public" });
    run("update feed_posts set looking_for = 1 where id = ?", p);
    expect(publicPost(as(null), { id: p })).toBeNull();
  });
});

describe("an article", () => {
  const write = (audience?: string, extra: object = {}) => saveArticle(as(NIA), { title: "On bread", body: "Flour.", ...(audience ? { audience } : {}), ...extra });
  const read = (who: string | null, slug: string) => { const r = readArticle(as(who), slug); return r === null ? "gone" : "article" in r ? "read" : "elsewhere" in r ? "elsewhere" : "sign in"; };
  const readers = [null, PEN, WREN, NOOR, ADA];
  it("goes to every member unless she says otherwise, and its feed post with it", () => {
    const a = write();
    expect(a.audience).toBe("members");
    expect(readers.map((who) => read(who, a.slug))).toEqual(["gone", "gone", "gone", "gone", "gone"]); // a draft
    publishArticle(as(NIA), { id: a.id });
    expect(readers.map((who) => read(who, a.slug))).toEqual(["sign in", "sign in", "read", "read", "read"]);
    expect(bodies(WREN)).toEqual(["On bread"]);
    expect(feed(as(WREN), {}).posts[0]!.article).toMatchObject({ title: "On bread" });
  });
  it("for her constellation is read there only: the page, her profile's tab, the feed and the cover", () => {
    const a = write("area", { cover: TINY.png });
    publishArticle(as(NIA), { id: a.id });
    expect(readers.map((who) => read(who, a.slug))).toEqual(["sign in", "sign in", "elsewhere", "read", "read"]);
    expect([bodies(WREN), bodies(NOOR)]).toEqual([[], ["On bread"]]);
    const slug = `nia-holt-${n(NIA)}`;
    expect([WREN, NOOR].map((who) => memberArticles(as(who), { slug }).length)).toEqual([0, 1]);
    expect(readers.map((who) => media(who, a.cover!).status)).toEqual([404, 404, 404, 200, 200]);
    vi.stubEnv("LEXICON_EVERYONE", "on"); // opens every member's, never a constellation's
    expect(read(null, a.slug)).toBe("sign in");
    // Only one for every member goes to search with it: a public one is for whoever has its link.
    const indexable = () => (readArticle(as(null), a.slug) as { article: { indexable: boolean } }).article.indexable;
    write("members", { id: a.id }); expect(indexable()).toBe(true);
    write("public", { id: a.id }); expect(indexable()).toBe(false);
    vi.stubEnv("LEXICON_EVERYONE", "");
  });
  it("she makes public is read by anyone, cover and all, until she closes it or takes it down", () => {
    const a = write("public", { cover: TINY.png });
    expect(media(null, a.cover!).status).toBe(404); // a draft stays hers
    publishArticle(as(NIA), { id: a.id });
    expect(readers.map((who) => read(who, a.slug))).toEqual(["read", "read", "read", "read", "read"]);
    expect(readArticle(as(null), a.slug)).toMatchObject({ article: { cover: a.cover, audience: "public", indexable: false, author: { slug: undefined } } });
    expect(media(null, a.cover!).status).toBe(200);
    const its = (db.prepare("select id from feed_posts where article_id = ?").get(a.id) as { id: string }).id;
    expect(publicPost(as(null), { id: its })).toBeNull(); // it is read at the article's own address
    write("area", { id: a.id });
    expect([read(null, a.slug), read(WREN, a.slug), media(null, a.cover!).status, bodies(WREN)]).toEqual(["sign in", "elsewhere", 404, []]);
    write("public", { id: a.id }); unpublishArticle(as(NIA), { id: a.id });
    expect([read(null, a.slug), media(null, a.cover!).status]).toEqual(["gone", 404]);
  });
  it("once out, opens wider only on a plan that has articles, and closes on any", () => {
    const a = write("members"); publishArticle(as(NIA), { id: a.id });
    const tier = (db.prepare("select tier from profiles where id = ?").get(NIA) as { tier: string }).tier;
    run("update profiles set tier = 'guest' where id = ?", NIA);
    expect(() => write("public", { id: a.id })).toThrow(expect.objectContaining({ status: 403, code: "TIER_LOCKED" }));
    expect(read(null, a.slug)).toBe("sign in");
    expect(write("area", { id: a.id }).audience).toBe("area");
    expect(write(undefined, { id: a.id }).audience).toBe("area"); // her words stay hers to mend
    run("update profiles set tier = ? where id = ?", tier, NIA);
  });
  it("keeps her choice when only its words are saved, and needs a constellation for one of its own", () => {
    const a = write("public");
    expect(write(undefined, { id: a.id, was: myArticles(as(NIA)).articles[0]!.revision }).audience).toBe("public");
    expect(() => write("world")).toThrow();
    expect(() => saveArticle(as(HOPE), { title: "x", body: "y", audience: "area" })).toThrow(code("NO_CONSTELLATION"));
    expect([myArticles(as(NIA)).to, myArticles(as(HOPE)).to]).toEqual(["nb", null]);
  });
});

it("what was written before 0096 keeps who could read it", () => {
  run("insert into feed_posts (id, author_id, kind, body) values ('old', ?, 'update', 'Old')", NIA);
  run("insert into articles (id, author_id, slug, title, body) values ('old', ?, 'old', 'Old', 'Words')", NIA);
  expect(db.prepare("select (select audience from feed_posts) as post, (select audience from articles) as article").get()).toEqual({ post: "area", article: "members" });
  expect(() => run("update feed_posts set audience = 'everyone'")).toThrow(/constraint/i);
});

it("offers her constellation by name, and an admin with none only the wider two", () => {
  expect(audienceChoices("nb").map((c) => c.label)).toEqual(["North Brooklyn", "All of TWC", "Anyone with the link"]);
  expect(audienceChoices("everyone").map((c) => c.value)).toEqual(["members", "public"]);
  expect([audienceChoice("everyone", "area").value, audienceChoice(undefined, "area").to]).toEqual(["members", "your constellation"]);
  expect([widens("area", "members"), widens("public", "members"), widens("area", "area")]).toEqual([true, false, false]);
});
