// Following (owner's decision, 2026-12-21; migration 0087): who may follow whom, that it is private, that it goes with
// either account, and what the feed's Following view reads. A post stays in its writer's constellation (reach.ts), so
// only members of the follower's own constellation can be followed, on every plan.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { createPost, feed } from "@/features/feed/feed.server";
import { lexiconProfile } from "@/features/lexicon/lexicon.server";
import { myFollows, setFollow } from "./follows.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Nia, Noor and Nell in North Brooklyn, Wren in Western Queens, Bo (Business) in Uptown Manhattan, Gia on the guest tier in
// North Brooklyn, Ada the admin with no membership, Pen pending, Una approved but unlisted, Hope with no neighborhood yet.
const [NIA, NOOR, NELL, WREN, BO, GIA, ADA, PEN, UNA, HOPE] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const count = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const cat = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const follow = (who: string, to: string, on = true) => setFollow(as(who), { member: cat(to), on });
/** Each post a second after the last, so "newest first" has no ties to break. */
let tick = 0;
const post = (who: string, body: string, kind = "update") => {
  const postId = createPost(as(who), { kind, body, photos: [] }).id;
  run("update feed_posts set created_at = ? where id = ?", new Date(Date.UTC(2026, 11, 1) + ++tick * 1000).toISOString(), postId);
  return postId;
};
const following = (who: string, extra: Record<string, unknown> = {}) => feed(as(who), { scope: "following", ...extra }).posts.map((p) => p.body);
const rows = (who: string) => db.prepare("select followed_id from follows where follower_id = ? order by created_at, followed_id").all(who).map((r) => (r as { followed_id: string }).followed_id);

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-follows-"))); });
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db = openDb(":memory:");
  const at = new Date().toISOString();
  run("insert into neighborhoods (slug, name, color, sort_order) values ('upper-west-side', 'Upper West Side', '#123456', 99)");
  for (const [who, name, hood, tier] of [
    [NIA, "Nia", "Greenpoint", "member"], [NOOR, "Noor", "Williamsburg", "member"], [NELL, "Nell", "Greenpoint", "member"], [WREN, "Wren", "Astoria", "member"],
    [BO, "Bo", "Upper West Side", "business"], [GIA, "Gia", "Greenpoint", "guest"], [ADA, "Ada", null, "member"], [PEN, "Pen", "Greenpoint", "member"],
    [UNA, "Una", "Greenpoint", "member"], [HOPE, "Hope", null, "member"],
  ] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, at, at);
    run("update profiles set status = ?, directory_visible = ?, full_name = ?, neighborhood = ?, tier = ? where id = ?",
      who === PEN || who === ADA ? "pending" : "approved", who === ADA || who === UNA ? 0 : 1, name, hood, tier, who);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});

describe("following a member", () => {
  it("is one row for the pair, kept once however often she asks, and taken back by asking to stop", () => {
    expect(follow(NIA, NOOR)).toEqual({ following: true });
    expect(follow(NIA, NOOR)).toEqual({ following: true });
    expect(rows(NIA)).toEqual([NOOR]);
    expect(follow(NIA, NOOR, false)).toEqual({ following: false });
    expect(follow(NIA, NOOR, false)).toEqual({ following: false });
    expect(rows(NIA)).toEqual([]);
  });
  it("is private to the follower: the member followed gets no mail, bell or count, and nobody else reads the list", () => {
    const before = ["notifications", "outbox", "push_outbox", "notification_digest", "audit_log"].map((t) => count(`select count(*) as n from ${t}`));
    follow(NIA, NOOR);
    expect(["notifications", "outbox", "push_outbox", "notification_digest", "audit_log"].map((t) => count(`select count(*) as n from ${t}`))).toEqual(before);
    expect(myFollows(as(NIA))).toEqual([cat(NOOR)]);
    for (const other of [NOOR, NELL, BO, ADA]) expect(myFollows(as(other))).toEqual([]);
    // The followed member's page carries no word of it.
    const page = lexiconProfile(as(NIA), `m-${cat(NOOR)}`);
    expect(page?.card.name).toBe("Noor");
    expect(JSON.stringify(page)).not.toMatch(/follow/i);
  });
  it("lists only the members she can still follow, oldest first", () => {
    follow(NIA, NOOR); follow(NIA, NELL);
    run("update follows set created_at = '2026-01-01T00:00:00.000Z' where followed_id = ?", NELL);
    expect(myFollows(as(NIA))).toEqual([cat(NELL), cat(NOOR)]);
    run("update profiles set directory_visible = 0 where id = ?", NELL); // she unlisted herself
    expect(myFollows(as(NIA))).toEqual([cat(NOOR)]);
    run("update profiles set neighborhood = 'Astoria' where id = ?", NOOR); // she moved to another constellation
    expect(myFollows(as(NIA))).toEqual([]);
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", NOOR); // and back: the follow is still there
    expect(myFollows(as(NIA))).toEqual([cat(NOOR)]);
  });

  describe("only within her own constellation, whatever her plan", () => {
    it("refuses a member of another constellation, a Business member's reach to read her page included", () => {
      expect(() => follow(NIA, WREN)).toThrow(expect.objectContaining({ status: 404 })); // a Member can't open her page at all
      expect(() => follow(NIA, BO)).toThrow(expect.objectContaining({ status: 404 }));
      expect(() => follow(BO, WREN)).toThrow(expect.objectContaining({ status: 409, code: "OTHER_CONSTELLATION" })); // Business reads her page, never her posts
      expect(() => follow(BO, NIA)).toThrow(expect.objectContaining({ status: 409, code: "OTHER_CONSTELLATION" }));
      expect(count("select count(*) as n from follows")).toBe(0);
    });
    it("lets Business follow within her own, and nobody follows herself", () => {
      run("update profiles set neighborhood = 'Williamsburg' where id = ?", BO); // Business, now in North Brooklyn
      expect(follow(BO, NIA)).toEqual({ following: true });
      expect(() => follow(NIA, NIA)).toThrow(expect.objectContaining({ status: 400 }));
      expect(() => run("insert into follows (follower_id, followed_id) values (?, ?)", NIA, NIA)).toThrow(/constraint/i);
    });
    it("refuses a member with no constellation, and one she can't find: unlisted, pending, unknown or a bad number", () => {
      expect(() => follow(HOPE, NIA)).toThrow(expect.objectContaining({ status: 404 }));
      expect(() => follow(NIA, UNA)).toThrow(expect.objectContaining({ status: 404 })); // approved, but not in the directory
      expect(() => setFollow(as(NIA), { member: 99999, on: true })).toThrow(expect.objectContaining({ status: 404 }));
      for (const member of [0, -1, 1.5, "1", null]) expect(() => setFollow(as(NIA), { member, on: true })).toThrow(/Invalid member/);
      expect(() => setFollow(as(NIA), { member: cat(NOOR) })).toThrow(/Invalid follow/);
      expect(count("select count(*) as n from follows")).toBe(0);
    });
  });

  describe("who may follow", () => {
    it("is an approved member whose plan reads the directory; an admin with no membership has nothing to follow in", () => {
      expect(() => follow(GIA, NIA)).toThrow(expect.objectContaining({ status: 403, code: "TIER_LOCKED" }));
      expect(() => follow(PEN, NIA)).toThrow(expect.objectContaining({ status: 403 }));
      expect(() => follow(ADA, NIA)).toThrow(expect.objectContaining({ status: 403 }));
      expect(() => setFollow(as(null), { member: cat(NIA), on: true })).toThrow(expect.objectContaining({ status: 401 }));
      expect(() => myFollows(as(null))).toThrow(expect.objectContaining({ status: 401 }));
      expect(() => myFollows(as(PEN))).toThrow(expect.objectContaining({ status: 403 }));
      expect(myFollows(as(ADA))).toEqual([]);
      expect(count("select count(*) as n from follows")).toBe(0);
    });
    it("may always stop: a follow is hers to drop whoever the member has become, and a guest-tier member keeps no list", () => {
      follow(NIA, NOOR);
      run("update profiles set neighborhood = 'Astoria' where id = ?", NOOR);
      run("update profiles set directory_visible = 0 where id = ?", NOOR);
      expect(follow(NIA, NOOR, false)).toEqual({ following: false });
      expect(rows(NIA)).toEqual([]);
      run("insert into follows (follower_id, followed_id) values (?, ?)", GIA, NIA);
      expect(myFollows(as(GIA))).toEqual([]);
      expect(follow(GIA, NIA, false)).toEqual({ following: false });
      expect(rows(GIA)).toEqual([]);
    });
  });
});

describe("a follow goes with either account", () => {
  const seed = () => { follow(NIA, NOOR); follow(NELL, NIA); follow(NOOR, NELL); };
  it("deleting the follower or the member followed deletes the row, and leaves the others", () => {
    seed();
    run(`delete from "user" where id = ?`, NIA);
    expect(count("select count(*) as n from follows")).toBe(1);
    expect(rows(NOOR)).toEqual([NELL]);
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    run(`delete from "user" where id = ?`, NELL);
    expect(count("select count(*) as n from follows")).toBe(0);
  });
  it("erasing a person takes the rows of both kinds", () => {
    seed();
    erasePerson(db, { userId: NIA, email: `${NIA}@x.test` });
    expect(count("select count(*) as n from follows where follower_id = ? or followed_id = ?", NIA, NIA)).toBe(0);
    expect(rows(NOOR)).toEqual([NELL]);
  });
});

describe("the feed's Following view", () => {
  it("reads the posts of the members she follows, newest first, and none of her own or anyone else's", () => {
    post(NOOR, "Noor's first"); post(NELL, "Nell's"); post(NIA, "Nia's own"); post(WREN, "From Queens"); post(NOOR, "Noor's second");
    expect(following(NIA)).toEqual([]);
    follow(NIA, NOOR);
    expect(following(NIA)).toEqual(["Noor's second", "Noor's first"]);
    follow(NIA, NELL);
    expect(following(NIA).sort()).toEqual(["Nell's", "Noor's first", "Noor's second"]);
    // The whole constellation's feed is as it was.
    expect(feed(as(NIA), {}).posts.map((p) => p.body).sort()).toEqual(["Nell's", "Nia's own", "Noor's first", "Noor's second"]);
    // And someone who follows nobody still reads her constellation's feed.
    expect(feed(as(NELL), {}).posts.length).toBe(4);
    expect(following(NELL)).toEqual([]);
  });
  it("is the one scope away from the whole: an unknown one is refused, and the page's filters still narrow it", () => {
    follow(NIA, NOOR);
    post(NOOR, "A wall", "update"); post(NOOR, "Who has a ladder?", "ask");
    expect(() => feed(as(NIA), { scope: "everyone" })).toThrow(/Invalid scope/);
    expect(following(NIA, { filter: "asks" })).toEqual(["Who has a ladder?"]);
    expect(following(NIA, { filter: "gatherings" })).toEqual([]);
    expect(following(NIA, { filter: "hood" })).toEqual([]); // her own neighborhood is Greenpoint, Noor's Williamsburg
    expect(following(NIA, { scope: "all" }).sort()).toEqual(["A wall", "Who has a ladder?"]);
  });
  it("pages like the feed does", () => {
    follow(NIA, NOOR);
    for (let i = 1; i <= 23; i++) post(NOOR, `Post ${String(i).padStart(2, "0")}`);
    const first = feed(as(NIA), { scope: "following" });
    expect(first.posts).toHaveLength(20);
    expect(first.next).not.toBeNull();
    const second = feed(as(NIA), { scope: "following", cursor: first.next });
    expect(second.posts.map((p) => p.body)).toEqual(["Post 03", "Post 02", "Post 01"]);
    expect(second.next).toBeNull();
  });
  it("shows nothing of a member who is no longer in her constellation, or no longer in, and picks them up again when they are", () => {
    follow(NIA, NOOR);
    post(NOOR, "Noor's");
    run("update profiles set neighborhood = 'Astoria' where id = ?", NOOR);
    expect(following(NIA)).toEqual([]);
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", NOOR);
    expect(following(NIA)).toEqual(["Noor's"]);
    run("update profiles set status = 'declined' where id = ?", NOOR);
    expect(following(NIA)).toEqual([]);
    run("update profiles set status = 'approved' where id = ?", NOOR);
    // She moves herself: her follows now point at another constellation's members.
    run("update profiles set neighborhood = 'Astoria' where id = ?", NIA);
    expect(following(NIA)).toEqual([]);
  });
  it("is an admin's own list too, and nothing for one with no membership", () => {
    post(NOOR, "Noor's");
    expect(following(ADA)).toEqual([]);
    run("update profiles set status = 'approved' where id = ?", ADA); // an admin with a membership of her own
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", ADA);
    expect(follow(ADA, NOOR)).toEqual({ following: true });
    expect(following(ADA)).toEqual(["Noor's"]);
  });
});
