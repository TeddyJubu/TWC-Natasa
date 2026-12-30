// The rest of what the feed does (migration 0093, social.server.ts): reposts, quotes, saved posts, polls, edits,
// mentions, likes on replies, mutes, reports, search and "new posts", each inside the feed's own rule: a post is read
// by whoever its writer chose, her constellation unless she says otherwise (audience.test.ts), and the Guest tier reads but adds nothing.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { setFollow } from "@/features/follows/follows.server";
import { createPost, deletePost, feed, feedNews, reply, type NewPost } from "./feed.server";
import { clearReports, editPost, loveReply, mentionable, mute, reportPost, repost, savePost, vote } from "./social.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, CORA, GIA, ADA, DORA] = ["a1", "b1", "c1", "d1", "e1", "f1"].map(id);
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
const n = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
function member(who: string, name: string, hood: string) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, '2026-01-01', '2026-01-01')`, who, name, `${who}@x.test`);
  run("update profiles set status = 'approved', directory_visible = 1, full_name = ?, neighborhood = ? where id = ?", name, hood, who);
}
let clock = 0;
/** A post a minute after the one before, all of them today. */
const post = (who: string, body: string, extra: Partial<NewPost> = {}) => {
  const p = createPost(as(who), { kind: "update", body, photos: [], ...extra }).id;
  run("update feed_posts set created_at = ? where id = ?", stamp(), p);
  return p;
};
const stamp = () => new Date(Date.now() - 50 * 60_000 + ++clock * 1000).toISOString();
const bodies = (who: string, input: object = {}) => feed(as(who), input).posts.map((p) => p.body);
const one = (who: string, postId: string) => feed(as(who), {}).posts.find((p) => p.id === postId)!;
const bell = (who: string) => (db.prepare("select kind from notifications where user_id = ? order by id").all(who) as { kind: string }[]).map((r) => r.kind);
const GONE = /That post has been removed/;

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-social-"))); vi.stubEnv("APP_URL", "https://club.test"); vi.stubEnv("NOTIFY_NEW", "on"); });
beforeEach(() => {
  db = openDb(":memory:"); clock = 0;
  member(ANA, "Ana Lima", "Astoria"); member(BEA, "Bea Ruiz", "Sunnyside"); // both Western Queens
  member(CORA, "Cora Park", "Greenpoint"); // North Brooklyn
  member(GIA, "Gia Moss", "Astoria"); run("update profiles set tier = 'guest' where id = ?", GIA);
  member(DORA, "Dora Bell", "Astoria");
  member(ADA, "Ada Admin", "Greenpoint"); run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});
afterAll(() => vi.unstubAllEnvs());

it("keeps every one of them inside the constellation: another one's member gets the missing post's answer", () => {
  const p = post(ANA, "Hello", { poll: { choices: ["a", "b"], days: 1 } });
  const answer = reply(as(BEA), { postId: p, body: "Hi" })[0]!.id;
  for (const act of [
    () => repost(as(CORA), { postId: p, on: true }), () => savePost(as(CORA), { postId: p, on: true }), () => vote(as(CORA), { postId: p, choice: 0 }),
    () => loveReply(as(CORA), { replyId: answer, on: true }), () => reportPost(as(CORA), { postId: p, reason: "other" }), () => editPost(as(CORA), { id: p, body: "x" }),
    () => mentionable(as(CORA), { postId: p }), () => createPost(as(CORA), { kind: "update", body: "x", photos: [], quote: p }),
  ]) expect(act).toThrow(GONE);
});

it("lets the Guest tier save, vote and report, but not repost, quote, edit or name anyone", () => {
  const p = post(ANA, "Hello", { poll: { choices: ["a", "b"], days: 1 } });
  expect(savePost(as(GIA), { postId: p, on: true })).toEqual({ saved: true });
  expect(vote(as(GIA), { postId: p, choice: 1 }).voted).toBe(1);
  expect(reportPost(as(GIA), { postId: p, reason: "other" })).toEqual({ reported: true });
  for (const act of [() => repost(as(GIA), { postId: p, on: true }), () => createPost(as(GIA), { kind: "update", body: "x", photos: [], quote: p }), () => editPost(as(GIA), { id: p, body: "x" }), () => mentionable(as(GIA), {})])
    expect(act).toThrow(/Member/);
});

describe("reposts", () => {
  it("bring a post back to the top once, with who passed it on, and taking it back returns it to its place", () => {
    const old = post(ANA, "Old"); post(ANA, "New");
    expect(repost(as(BEA), { postId: old, on: true })).toEqual({ reposts: 1, reposted: true });
    expect(repost(as(BEA), { postId: old, on: true })).toEqual({ reposts: 1, reposted: true });
    expect(bodies(DORA)).toEqual(["Old", "New"]);
    expect(one(DORA, old).repostedBy).toEqual({ name: "Bea Ruiz" });
    expect(one(BEA, old).repostedBy).toEqual({ name: "You", you: true });
    expect(bell(ANA)).toEqual(["feed.repost"]);
    repost(as(BEA), { postId: old, on: false });
    expect(bodies(DORA)).toEqual(["New", "Old"]);
  });
  it("are never of her own post, and a member no longer in passes nothing on", () => {
    const p = post(ANA, "Mine");
    expect(() => repost(as(ANA), { postId: p, on: true })).toThrow("That’s your own post.");
    repost(as(BEA), { postId: p, on: true });
    run("update profiles set status = 'pending' where id = ?", BEA);
    expect(one(DORA, p)).toMatchObject({ reposts: 0 });
    expect(one(DORA, p).repostedBy).toBeUndefined();
  });
  it("reach a follower's Following list, which holds nothing else of a writer she doesn't follow", () => {
    const p = post(ANA, "Passed on"); post(ANA, "Not passed on");
    setFollow(as(DORA), { member: n(BEA), on: true });
    expect(bodies(DORA, { scope: "following" })).toEqual([]);
    repost(as(BEA), { postId: p, on: true });
    expect(bodies(DORA, { scope: "following" })).toEqual(["Passed on"]);
  });
  it("page without skipping or repeating a post", () => {
    const ids = Array.from({ length: 25 }, (_, i) => post(ANA, `Post ${i}`));
    repost(as(BEA), { postId: ids[0]!, on: true }); repost(as(BEA), { postId: ids[12]!, on: true });
    const first = feed(as(DORA), {}), second = feed(as(DORA), { cursor: first.next });
    const seen = [...first.posts, ...second.posts].map((p) => p.id);
    expect([seen.length, new Set(seen).size, second.next]).toEqual([25, 25, null]);
  });
});

describe("quotes", () => {
  it("carry the post under her words, and say so when it is gone", () => {
    const p = post(ANA, "The first");
    const q = post(BEA, "Go", { quote: p });
    expect(one(DORA, q).quote).toMatchObject({ id: p, body: "The first", author: { name: "Ana Lima" } });
    expect(bell(ANA)).toEqual(["feed.quote"]);
    deletePost(as(ANA), { id: p });
    expect(one(DORA, q).quote).toBeNull();
    expect(one(DORA, p)).toBeUndefined();
  });
  it("show a reader from another constellation, who reads the quote, nothing of the post", () => {
    const p = post(ANA, "Only for Western Queens");
    const q = post(BEA, "Go", { quote: p });
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", BEA); // she moved: her posts now go to North Brooklyn
    expect(one(CORA, q).quote).toBeNull();
  });
});

it("saves privately, newest saved first, and a deleted post leaves the list", () => {
  const [a, b] = [post(ANA, "A"), post(ANA, "B")];
  savePost(as(BEA), { postId: b, on: true }); run("update feed_saves set created_at = '2026-01-01T00:00:00.000Z'");
  savePost(as(BEA), { postId: a, on: true });
  expect(bodies(BEA, { scope: "saved" })).toEqual(["A", "B"]);
  expect(bodies(DORA, { scope: "saved" })).toEqual([]);
  expect(bell(ANA)).toEqual([]);
  savePost(as(BEA), { postId: a, on: false }); deletePost(as(ANA), { id: b });
  expect(bodies(BEA, { scope: "saved" })).toEqual([]);
});

describe("polls", () => {
  const ask = (days = 1) => post(ANA, "Which?", { poll: { choices: ["Bread", " Cake "], days } });
  it("take one vote each, and keep the result from a member until she has voted", () => {
    const p = ask();
    expect(one(BEA, p).poll).toMatchObject({ choices: ["Bread", "Cake"], total: 0, voted: null });
    vote(as(DORA), { postId: p, choice: 1 });
    expect(one(BEA, p).poll).toMatchObject({ total: 1 });
    expect(one(BEA, p).poll!.votes).toBeUndefined();
    expect(one(ANA, p).poll!.votes).toEqual([0, 1]); // her own poll
    expect(vote(as(BEA), { postId: p, choice: 0 })).toMatchObject({ total: 2, voted: 0, votes: [1, 1] });
    expect(() => vote(as(BEA), { postId: p, choice: 1 })).toThrow(/already voted/);
  });
  it("close on time, and then show everyone the result", () => {
    const p = ask();
    run("update feed_posts set poll = json_set(poll, '$.closes', '2026-01-01T00:00:00.000Z') where id = ?", p);
    expect(() => vote(as(BEA), { postId: p, choice: 0 })).toThrow("This poll has closed.");
    expect(one(BEA, p).poll).toMatchObject({ closed: true, votes: [0, 0] });
  });
  it("refuse a bad shape, a choice that isn't there, and a post without one", () => {
    const make = (poll: unknown, body = "Q") => () => createPost(as(ANA), { kind: "update", body, photos: [], poll });
    expect(make({ choices: ["a"], days: 1 })).toThrow(/2 to 4/);
    expect(make({ choices: ["a", "b", "c", "d", "e"], days: 1 })).toThrow(/2 to 4/);
    expect(make({ choices: ["a", "A"], days: 1 })).toThrow(/the same/);
    expect(make({ choices: ["a", "b"], days: 90 })).toThrow();
    expect(make({ choices: ["a", "b"], days: 1 }, " ")).toThrow(/question/);
    for (const choice of [2, -1, 0.5, "0"]) expect(() => vote(as(BEA), { postId: ask(), choice })).toThrow();
    expect(() => vote(as(BEA), { postId: post(ANA, "None"), choice: 0 })).toThrow();
  });
});

describe("editing", () => {
  it("changes her own words within the hour and says so", () => {
    const p = post(ANA, "Frist");
    expect(one(ANA, p).editUntil).toBeTruthy();
    expect(one(BEA, p).editUntil).toBeUndefined();
    expect(editPost(as(ANA), { id: p, body: "First" })).toMatchObject({ body: "First", edited: true });
    expect(one(BEA, p)).toMatchObject({ body: "First", edited: true });
  });
  it("is refused after the hour, for another member's post (an admin's too), for a poll, and for nothing written", () => {
    const p = post(ANA, "Hello");
    expect(() => editPost(as(BEA), { id: p, body: "x" })).toThrow(/your own posts/);
    expect(() => editPost(as(ADA), { id: p, body: "x" })).toThrow(/your own posts/);
    expect(() => editPost(as(ANA), { id: p, body: "  " })).toThrow(/Write something/);
    expect(() => editPost(as(ANA), { id: p, body: "x" }, Date.now() + 3_600_000)).toThrow(/for an hour/);
    expect(() => editPost(as(ANA), { id: post(ANA, "Q", { poll: { choices: ["a", "b"], days: 1 } }), body: "x" })).toThrow(/can’t be edited/);
    expect(one(BEA, p).body).toBe("Hello");
  });
});

describe("naming a member with @", () => {
  it("links and tells those picked who read the post, and nobody else", () => {
    const p = post(ANA, "Thanks @Bea Ruiz and @Cora Park, not @Dora Bell", { mentions: [n(BEA), n(CORA)] });
    expect(one(DORA, p).mentions).toEqual([{ name: "Bea Ruiz", slug: `bea-ruiz-${n(BEA)}` }]); // Cora can't read it; Dora wasn't picked
    expect([bell(BEA), bell(CORA), bell(DORA)]).toEqual([["feed.mention"], [], []]);
  });
  it("drops a name that isn't in the words; an edit tells only the new one", () => {
    const p = post(ANA, "Thanks @Bea Ruiz", { mentions: [n(BEA), n(DORA)] });
    expect(bell(DORA)).toEqual([]);
    editPost(as(ANA), { id: p, body: "Thanks @Bea Ruiz and @Dora Bell", mentions: [n(BEA), n(DORA)] });
    expect([bell(BEA), bell(DORA)]).toEqual([["feed.mention"], ["feed.mention"]]);
    expect(editPost(as(ANA), { id: p, body: "Thanks @Dora Bell" }).mentions).toHaveLength(1);
  });
  it("tells a post's author of a reply once, not again as a mention, and leaves a member who muted the writer alone", () => {
    const p = post(ANA, "Hello");
    reply(as(BEA), { postId: p, body: "@Ana Lima yes", mentions: [n(ANA)] });
    expect(bell(ANA)).toEqual(["feed.reply"]);
    mute(as(DORA), { member: n(BEA), on: true });
    reply(as(BEA), { postId: p, body: "@Dora Bell see", mentions: [n(DORA)] });
    expect(bell(DORA)).toEqual([]);
  });
  it("offers the members who will read it", () => {
    const names = (input: object) => mentionable(as(BEA), input).map((m) => m.name);
    expect(names({})).toEqual(expect.arrayContaining(["Ana Lima", "Dora Bell"]));
    expect(names({})).not.toContain("Cora Park");
    expect(names({})).not.toContain("Bea Ruiz");
    expect(names({ postId: post(ANA, "x") })[0]).toBe("Ana Lima"); // whom a reply most often names
  });
});

it("likes a reply once, and tells its writer", () => {
  const p = post(ANA, "Hello"), r = reply(as(BEA), { postId: p, body: "Hi" })[0]!.id;
  expect(loveReply(as(DORA), { replyId: r, on: true })).toEqual({ loves: 1, loved: true });
  expect(loveReply(as(DORA), { replyId: r, on: true })).toEqual({ loves: 1, loved: true });
  expect(bell(BEA)).toEqual(["feed.reply_love"]);
  expect(loveReply(as(DORA), { replyId: r, on: false })).toEqual({ loves: 0, loved: false });
});

describe("muting", () => {
  it("keeps her posts and what she passes on out of the feed, but not out of her page or a search", () => {
    const a = post(ANA, "From Ana"); post(BEA, "From Bea");
    run("update feed_posts set created_at = '2026-01-01T00:00:00.000Z' where id = ?", a);
    repost(as(BEA), { postId: a, on: true });
    expect(mute(as(DORA), { member: n(BEA), on: true })).toEqual({ muted: true });
    expect(bodies(DORA)).toEqual(["From Ana"]);
    expect(one(DORA, a).repostedBy).toBeUndefined();
    expect(feed(as(DORA), {}).muted).toMatchObject([{ name: "Bea Ruiz", number: n(BEA) }]);
    expect(bodies(DORA, { by: n(BEA) })).toContain("From Bea");
    expect(bodies(DORA, { q: "bea" })).toContain("From Bea");
    expect(bodies(ANA)).toContain("From Bea");
    mute(as(DORA), { member: n(BEA), on: false });
    expect(bodies(DORA)).toContain("From Bea");
  });
  it("is never of herself, or of a member she can't reach", () => {
    expect(() => mute(as(ANA), { member: n(ANA), on: true })).toThrow("That’s you.");
    expect(() => mute(as(ANA), { member: 9999, on: true })).toThrow(/couldn’t find/);
  });
});

describe("reports", () => {
  it("tell the admins once, show them why and never who, and go when an admin keeps the post", () => {
    const p = post(ANA, "Buy now");
    reportPost(as(BEA), { postId: p, reason: "selling" }); reportPost(as(DORA), { postId: p, reason: "selling" }); reportPost(as(DORA), { postId: p, reason: "unkind" });
    expect(bell(ADA)).toEqual(["admin.feed_report"]);
    const seen = feed(as(ADA), { filter: "reported" });
    expect(seen.reported).toBe(1);
    expect(seen.posts[0]!.reports!.count).toBe(2);
    expect(JSON.stringify(seen.posts[0])).not.toMatch(/Bea Ruiz|Dora Bell/);
    expect(one(ANA, p).reports).toBeUndefined();
    expect(feed(as(ANA), {}).reported).toBeUndefined();
    expect(() => feed(as(BEA), { filter: "reported" })).toThrow();
    expect(() => clearReports(as(BEA), { postId: p })).toThrow();
    expect(clearReports(as(ADA), { postId: p })).toEqual({ cleared: 2 });
    expect(feed(as(ADA), { filter: "reported" }).posts).toEqual([]);
    expect(db.prepare("select kind, subject_id from audit_log where kind = 'feed.reports_cleared'").all().map((r) => ({ ...r }))).toEqual([{ kind: "feed.reports_cleared", subject_id: p }]);
    expect(bodies(BEA)).toEqual(["Buy now"]);
  });
  it("are never of her own post, or for a reason nobody offered", () => {
    const p = post(ANA, "Mine");
    expect(() => reportPost(as(ANA), { postId: p, reason: "other" })).toThrow(/your own post/);
    expect(() => reportPost(as(BEA), { postId: p, reason: "because" })).toThrow();
  });
});

describe("finding posts", () => {
  it("reads a post, its writer, its replies and its poll for words, and only whole tags for a #tag", () => {
    const p = post(ANA, "Bread stall #PopUp"); post(BEA, "Something #popupshop", { poll: { choices: ["Rye", "Oat"], days: 1 } });
    reply(as(DORA), { postId: p, body: "I have flour" });
    expect(bodies(DORA, { q: "flour" })).toEqual(["Bread stall #PopUp"]);
    expect(bodies(DORA, { q: "ruiz" })).toEqual(["Something #popupshop"]);
    expect(bodies(DORA, { q: "rye" })).toEqual(["Something #popupshop"]);
    expect(bodies(DORA, { q: "#popup" })).toEqual(["Bread stall #PopUp"]);
    expect(bodies(CORA, { q: "bread" })).toEqual([]);
    expect(bodies(DORA, { q: "%" })).toEqual([]);
    expect(feed(as(DORA), {}).tags).toEqual([{ tag: "popup", posts: 1 }, { tag: "popupshop", posts: 1 }]);
    expect(feed(as(CORA), {}).tags).toEqual([]);
  });
  it("lets a member search 60 times a minute, and still read her feed after", () => {
    member(id("99"), "Lot Ofsearches", "Astoria");
    for (let i = 0; i < 60; i++) feed(as(id("99")), { q: "x" });
    expect(() => feed(as(id("99")), { q: "x" })).toThrow(/a lot of searches/);
    expect(feed(as(id("99")), {}).posts).toEqual([]);
  });
  it("gives one member's posts with what she passed on, and a 404 for a number the reader can't reach", () => {
    const a = post(ANA, "From Ana"); post(DORA, "From Dora"); post(BEA, "From Bea");
    repost(as(BEA), { postId: a, on: true });
    const hers = feed(as(DORA), { by: n(BEA) });
    expect(hers.posts.map((p) => p.body)).toEqual(["From Ana", "From Bea"]);
    expect(hers.member).toMatchObject({ name: "Bea Ruiz", number: n(BEA) });
    expect(() => feed(as(DORA), { by: 9999 })).toThrow(/couldn’t find/);
  });
});

it("counts what others posted or passed on since the page was read, never her own", () => {
  const a = post(ANA, "One");
  const { top } = feed(as(DORA), {});
  expect(feedNews(as(DORA), { top })).toEqual({ count: 0, faces: [] });
  post(DORA, "Mine"); post(BEA, "Two"); repost(as(BEA), { postId: a, on: true });
  expect(feedNews(as(DORA), { top })).toMatchObject({ count: 2 });
  expect(feedNews(as(CORA), { top })).toEqual({ count: 0, faces: [] });
});
