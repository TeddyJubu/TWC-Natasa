// Book a coffee on a real database: who may ask whom, what the email says, the limits, the log and erasure with either
// account.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { LIMITS } from "@/features/membership/plans";
import { PAIR_DAYS, bookCoffee } from "./coffee.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [CORA, ANA, DORA, PEN, GIA, ADMIN] = ["c1", "a1", "d1", "e1", "91", "f1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const user = (who: string, name: string) =>
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
function member(who: string, name: string, listed = true) {
  user(who, name);
  run("update profiles set status = 'approved', directory_visible = ?, neighborhood = 'Astoria', full_name = ? where id = ?", listed ? 1 : 0, name, who);
}
const num = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const mails = () => db.prepare("select recipient, subject, body, topic from outbox order by id").all() as { recipient: string; subject: string; body: string; topic: string }[];
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const throws = (fn: () => unknown, re: RegExp) => expect(fn).toThrow(re);
const PER_DAY = LIMITS.coffeeRequestsPerDay.member;

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-coffee-")));
  vi.stubEnv("APP_URL", "https://twc.example");
});
beforeEach(() => {
  db = openDb(":memory:");
  member(CORA, "Cora Lee");
  member(ANA, "Ana Petrović");
  member(DORA, "Dora Unlisted", false);
  user(PEN, "Pen");
  member(GIA, "Gia Guest");
  run("update profiles set tier = 'guest' where id = ?", GIA);
  member(ADMIN, "Admin Person", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
});
afterAll(() => vi.unstubAllEnvs());

describe("who may ask whom", () => {
  it("refuses the signed out, a pending account and the guest tier", () => {
    throws(() => bookCoffee(as(null), { member: num(ANA) }), /sign in/i);
    throws(() => bookCoffee(as(PEN), { member: num(ANA) }), /Members only/);
    throws(() => bookCoffee(as(GIA), { member: num(ANA) }), /Member/);
    expect(mails()).toEqual([]);
  });
  it("answers one sent again after a lost answer as the first, once, and a new ask to her as too soon", () => {
    const ask = { member: num(ANA), note: "Hello", attempt: "a1b2c3d4-e5f6-7890" };
    expect(bookCoffee(as(CORA), ask)).toEqual({ sent: true });
    expect(bookCoffee(as(CORA), ask)).toEqual({ sent: true });
    expect(mails()).toHaveLength(1);
    throws(() => bookCoffee(as(CORA), { ...ask, attempt: "another-attempt-0002" }), /recently/);
  });
  it("asks only a listed member, never herself, with a short note", () => {
    throws(() => bookCoffee(as(CORA), { member: num(DORA) }), /couldn’t find/);
    throws(() => bookCoffee(as(CORA), { member: num(CORA) }), /your own profile/);
    throws(() => bookCoffee(as(CORA), { member: "1" }), /Invalid/);
    throws(() => bookCoffee(as(CORA), { member: num(ANA), note: 5 }), /Invalid/);
    throws(() => bookCoffee(as(CORA), { member: num(ANA), note: "x".repeat(281) }), /280/);
    expect(mails()).toEqual([]);
    expect(count("select count(*) as n from coffee_requests")).toBe(0);
  });
  it("refuses a member who turned Someone wrote to you email off, recording nothing against the asker's allowance (TWCN-19)", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'messages', 'off', 1)", ANA);
    throws(() => bookCoffee(as(CORA), { member: num(ANA) }), /isn’t taking coffee requests/);
    expect(mails()).toEqual([]);
    expect(count("select count(*) as n from coffee_requests")).toBe(0);
    run("delete from notification_prefs where user_id = ?", ANA);
    expect(bookCoffee(as(CORA), { member: num(ANA) })).toEqual({ sent: true });
  });
});

describe("a coffee request", () => {
  it("emails the member alone with the asker's name, note, profile and address, and logs ids only", () => {
    expect(bookCoffee(as(CORA), { member: num(ANA), note: "Loved your\nceramics post" })).toEqual({ sent: true });
    const [m, ...rest] = mails();
    expect(rest).toEqual([]);
    expect(m!.recipient).toBe(`${ANA}@x.test`);
    expect(m!.subject).toBe("Cora Lee would like to meet you for a coffee");
    expect(m!.body).toContain("Hi Ana,");
    expect(m!.body).toContain("“Loved your ceramics post”");
    expect(m!.body).toContain(`https://twc.example/members/cora-lee-${num(CORA)}`);
    expect(m!.body).toContain(`${CORA}@x.test`);
    expect(m!.topic).toMatch(/^coffee:\d+$/);
    const log = db.prepare("select actor_id, kind, subject_type, detail from audit_log where kind = 'coffee.requested'").all();
    expect(log).toEqual([{ actor_id: CORA, kind: "coffee.requested", subject_type: "coffee_request", detail: JSON.stringify({ member: ANA }) }]);
    expect(JSON.stringify(log)).not.toContain("ceramics");
  });
  it("links the asker's profile only when the member can open it: never from an unlisted asker, never to a Guest elsewhere", () => {
    run("update profiles set neighborhood = 'Greenpoint' where id = ?", GIA); // she reads North Brooklyn, not Cora's Western Queens
    bookCoffee(as(DORA), { member: num(ANA) });
    bookCoffee(as(CORA), { member: num(GIA) });
    const [fromUnlisted, toGuest] = mails();
    for (const m of [fromUnlisted!, toGuest!]) {
      expect(m.body).not.toContain("/members/");
      expect(m.body).not.toContain("Her profile");
    }
    expect(fromUnlisted!.body).toContain(`${DORA}@x.test`);
    expect(toGuest!.body).toContain(`${CORA}@x.test`);
  });
  it("leaves the note out when there is none", () => {
    bookCoffee(as(CORA), { member: num(ANA) });
    expect(mails()[0]!.body).not.toContain("“");
  });
  it("is once per pair within the window, but she may be asked back", () => {
    bookCoffee(as(CORA), { member: num(ANA) });
    throws(() => bookCoffee(as(CORA), { member: num(ANA) }), /recently/);
    expect(bookCoffee(as(ANA), { member: num(CORA) })).toEqual({ sent: true });
    const later = Date.now() + (PAIR_DAYS + 1) * 86_400_000;
    expect(bookCoffee(as(CORA), { member: num(ANA) }, later)).toEqual({ sent: true });
  });
  it("has a daily limit per asker, and none for an admin", () => {
    const extra = ["g1", "g2", "g3", "g4", "g5", "g6", "g7"].map(id);
    extra.forEach((who, i) => member(who, `Extra ${i}`));
    for (let i = 0; i < PER_DAY; i++) bookCoffee(as(CORA), { member: num(extra[i]!) });
    throws(() => bookCoffee(as(CORA), { member: num(extra[PER_DAY]!) }), /a day/);
    for (const who of extra) bookCoffee(as(ADMIN), { member: num(who) });
  });
});

describe("erasure", () => {
  it("takes the rows with either account", () => {
    bookCoffee(as(CORA), { member: num(ANA) });
    bookCoffee(as(ANA), { member: num(CORA) });
    run(`delete from "user" where id = ?`, ANA);
    expect(count("select count(*) as n from coffee_requests")).toBe(0);
  });
});
