// The chat Rooms' rules (migration 0079, rooms.server.ts): who may open which room, the Private channels before and after
// joining and leaving, "Show me as online", messages, their pages, limits and removal, and what goes with an account.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSTELLATIONS } from "@/features/directory/constellations";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { CHANNELS, CON_IDS, MAX_DOTS, ONLINE_MS, isOpenChannel } from "./channels";
import { mergeRoom } from "./queries";
import { deleteMessage, earlierMessages, heartbeat, joinRoom, leaveRoom, room, rooms, sendMessage, setOnline, type Room } from "./rooms.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
// Bea and Cara live in Western Queens (Member), Dee in Northern Brooklyn (Member), Fay is Business, Gia a Guest, Hope has
// no neighborhood yet, Pia waits for approval.
const [ADMIN, BEA, CARA, DEE, FAY, GIA, HOPE, PIA] = ["a1", "b1", "c1", "d1", "f1", "91", "e1", "e2"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
const all = (sql: string, ...a: (string | number)[]) => db.prepare(sql).all(...a) as Record<string, unknown>[];
const addUser = (who: string, name: string, tier: string | null, neighborhood: string | null, listed = 0) => {
  const now = new Date().toISOString();
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now, now);
  if (tier) run("update profiles set status = 'approved', tier = ?, neighborhood = ?, directory_visible = ? where id = ?", tier, neighborhood, listed, who);
};
const WQ = { con: "wq", channel: "general" };
const MOMS = { con: "wq", channel: "moms" };
const open = (who: string | null, where: object = WQ, now?: number) => room(as(who), where, now) as Room;
const say = (who: string, body: string, where: object = WQ) => sendMessage(as(who), { ...where, body });
const bodies = (r: Room) => r.messages.map((m) => m.body);
/** The dots but the reader's own, which is always first. */
const others = (r: Room) => { expect(r.people[0]!.me).toBe(true); return r.people.slice(1); };
const names = (r: Room) => others(r).map((p) => p.name);
const refusal = (fn: () => unknown) => {
  try { fn(); } catch (e) { const { status, code, message } = e as { status: number; code: string; message: string }; return { status, code, message }; }
  throw new Error("expected a refusal");
};
// The limiter counts every member for the whole file: each test that only needs messages writes them straight in.
const seedMessage = (who: string, body: string, where = WQ, at = new Date().toISOString()) =>
  Number(run("insert into room_messages (constellation, channel, author_id, body, created_at) values (?, ?, ?, ?, ?)", where.con, where.channel, who, body, at).lastInsertRowid);

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-rooms-")));
  db = openDb(":memory:");
  run("insert into neighborhoods (slug, name, color, sort_order) values ('upper-west-side', 'Upper West Side', '#123456', 99)");
  addUser(ADMIN, "Ada", null, null);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  addUser(BEA, "Bea", "member", "Astoria", 1);
  addUser(CARA, "Cara", "member", "Sunnyside");
  addUser(DEE, "Dee", "member", "Greenpoint");
  addUser(FAY, "Fay", "business", "Upper West Side");
  addUser(GIA, "Gia", "guest", "Astoria");
  addUser(HOPE, "Hope", "member", null);
  addUser(PIA, "Pia", null, null);
});
beforeEach(() => { for (const t of ["room_messages", "room_members", "room_presence"]) run(`delete from ${t}`); });
afterAll(() => vi.unstubAllEnvs());

describe("a message sent again because its answer was lost", () => {
  it("is one message; other words, or another try after it, are another", () => {
    const attempt = "a".repeat(32);
    for (const body of ["Coffee?", "Coffee?", "Tea?"]) sendMessage(as(CARA), { ...WQ, body, attempt });
    expect(bodies(open(CARA))).toEqual(["Coffee?", "Tea?"]);
    say(CARA, "Tea?");
    expect(bodies(open(CARA))).toEqual(["Coffee?", "Tea?", "Tea?"]);
  });
});

describe("the catalogue", () => {
  it("is the eleven channels, two of them private, over the directory's five constellations", () => {
    expect(CHANNELS.map((c) => c.name)).toEqual([
      "General chat", "Buy, sell & swap", "Recommendations", "Business & side hustles", "Jobs & collaborations", "Finance & wealth",
      "Wellness & run club", "The Otherhood", "Moms", "Lesbian & queer women", "Food & going out",
    ]);
    expect(CHANNELS.filter((c) => !isOpenChannel(c.id)).map((c) => c.id)).toEqual(["moms", "queer"]);
    expect([...CON_IDS].sort()).toEqual(CONSTELLATIONS.map((c) => c.id).sort());
  });
});

describe("who may open a room", () => {
  it("is nobody signed out, waiting or on the guest tier, in any of its functions", () => {
    const id = seedMessage(BEA, "hi");
    const calls = (who: string | null) => [
      () => rooms(as(who), {}), () => room(as(who), WQ), () => earlierMessages(as(who), { ...WQ, before: 9 }), () => say(who!, "hi"),
      () => joinRoom(as(who), MOMS), () => setOnline(as(who), { con: "wq", on: true }), () => heartbeat(as(who), { con: "wq" }), () => deleteMessage(as(who), { id }),
    ];
    for (const call of calls(null)) expect(refusal(call).status).toBe(401);
    for (const call of calls(PIA)) expect(refusal(call)).toMatchObject({ status: 403, message: "Members only." });
    for (const call of calls(GIA).slice(0, -1)) expect(refusal(call)).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    expect(refusal(calls(GIA).at(-1)!).status).toBe(404);
    expect(all("select id from room_messages")).toHaveLength(1);
  });

  it("gives a Member her own constellation and no other", () => {
    expect(rooms(as(BEA), {})).toMatchObject({ con: { id: "wq", name: "Western Queens" }, cons: [{ id: "wq" }], online: false });
    say(BEA, "Hello, Queens");
    expect(bodies(open(CARA))).toEqual(["Hello, Queens"]);
    for (const call of [() => open(DEE), () => rooms(as(DEE), { con: "wq" }), () => setOnline(as(DEE), { con: "wq", on: true }), () => joinRoom(as(DEE), MOMS)]) {
      expect(refusal(call)).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    }
    // Written in a room she had open before she moved: told that, not offered a plan.
    expect(refusal(() => say(DEE, "hi"))).toMatchObject({ status: 409, code: "ROOM_CHANGED" });
    for (const call of [() => open(DEE, { ...WQ, seen: "x" }), () => earlierMessages(as(DEE), { ...WQ, before: 5 })]) {
      expect(refusal(call)).toEqual({ status: 409, code: "ROOM_CHANGED", message: "This room is no longer in your constellation. Reload the page to see your rooms." });
    }
    expect(all("select id from room_messages")).toHaveLength(1);
    expect(bodies(open(DEE, { con: "nb", channel: "general" }))).toEqual([]);
  });

  it("gives Business and admins all five, her own first asked", () => {
    expect(rooms(as(FAY), {})).toMatchObject({ con: { id: "uptown" } });
    expect(rooms(as(FAY), {}).cons).toHaveLength(5);
    expect(rooms(as(ADMIN), {}).con?.id).toBe("nb");
    expect(rooms(as(FAY), { con: "wq" }).con?.id).toBe("wq");
    say(FAY, "Visiting");
    expect(bodies(open(ADMIN))).toEqual(["Visiting"]);
  });

  it("tells a member with no neighborhood she has no constellation yet", () => {
    expect(rooms(as(HOPE), {})).toMatchObject({ con: null, neighborhood: null, cons: [] });
    expect(refusal(() => open(HOPE)).code).toBe("TIER_LOCKED");
    expect(refusal(() => setOnline(as(HOPE), { on: true })).code).toBe("NO_CONSTELLATION");
    expect(heartbeat(as(HOPE), {})).toEqual({ online: false });
  });

  it("says when a member's neighborhood is outside the five", () => {
    run("insert into neighborhoods (slug, name, color, sort_order) values ('yonkers', 'Yonkers', '#123456', 100)");
    run("update profiles set neighborhood = 'Yonkers' where id = ?", HOPE);
    expect(rooms(as(HOPE), {})).toMatchObject({ con: null, neighborhood: "Yonkers", cons: [] });
    run("update profiles set neighborhood = null where id = ?", HOPE);
  });

  it("goes by the area she applied through while she has picked no neighborhood, and by her neighborhood once she has", () => {
    run("insert into applications (user_id, email, full_name, neighborhood, answers, status) values (?, 'hope@x.test', 'Hope', 'Fort Greene', ?, 'approved')", HOPE, JSON.stringify({ area: "Brownstone Brooklyn" }));
    try {
      expect(rooms(as(HOPE), {})).toMatchObject({ con: { id: "sb" }, cons: [{ id: "sb" }] });
      run("update profiles set neighborhood = 'Astoria' where id = ?", HOPE);
      expect(rooms(as(HOPE), {})).toMatchObject({ con: { id: "wq" }, cons: [{ id: "wq" }] });
      run("update profiles set neighborhood = null where id = ?", HOPE);
      run("update applications set status = 'pending' where user_id = ?", HOPE);
      expect(rooms(as(HOPE), {}).con).toBeNull();
    } finally {
      run("delete from applications where user_id = ?", HOPE);
      run("update profiles set neighborhood = null, status = 'approved' where id = ?", HOPE);
    }
  });

  it("refuses a channel or constellation that isn't one", () => {
    for (const where of [{ con: "wq", channel: "nope" }, { con: "mars", channel: "general" }, { con: "wq" }, null, "wq"]) {
      expect(refusal(() => room(as(FAY), where)).status).toBe(400);
    }
  });
});

describe("the private channels", () => {
  const moms = (who: string) => rooms(as(who), { con: "wq" }).channels.find((c) => c.id === "moms");

  it("show only a name until she joins: no messages, people or counts, for an admin too", () => {
    run("insert into room_members values ('wq', 'moms', ?)", BEA);
    seedMessage(BEA, "Nap time?", MOMS);
    for (const who of [CARA, FAY, ADMIN]) {
      expect(moms(who)).toEqual({ id: "moms", name: "Moms", private: true, joined: false });
      for (const call of [() => open(who, MOMS), () => earlierMessages(as(who), { ...MOMS, before: 99 }), () => say(who, "hi", MOMS)]) {
        expect(refusal(call)).toEqual({ status: 403, code: "ROOM_PRIVATE", message: "This room is private. Join it to read it." });
      }
    }
  });

  it("open once she joins, in that constellation and channel only, and close when she leaves", () => {
    expect(joinRoom(as(CARA), MOMS)).toEqual({ ok: true });
    joinRoom(as(CARA), MOMS);
    expect(moms(CARA)?.joined).toBe(true);
    say(CARA, "First one here", MOMS);
    expect(bodies(open(CARA, MOMS))).toEqual(["First one here"]);
    expect(refusal(() => open(CARA, { con: "wq", channel: "queer" })).code).toBe("ROOM_PRIVATE");
    joinRoom(as(FAY), MOMS);
    expect(refusal(() => open(FAY, { con: "nb", channel: "moms" })).code).toBe("ROOM_PRIVATE");
    leaveRoom(as(CARA), MOMS);
    expect(refusal(() => open(CARA, MOMS)).code).toBe("ROOM_PRIVATE");
    expect(moms(CARA)?.joined).toBe(false);
    // What she said stays for the room, but she is no longer one of its dots.
    expect(bodies(open(FAY, MOMS))).toEqual(["First one here"]);
    expect(names(open(FAY, MOMS))).toEqual([]);
  });

  it("can always be left, even after her tier or neighborhood changed", () => {
    joinRoom(as(CARA), MOMS);
    run("update profiles set tier = 'guest' where id = ?", CARA);
    leaveRoom(as(CARA), MOMS);
    run("update profiles set tier = 'member' where id = ?", CARA);
    expect(all("select * from room_members")).toEqual([]);
  });

  it("let her go from the ones she can no longer open once she moves, and keep the ones she can", () => {
    joinRoom(as(CARA), MOMS);
    joinRoom(as(FAY), MOMS);
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", CARA);
    try {
      rooms(as(CARA), {});
      rooms(as(FAY), {});
      expect(all("select user_id from room_members")).toEqual([{ user_id: FAY }]);
    } finally { run("update profiles set neighborhood = 'Sunnyside' where id = ?", CARA); }
  });

  it("are the only ones to join", () => {
    expect(refusal(() => joinRoom(as(CARA), WQ)).status).toBe(400);
  });

  it("say who is online only among the women in the room, and leave no trace of joining or reading", () => {
    const audits = all("select * from audit_log").length;
    joinRoom(as(CARA), MOMS);
    setOnline(as(CARA), { con: "wq", on: true });
    setOnline(as(BEA), { con: "wq", on: true });
    expect(open(CARA, MOMS)).toMatchObject({ online: 1, people: [{ name: "Cara", online: true, me: true }] });
    leaveRoom(as(CARA), MOMS);
    expect(all("select * from audit_log")).toHaveLength(audits);
    expect(all("select * from notifications")).toEqual([]);
    expect(all("select * from outbox")).toEqual([]);
    // Presence keeps the constellation, never the channel.
    expect(Object.keys(all("select * from room_presence")[0]).sort()).toEqual(["constellation", "seen_at", "user_id"]);
  });
});

describe("who's here now", () => {
  const T = Date.parse("2026-12-16T12:00:00Z");

  it("is off until she turns it on: opening, writing and a heartbeat never show her", () => {
    seedMessage(BEA, "hi", WQ, new Date(T).toISOString());
    expect(heartbeat(as(BEA), { con: "wq" }, T)).toEqual({ online: false });
    expect(all("select * from room_presence")).toEqual([]);
    expect(open(CARA, WQ, T).online).toBe(0);
    expect(others(open(CARA, WQ, T))).toMatchObject([{ name: "Bea", online: false }]);
  });

  it("keeps her dot filled two minutes past her last heartbeat, and takes it at once when she turns it off", () => {
    setOnline(as(CARA), { con: "wq", on: true }, T);
    expect(rooms(as(CARA), {}).online).toBe(true);
    const cara = (now: number) => others(open(FAY, WQ, now)).find((p) => p.name === "Cara");
    expect(cara(T + ONLINE_MS - 1)).toMatchObject({ online: true });
    expect(cara(T + ONLINE_MS)).toBeUndefined();
    expect(heartbeat(as(CARA), { con: "wq" }, T + ONLINE_MS)).toEqual({ online: true });
    expect(open(FAY, WQ, T + ONLINE_MS + 1).online).toBe(1);
    expect(setOnline(as(CARA), { con: "wq", on: false })).toEqual({ online: false });
    expect(cara(T + ONLINE_MS + 1)).toBeUndefined();
    // A heartbeat already on its way doesn't bring her back.
    expect(heartbeat(as(CARA), { con: "wq" }, T + ONLINE_MS + 2)).toEqual({ online: false });
  });

  it("draws a listed member the same whether her switch is off, she turned it off, or her page is long closed", () => {
    const bea = (now: number) => others(open(CARA, WQ, now)).find((p) => p.name === "Bea");
    const never = bea(T);
    expect(never).toEqual({ name: "Bea", slug: expect.stringMatching(/^bea-\d+$/), online: false });
    setOnline(as(BEA), { con: "wq", on: true }, T);
    expect(bea(T)!.online).toBe(true);
    expect(bea(T + ONLINE_MS)).toEqual(never);
    setOnline(as(BEA), { con: "wq", on: false });
    expect(bea(T)).toEqual(never);
  });

  it("has hollow dots in an open room for the constellation's listed members who can open it, and no one else", () => {
    const [GUEST, AWAY, OLIVE] = ["21", "22", "23"].map(id);
    addUser(GUEST, "Gwen", "guest", "Astoria", 1);
    addUser(AWAY, "Wren", "member", "Greenpoint", 1);
    addUser(OLIVE, "Olive", "member", "Sunnyside", 1);
    try {
      // Not Cara (her directory switch is off), not Gwen (a Guest opens no room), not Wren (another constellation's).
      expect(names(open(FAY, WQ, T))).toEqual(["Bea", "Olive"]);
      expect(names(open(FAY, { con: "nb", channel: "food" }, T))).toEqual(["Wren"]);
      run("update profiles set status = 'declined' where id = ?", OLIVE);
      expect(names(open(FAY, WQ, T))).toEqual(["Bea"]);
      // An admin who is no longer an approved member is not on /directory, so no dot names her either.
      run("insert into user_roles (user_id, role) values (?, 'admin')", OLIVE);
      expect(names(open(FAY, WQ, T))).toEqual(["Bea"]);
    } finally { for (const who of [GUEST, AWAY, OLIVE]) run(`delete from "user" where id = ?`, who); }
  });

  it("never names one who has only joined a private room: not until she writes there or shows herself", () => {
    joinRoom(as(BEA), MOMS);
    joinRoom(as(FAY), MOMS);
    expect(names(open(FAY, MOMS, T))).toEqual([]);
    expect(open(FAY, MOMS, T).more).toBe(0);
    setOnline(as(BEA), { con: "wq", on: true }, T);
    expect(names(open(FAY, MOMS, T))).toEqual(["Bea"]);
  });

  it("shows her in the constellation whose rooms she has open", () => {
    setOnline(as(FAY), { con: "wq", on: true }, T);
    expect(names(open(CARA, WQ, T))).toEqual(["Fay", "Bea"]); // online first
    heartbeat(as(FAY), { con: "nb" }, T);
    expect(names(open(CARA, WQ, T))).toEqual(["Bea"]);
    expect(names(open(DEE, { con: "nb", channel: "food" }, T))).toEqual(["Fay"]);
  });

  it("adds who wrote in this room in the last 30 days, once each, after the reader and who is online", () => {
    const ago = (days: number) => new Date(T - days * 86_400_000).toISOString();
    seedMessage(CARA, "one", WQ, ago(29));
    seedMessage(CARA, "two", WQ, ago(1));
    seedMessage(FAY, "long ago", WQ, ago(31));
    seedMessage(ADMIN, "elsewhere", { con: "wq", channel: "food" }, ago(1));
    setOnline(as(DEE), { con: "nb", on: true }, T);
    run("update room_presence set constellation = 'wq' where user_id = ?", DEE);
    expect(open(BEA, WQ, T).people.map((p) => [p.name, p.online, p.me])).toEqual([["Bea", false, true], ["Dee", true, undefined], ["Cara", false, undefined]]);
  });

  it("links a dot only to a page the reader may open: a listed member's", () => {
    seedMessage(BEA, "listed");
    seedMessage(CARA, "not listed");
    const [bea, cara] = others(open(FAY));
    expect(bea).toMatchObject({ name: "Bea", slug: expect.stringMatching(/^bea-\d+$/) });
    expect(cara.slug).toBeUndefined();
    expect(open(FAY).messages.map((m) => !!m.author.slug)).toEqual([true, false]);
  });

  it("draws at most MAX_DOTS and counts the rest", () => {
    const many = Array.from({ length: MAX_DOTS + 3 }, (_, i) => id(`7${String(i).padStart(3, "0")}`));
    for (const [i, who] of many.entries()) { addUser(who, `M ${i}`, "member", "Astoria"); seedMessage(who, "hi"); }
    const r = open(BEA);
    expect([r.people.length, r.more]).toEqual([MAX_DOTS, 4]); // and her own
    expect(r.people[0]).toMatchObject({ name: "Bea", me: true });
    for (const who of many) run(`delete from "user" where id = ?`, who);
  });
});

describe("messages", () => {
  it("are plain text, trimmed, 1 to 1,000 characters", () => {
    say(BEA, "  <b>Hi</b>\r\n\r\n\r\n\r\nthere  ");
    expect(bodies(open(CARA))).toEqual(["<b>Hi</b>\n\nthere"]);
    for (const body of ["", "  \n ", "x".repeat(1001), "bell\u0007", "flip\u202e", 7, null]) expect(refusal(() => sendMessage(as(BEA), { ...WQ, body })).status).toBe(400);
    expect(say(BEA, "🌟".repeat(1000)).messages).toHaveLength(2);
  });

  it("come newest at the bottom, 50 at a time", () => {
    const ids = Array.from({ length: 120 }, (_, i) => seedMessage(i % 2 ? BEA : CARA, `m${i}`));
    const first = open(BEA);
    expect([first.messages.length, first.messages[0].body, first.messages.at(-1)!.body, first.earlier]).toEqual([50, "m70", "m119", true]);
    const second = earlierMessages(as(BEA), { ...WQ, before: ids[70] });
    expect([second.messages[0].body, second.messages.at(-1)!.body, second.earlier]).toEqual(["m20", "m69", true]);
    const last = earlierMessages(as(BEA), { ...WQ, before: ids[20] });
    expect([last.messages.length, last.earlier]).toEqual([20, false]);
    expect(refusal(() => earlierMessages(as(BEA), { ...WQ, before: "x" })).status).toBe(400);
  });

  it("answer `same` while nothing changed, and the room again once something did", () => {
    const one = seedMessage(BEA, "hi");
    const { seen } = open(CARA);
    expect(room(as(CARA), { ...WQ, seen })).toEqual({ same: true });
    const two = open(CARA, { ...WQ, seen: "old" }).seen;
    expect(two).toBe(seen);
    setOnline(as(FAY), { con: "wq", on: true });
    const now = open(CARA, { ...WQ, seen });
    expect(now.online).toBe(1);
    deleteMessage(as(BEA), { id: one });
    expect(open(CARA, { ...WQ, seen: now.seen }).messages).toEqual([]);
  });

  it("deleted further up go from a page that had loaded them", () => {
    const ids = Array.from({ length: 60 }, (_, i) => seedMessage(BEA, `m${i}`));
    const newest = open(CARA);
    const had = { ...newest, ...earlierMessages(as(CARA), { ...WQ, before: newest.messages[0]!.id }), seen: newest.seen };
    const loaded = { ...had, messages: [...had.messages, ...newest.messages] };
    const first = open(CARA, { ...WQ, seen: loaded.seen, from: ids[0] });
    expect(first.older).toHaveLength(10);
    expect(room(as(CARA), { ...WQ, seen: first.seen, from: ids[0] })).toEqual({ same: true });
    deleteMessage(as(BEA), { id: ids[3]! });
    const after = mergeRoom(loaded, open(CARA, { ...WQ, seen: first.seen, from: ids[0] }));
    expect(after.messages.map((m) => m.id)).toEqual(ids.filter((i) => i !== ids[3]));
    expect(after).not.toHaveProperty("older");
  });

  it("disappear while their author isn't approved, with her dot", () => {
    seedMessage(CARA, "hi");
    setOnline(as(CARA), { con: "wq", on: true });
    run("update profiles set status = 'declined' where id = ?", CARA);
    expect(open(BEA)).toMatchObject({ messages: [], online: 0 });
    expect(names(open(BEA))).toEqual([]);
    run("update profiles set status = 'approved' where id = ?", CARA);
    expect(bodies(open(BEA))).toEqual(["hi"]);
  });

  it("are deleted by their author, or by an admin with one audit row of ids", () => {
    const [mine, hers] = [seedMessage(BEA, "mine"), seedMessage(BEA, "hers too")];
    expect(open(CARA).messages.map((m) => m.canDelete)).toEqual([false, false]);
    expect(open(ADMIN).messages.map((m) => m.canDelete)).toEqual([true, true]);
    expect(refusal(() => deleteMessage(as(CARA), { id: mine }))).toMatchObject({ status: 403, message: "You can only delete your own messages." });
    expect(refusal(() => deleteMessage(as(DEE), { id: mine })).status).toBe(404);
    deleteMessage(as(BEA), { id: mine });
    expect(all("select * from audit_log where kind like 'room.%'")).toEqual([]);
    deleteMessage(as(ADMIN), { id: hers });
    expect(all("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind like 'room.%'")).toEqual([
      { actor_id: ADMIN, kind: "room.message_removed", subject_type: "room_message", subject_id: String(hers), detail: JSON.stringify({ author: BEA }) },
    ]);
    expect(open(BEA).messages).toEqual([]);
    expect(refusal(() => deleteMessage(as(BEA), { id: mine })).status).toBe(404);
  });

  it("in a private room are out of an admin's reach until she joins it, with the answer a missing one gets", () => {
    const m = seedMessage(BEA, "private", MOMS);
    const missing = refusal(() => deleteMessage(as(ADMIN), { id: m + 100 }));
    expect(refusal(() => deleteMessage(as(ADMIN), { id: m }))).toEqual(missing);
    // Its author can, joined or not.
    deleteMessage(as(BEA), { id: m });
    const n = seedMessage(BEA, "private", MOMS);
    joinRoom(as(ADMIN), MOMS);
    deleteMessage(as(ADMIN), { id: n });
    const [row] = all("select * from audit_log where subject_id = ?", String(n));
    expect(JSON.stringify(row)).not.toMatch(/moms|wq|private/i);
  });

  it("stop at 30 in ten minutes for one member, over every room", () => {
    const where = { con: "nb", channel: "general" };
    for (let i = 0; i < 30; i++) say(DEE, `m${i}`, i % 2 ? where : { con: "nb", channel: "food" });
    expect(refusal(() => say(DEE, "one more", where)).status).toBe(429);
    expect(bodies(say(FAY, "still fine", where))).toContain("still fine");
  });
});

describe("a deleted account", () => {
  it("takes her messages, the rooms she joined and her online status with it", () => {
    const NEW = id("ff");
    addUser(NEW, "Nia", "member", "Astoria");
    seedMessage(NEW, "bye");
    seedMessage(BEA, "stays");
    joinRoom(as(NEW), MOMS);
    setOnline(as(NEW), { con: "wq", on: true });
    erasePerson(db, { userId: NEW, email: `${NEW}@x.test` });
    expect(bodies(open(BEA))).toEqual(["stays"]);
    expect(all("select * from room_members")).toEqual([]);
    expect(all("select * from room_presence")).toEqual([]);
  });
});
