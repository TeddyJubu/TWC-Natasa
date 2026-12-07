// The Lexicon's badges (§7, task SYE-64) on a real database: which facts earn which badge, who may read them, and the
// one badge an admin names with its own table (Star of the Month, migration 0050), logged in audit_log.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { setMemberTier } from "@/features/lexicon/lexicon.server";
import { memberBadges, setStarOfTheMonth, starsOfTheMonth } from "./badges.server";
import { BADGE_ORDER, NOT_YET, badgesFor, clubMonth, isMonth } from "./rules";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, CORA, DORA, PEN] = ["a1", "b1", "c1", "d1", "e1", "f1"].map(id);
const DEC = new Date("2026-12-15T15:00:00Z");
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const key = (who: string) => `catalogue-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
function account(who: string, name: string, status: "approved" | "pending" | "declined", listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  if (status !== "pending") run("update profiles set status = ?, directory_visible = ?, full_name = ? where id = ?", status, listed ? 1 : 0, name, who);
}
const audits = () => db.prepare("select actor_id, kind, subject_id, detail from audit_log where kind = 'member.star_of_the_month' order by id").all() as { actor_id: string; kind: string; subject_id: string; detail: string }[];

beforeAll(() => {
  db = openDb(":memory:");
  account(ADMIN, "Admin", "approved", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  account(ANA, "Ana", "approved");
  account(BEA, "Bea", "approved");
  account(CORA, "Cora", "approved", false); // approved, directory switch off
  account(DORA, "Dora", "declined");
  account(PEN, "Pen", "pending");
});
afterAll(() => db.close());
beforeEach(() => { run("delete from star_of_the_month"); run("delete from referrals"); run("delete from articles"); run("update profiles set founding = 0, ambassador = 0"); });
const introduce = (who: string, times: number) => {
  for (let i = 0; i < times; i++) run("insert into referrals (introducer_id, member_a_id, member_b_id) values (?, ?, ?)", who, who === CORA ? ANA : CORA, who === DORA ? PEN : DORA);
};

describe("the rule", () => {
  it("gives each badge only when its fact holds, in the spec's order", () => {
    expect(badgesFor({ founding: false, referrals: 0, articles: 0, ambassador: false, starOfTheMonth: false })).toEqual([]);
    expect(badgesFor({ founding: true, referrals: 5, articles: 6, ambassador: true, starOfTheMonth: true })).toEqual(["founding", "connector", "storyteller", "ambassador", "star_of_the_month"]);
    expect(badgesFor({ founding: false, referrals: 4, articles: 5, ambassador: true, starOfTheMonth: true })).toEqual(["ambassador", "star_of_the_month"]);
    expect(badgesFor({ founding: false, referrals: 9, articles: 0, ambassador: false, starOfTheMonth: false })).toEqual(["connector"]);
    expect(BADGE_ORDER).toEqual(["founding", "connector", "storyteller", "ambassador", "star_of_the_month"]);
  });
  it("leaves out, by name, every §7 badge whose fact has no table yet", () => {
    expect(Object.keys(NOT_YET)).toEqual(["collaborator", "host", "wellness_champion"]);
    for (const missing of Object.keys(NOT_YET)) expect(BADGE_ORDER).not.toContain(missing);
  });
  it("counts a month in New York", () => {
    expect(clubMonth(new Date("2026-12-01T04:59:00Z"))).toBe("2026-11"); // 23:59 on 30 November in New York
    expect(clubMonth(new Date("2026-12-01T05:00:00Z"))).toBe("2026-12");
    expect(["2026-12", "2026-13", "2026-00", "2026-1", "x", 202612].map(isMonth)).toEqual([true, false, false, false, false, false]);
  });
});

describe("reading badges", () => {
  it("computes them from the stored flags and this month's star, for listed members and the reader herself", () => {
    setMemberTier(as(ADMIN), { id: ANA, founding: true });
    setMemberTier(as(ADMIN), { id: BEA, ambassador: true, founding: true });
    setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: BEA });
    setStarOfTheMonth(as(ADMIN), { month: "2026-11", id: ANA });
    const seen = memberBadges(as(ANA), DEC);
    expect(seen).toEqual({ [key(ANA)]: ["founding"], [key(BEA)]: ["founding", "ambassador", "star_of_the_month"] });
    expect(memberBadges(as(ANA), new Date("2026-11-20T15:00:00Z"))[key(ANA)]).toEqual(["founding", "star_of_the_month"]);
    // Cora's switch is off: others don't get her badges, she gets her own.
    run("update profiles set founding = 1 where id = ?", CORA);
    expect(memberBadges(as(ANA), DEC)[key(CORA)]).toBeUndefined();
    expect(memberBadges(as(CORA), DEC)[key(CORA)]).toEqual(["founding"]);
  });
  it("gives Storyteller at 6 published articles; a draft or an unpublished one doesn't count", () => {
    const write = (n: number, status: "draft" | "published") => {
      for (let i = 0; i < n; i++) {
        const k = `${status}-${Math.random().toString(36).slice(2)}`;
        run(`insert into articles (id, author_id, slug, title, body, status, published_at, first_published_month) values (?, ?, ?, 'T', 'B', ?, ?, ?)`,
          k, ANA, k, status, status === "published" ? now() : null, status === "published" ? "2026-12" : null);
      }
    };
    write(5, "published"); write(3, "draft");
    expect(memberBadges(as(BEA), DEC)[key(ANA)]).toEqual([]);
    write(1, "published");
    expect(memberBadges(as(BEA), DEC)[key(ANA)]).toEqual(["storyteller"]);
    run("update articles set status = 'draft' where id = (select id from articles where status = 'published' limit 1)");
    expect(memberBadges(as(BEA), DEC)[key(ANA)]).toEqual([]);
  });
  it("gives Connector at 5 introductions she made, never for being introduced", () => {
    introduce(ANA, 4);
    expect(memberBadges(as(BEA), DEC)[key(ANA)]).toEqual([]);
    introduce(ANA, 1);
    expect(memberBadges(as(BEA), DEC)[key(ANA)]).toEqual(["connector"]);
    introduce(BEA, 2);
    expect(memberBadges(as(ANA), DEC)[key(CORA)]).toBeUndefined();
    expect(memberBadges(as(CORA), DEC)[key(CORA)]).toEqual([]);
  });
  it("gives nothing to an account that may not read members, and refuses a signed-out caller", () => {
    setMemberTier(as(ADMIN), { id: ANA, founding: true });
    expect(memberBadges(as(PEN), DEC)).toEqual({});
    expect(memberBadges(as(DORA), DEC)).toEqual({});
    expect(() => memberBadges(as(null), DEC)).toThrow(expect.objectContaining({ status: 401 }));
    expect(Object.keys(memberBadges(as(ADMIN), DEC))).toContain(key(ANA));
  });
  it("gives a Guest, whose tier has no directory, only her own", () => {
    setMemberTier(as(ADMIN), { id: ANA, founding: true });
    setMemberTier(as(ADMIN), { id: BEA, tier: "guest", founding: true });
    try {
      expect(memberBadges(as(BEA), DEC)).toEqual({ [key(BEA)]: ["founding"] });
    } finally {
      setMemberTier(as(ADMIN), { id: BEA, tier: "member" });
    }
  });
});

describe("Star of the Month", () => {
  it("only an admin names or clears it, each change logged with the month and who it named before", () => {
    const before = audits().length;
    for (const who of [ANA, PEN, null]) expect(() => setStarOfTheMonth(as(who), { month: "2026-12", id: ANA })).toThrow(expect.objectContaining({ status: who ? 403 : 401 }));
    expect(starsOfTheMonth(as(ADMIN))).toEqual([]);
    setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: ANA });
    setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: ANA }); // no change, no row
    const list = setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: BEA });
    expect(list.map((s) => [s.month, s.id, s.name])).toEqual([["2026-12", BEA, "Bea"]]);
    setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: null });
    expect(starsOfTheMonth(as(ADMIN))).toEqual([]);
    const rows = audits().slice(before);
    expect(rows.map((r) => [r.actor_id, r.subject_id, JSON.parse(r.detail)])).toEqual([
      [ADMIN, ANA, { month: "2026-12", from: null, to: ANA }],
      [ADMIN, BEA, { month: "2026-12", from: ANA, to: BEA }],
      [ADMIN, BEA, { month: "2026-12", from: BEA, to: null }],
    ]);
    expect(() => starsOfTheMonth(as(ANA))).toThrow(expect.objectContaining({ status: 403 }));
  });
  it("names only an approved member, takes only a real month and nothing else", () => {
    const before = audits().length;
    for (const who of [PEN, DORA, id("ff")]) expect(() => setStarOfTheMonth(as(ADMIN), { month: "2026-12", id: who })).toThrow(expect.objectContaining({ status: 409 }));
    for (const input of [{ month: "2026-13", id: ANA }, { month: "2026-12", id: 5 }, { month: "2026-12", id: ANA, extra: 1 }, "2026-12", null])
      expect(() => setStarOfTheMonth(as(ADMIN), input)).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => run("insert into star_of_the_month (month, user_id) values ('2026-13', ?)", ANA)).toThrow(/CHECK/);
    expect(audits()).toHaveLength(before);
  });
});
