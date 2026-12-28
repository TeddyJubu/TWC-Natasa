// "Introduce me" on a real database: who may introduce whom, what the email says (and never says), the referral row,
// the limits and erasure with any of the three accounts.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { PAIR_DAYS, PER_DAY, introduce, introductionChoices, referralCount } from "./introductions.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [CORA, ANA, BEA, DORA, PEN, ADMIN] = ["c1", "a1", "b1", "d1", "e1", "f1"].map(id);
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
const throws = (fn: () => unknown, re: RegExp) => expect(fn).toThrow(re);

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-intro-")));
  vi.stubEnv("APP_URL", "https://twc.example");
});
beforeEach(() => {
  db = openDb(":memory:");
  member(CORA, "Cora Lee");
  member(ANA, "Ana Petrović");
  member(BEA, "Bea Gomez");
  member(DORA, "Dora Unlisted", false);
  user(PEN, "Pen");
  member(ADMIN, "Admin Person", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
});
afterAll(() => vi.unstubAllEnvs());

describe("who may introduce whom", () => {
  it("refuses the signed out and a pending account", () => {
    throws(() => introduce(as(null), { a: num(ANA), b: num(BEA) }), /sign in/i);
    throws(() => introduce(as(PEN), { a: num(ANA), b: num(BEA) }), /Members only/);
  });
  it("introduces only listed members, two different ones, never herself", () => {
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(DORA) }), /couldn’t find/);
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(ANA) }), /two different/);
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(CORA) }), /introduce yourself/);
    throws(() => introduce(as(CORA), { a: "1", b: num(BEA) }), /Invalid/);
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(BEA), note: "x".repeat(281) }), /280/);
    expect(mails()).toEqual([]);
    expect(db.prepare("select count(*) as n from referrals").get()).toEqual({ n: 0 });
  });
  it("makes none when either of the two turned Someone wrote to you email off, and records nothing (TWCN-19)", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'messages', 'off', 1)", BEA);
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(BEA) }), /isn’t taking introductions/);
    throws(() => introduce(as(CORA), { a: num(BEA), b: num(ANA) }), /isn’t taking introductions/);
    expect(mails()).toEqual([]);
    expect(db.prepare("select count(*) as n from referrals").get()).toEqual({ n: 0 });
  });
  it("offers listed members only, never herself or the member she is introducing", () => {
    expect(introductionChoices(as(CORA), { a: num(ANA) }).map((m) => m.name)).toEqual(["Bea Gomez"]);
    throws(() => introductionChoices(as(PEN), { a: num(ANA) }), /Members only/);
  });
});

describe("the email's subject", () => {
  it("fits the outbox's 300 characters, however long the names", () => {
    for (const who of [CORA, ANA, BEA]) run("update profiles set full_name = ? where id = ?", `${who.slice(-2)} ${"x".repeat(117)}`, who);
    introduce(as(CORA), { a: num(ANA), b: num(BEA) });
    for (const m of mails()) expect([...m.subject].length).toBe(300);
  });
});

describe("an introduction", () => {
  it("sent again after a lost answer is the one already made", () => {
    const again = () => introduce(as(CORA), { a: num(ANA), b: num(BEA), note: "Hi", attempt: "a".repeat(32) });
    expect([again(), again()]).toEqual([{ sent: true }, { sent: true }]);
    expect(mails()).toHaveLength(2);
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(BEA), note: "Hi", attempt: "b".repeat(32) }), /recently/);
  });
  it("emails each of the two alone, with names, the note and both profile links, and logs one referral", () => {
    expect(introduce(as(CORA), { a: num(ANA), b: num(BEA), note: "You both\nlove ceramics" })).toEqual({ sent: true });
    const sent = mails();
    expect(sent.map((m) => m.recipient)).toEqual([`${ANA}@x.test`, `${BEA}@x.test`]);
    for (const m of sent) {
      expect(m.subject).toBe("Cora Lee would like you to meet: Ana Petrović and Bea Gomez");
      expect(m.body).toContain("Hi Ana and Bea,");
      expect(m.body).toContain("“You both love ceramics”");
      expect(m.body).toContain(`https://twc.example/members/ana-petrovic-${num(ANA)}`);
      expect(m.body).toContain(`https://twc.example/members/bea-gomez-${num(BEA)}`);
      expect(m.body).not.toMatch(/@x\.test/);
      expect(m.topic).toMatch(/^introduction:\d+$/);
    }
    // The same email to each, but for the line that turns off her own notifications (TWCN-19).
    const ownLine = /\n\nTo stop emails like this[\s\S]*$/;
    expect(sent[0]!.body.replace(ownLine, "")).toBe(sent[1]!.body.replace(ownLine, ""));
    expect(sent[0]!.body).toMatch(ownLine);
    expect(db.prepare("select kind, introducer_id, member_a_id, member_b_id from referrals").all().map((r) => ({ ...r })))
      .toEqual([{ kind: "introduction", introducer_id: CORA, member_a_id: ANA, member_b_id: BEA }]);
    expect(referralCount(as(CORA), CORA)).toBe(1);
  });
  it("leaves the profile links out of the email to a Guest-tier member of another constellation, who can't open them", () => {
    run("update profiles set tier = 'guest', neighborhood = 'Greenpoint' where id = ?", BEA);
    introduce(as(CORA), { a: num(ANA), b: num(BEA) });
    const [toAna, toBea] = mails();
    expect(toAna!.body).toContain(`/members/bea-gomez-${num(BEA)}`);
    expect(toBea!.body).not.toContain("/members/");
    expect(toBea!.body).not.toContain("each other's profile");
    expect(toBea!.body).toContain("Hi Ana and Bea,");
  });
  it("is not repeated for the same two within the pair window, in either order or by anyone", () => {
    introduce(as(CORA), { a: num(ANA), b: num(BEA) });
    throws(() => introduce(as(CORA), { a: num(BEA), b: num(ANA) }), /recently/);
    throws(() => introduce(as(ADMIN), { a: num(ANA), b: num(BEA) }), /recently/);
    const later = Date.now() + (PAIR_DAYS + 1) * 86_400_000;
    expect(introduce(as(ADMIN), { a: num(ANA), b: num(BEA) }, later)).toEqual({ sent: true });
  });
  it("has a daily limit per introducer", () => {
    const extra = ["g1", "g2", "g3", "g4", "g5", "g6", "g7"].map(id);
    extra.forEach((who, i) => member(who, `Extra ${i}`));
    for (let i = 0; i < PER_DAY; i++) introduce(as(CORA), { a: num(ANA), b: num(extra[i]!) });
    throws(() => introduce(as(CORA), { a: num(ANA), b: num(extra[PER_DAY]!) }), /a day/);
    expect(referralCount(as(CORA), CORA)).toBe(PER_DAY);
  });
});

describe("erasure", () => {
  it("goes with any of the three accounts", () => {
    introduce(as(CORA), { a: num(ANA), b: num(BEA) });
    const before = (db.prepare("select count(*) as n from referrals where ? in (introducer_id, member_a_id, member_b_id)").get(BEA) as { n: number }).n;
    expect(before).toBeGreaterThan(0);
    run(`delete from "user" where id = ?`, BEA);
    expect(db.prepare("select count(*) as n from referrals where ? in (introducer_id, member_a_id, member_b_id)").get(BEA)).toEqual({ n: 0 });
    run(`delete from "user" where id = ?`, CORA);
    expect(db.prepare("select count(*) as n from referrals where introducer_id = ?").get(CORA)).toEqual({ n: 0 });
  });
});
