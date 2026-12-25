// My market on a real database: who reads a member's tab (the Lexicon's rule on her market visibility), what a tier
// allows (MARKET_ITEMS), what a listing may hold, offers past their end, an admin's logged take-down, and erasure.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { AccessError } from "@/server/guard";
import type { Ctx } from "@/server/context.server";
import { MARKET_ITEMS } from "@/features/membership/plans";
import { deleteMarketItem, marketTab, ownMarket, removeMarketItem, saveMarketItem, setMarketVisibility } from "./market.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ANA, BEA, CORA, DORA, PEN] = ["a1", "b1", "c1", "d1", "e1", "f1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
const NOON = new Date("2026-12-09T17:00:00Z");
function member(who: string, name: string, hood: string, listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ? where id = ?", listed ? 1 : 0, name, hood, who);
}
const num = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const slug = (who: string) => `x-${num(who)}`;
const tab = (reader: string | null, owner: string) => marketTab(as(reader), slug(owner), NOON);
const titles = (reader: string | null, owner: string) => tab(reader, owner)?.items.map((i) => i.title) ?? null;
const add = (who: string, item: Record<string, unknown>) => saveMarketItem(as(who), { kind: "give", title: "Monstera cutting", ...item }, NOON);

beforeAll(() => { vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-market-"))); });
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => {
  db = openDb(":memory:");
  member(ADMIN, "Admin Person", "Astoria", false);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  member(ANA, "Ana Petrović", "Astoria");   // Western Queens; Business, so her offers are allowed
  run("update profiles set tier = 'business' where id = ?", ANA);
  member(BEA, "Bea Gomez", "Sunnyside");    // Western Queens
  member(CORA, "Cora Lee", "Greenpoint");   // North Brooklyn, on Business: she reads members in every constellation
  run("update profiles set tier = 'business' where id = ?", CORA);
  member(DORA, "Dora Quiet", "Astoria", false);
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Pen', 'pen@x.test', 1, ?, ?)`, PEN, now(), now());
});

describe("a new listing sent again after a lost answer", () => {
  it("is one listing, with her newer words, or a new one when the first has gone", () => {
    const again = (title: string) => saveMarketItem(as(ANA), { kind: "give", title, attempt: "b".repeat(32) }, NOON).items.map((i) => i.title);
    expect([again("Linen"), again("Linen"), again("Linen cloth")]).toEqual([["Linen"], ["Linen"], ["Linen cloth"]]);
    deleteMarketItem(as(ANA), { id: ownMarket(as(ANA), NOON).items[0]!.id }, NOON);
    expect(again("Linen napkins")).toEqual(["Linen napkins"]);
  });
});

describe("who reads a member's market", () => {
  it("approved members and admins, never a signed-out or pending caller, and nothing that would show an empty tab", () => {
    expect(tab(BEA, ANA)).toBeNull();
    add(ANA, {});
    expect(titles(BEA, ANA)).toEqual(["Monstera cutting"]);
    expect(titles(ADMIN, ANA)).toEqual(["Monstera cutting"]);
    expect(tab(null, ANA)).toBeNull();
    expect(tab(PEN, ANA)).toBeNull();
    expect(marketTab(as(BEA), "not-a-slug", NOON)).toBeNull();
  });
  it("her own tab, even empty or unlisted; another unlisted member's never", () => {
    expect(tab(ANA, ANA)).toEqual({ name: "Ana", own: true, admin: false, items: [] });
    add(DORA, {});
    expect(titles(DORA, DORA)).toEqual(["Monstera cutting"]);
    expect(tab(BEA, DORA)).toBeNull();
    expect(tab(ADMIN, DORA)).toBeNull();
  });
  it("follows her visibility: hidden is hers alone, constellation needs hers (admins pass), everyone reads as members", () => {
    add(ANA, {});
    setMarketVisibility(as(ANA), { visibility: "hidden" });
    expect([tab(BEA, ANA), tab(ADMIN, ANA)]).toEqual([null, null]);
    expect(titles(ANA, ANA)).toEqual(["Monstera cutting"]);
    setMarketVisibility(as(ANA), { visibility: "constellation" });
    expect(titles(BEA, ANA)).toEqual(["Monstera cutting"]);
    expect(tab(CORA, ANA)).toBeNull();
    expect(titles(ADMIN, ANA)).toEqual(["Monstera cutting"]);
    setMarketVisibility(as(ANA), { visibility: "everyone" });
    expect(tab(null, ANA)).toBeNull();
    expect(titles(CORA, ANA)).toEqual(["Monstera cutting"]);
    expect(() => setMarketVisibility(as(ANA), { visibility: "public" })).toThrow(/Invalid/);
  });
  it("shows an offer until its end date, then only to her, marked as ended", () => {
    add(ANA, { kind: "offer", title: "15% off a first session", endsOn: "2026-12-09" });
    add(ANA, { kind: "offer", title: "Free consult", endsOn: "2026-12-08" });
    expect(titles(BEA, ANA)).toEqual(["15% off a first session"]);
    expect(tab(ANA, ANA)!.items.map((i) => [i.title, i.expired ?? false])).toEqual([["15% off a first session", false], ["Free consult", true]]);
  });
  it("is no tab at all to others when her only listing is an offer that has ended, and still hers", () => {
    run("update profiles set tier = 'business' where id = ?", BEA);
    add(BEA, { kind: "offer", title: "Free consult", endsOn: "2026-12-08" });
    expect([tab(ANA, BEA), tab(ADMIN, BEA)]).toEqual([null, null]);
    expect(tab(BEA, BEA)!.items).toEqual([expect.objectContaining({ title: "Free consult", expired: true })]);
  });
  it("flags admin tools only for an admin reading someone else's", () => {
    add(ANA, {});
    expect([tab(ADMIN, ANA)!.admin, tab(BEA, ANA)!.admin, tab(ANA, ANA)!.admin]).toEqual([true, false, false]);
  });
});

describe("what a tier allows", () => {
  it("a Guest has no market: she can't add, and nobody reads one, hers included", () => {
    add(ANA, {});
    run("update profiles set tier = 'guest' where id = ?", ANA);
    expect(() => add(ANA, { title: "Another" })).toThrow(/comes with Member/);
    expect([tab(BEA, ANA), tab(ANA, ANA)]).toEqual([null, null]);
    expect(ownMarket(as(ANA)).limit).toBe(0);
  });
  it("offers are Business's (and Nonprofit's): a Member sells, swaps and gives, and an offer kept from before is hers alone", () => {
    expect(() => add(BEA, { kind: "offer", title: "10% off" })).toThrow(/comes with Business/);
    expect(add(BEA, { kind: "sell", title: "Lamp", price: "$10" }).offers).toBe(false);
    run("update profiles set tier = 'nonprofit' where id = ?", BEA);
    expect(add(BEA, { kind: "offer", title: "10% off" }).offers).toBe(true);
    expect(titles(ANA, BEA)).toEqual(["Lamp", "10% off"]);
    run("update profiles set tier = 'member' where id = ?", BEA);
    expect(titles(ANA, BEA)).toEqual(["Lamp"]);
    expect(titles(BEA, BEA)).toEqual(["Lamp", "10% off"]);
  });
  it("every paid tier keeps MARKET_ITEMS listings, and no more", () => {
    for (const tier of ["member", "business", "nonprofit"] as const) {
      run("delete from market_items");
      run("update profiles set tier = ? where id = ?", tier, ANA);
      for (let i = 0; i < MARKET_ITEMS[tier]; i++) add(ANA, { title: `Item ${i}` });
      expect(() => add(ANA, { title: "One more" })).toThrow(/keep 6 listings/);
      expect(ownMarket(as(ANA)).items).toHaveLength(MARKET_ITEMS[tier]);
    }
  });
});

describe("a listing", () => {
  it("is refused to a signed-out or pending caller", () => {
    for (const who of [null, PEN]) {
      expect(() => add(who as string, {})).toThrow(AccessError);
      expect(() => ownMarket(as(who))).toThrow(AccessError);
    }
  });
  it("keeps a real date in the database whatever the code lets through", () => {
    expect(() => run(`insert into market_items (user_id, kind, title, ends_on) values (?, 'offer', 'x', '2027-02-30')`, ANA)).toThrow(/CHECK/);
    expect(() => run(`insert into market_items (user_id, kind, title, ends_on) values (?, 'give', 'x', '2027-02-01')`, ANA)).toThrow(/CHECK/);
  });
  it("holds a price only for sale and an end date only as an offer, within its limits", () => {
    expect(() => add(ANA, { kind: "give", price: "$5" })).toThrow(/for sale/);
    expect(() => add(ANA, { kind: "sell", endsOn: "2027-01-01" })).toThrow(/offer/);
    expect(() => add(ANA, { kind: "offer", endsOn: "2027-02-30" })).toThrow(/Invalid end date/);
    expect(() => add(ANA, { title: "  " })).toThrow(/title/);
    expect(() => add(ANA, { title: "x".repeat(81) })).toThrow(/80/);
    expect(() => add(ANA, { title: "Two\nlines" })).toThrow(/Invalid/);
    expect(() => add(ANA, { kind: "rent" })).toThrow(/Invalid kind/);
    const own = add(ANA, { kind: "sell", title: "Linen tablecloth", price: "$40", details: "Barely used.\nPick up in Astoria." });
    expect(own.items).toEqual([{ id: own.items[0]!.id, kind: "sell", title: "Linen tablecloth", price: "$40", details: "Barely used.\nPick up in Astoria." }]);
  });
  it("never reuses a removed listing's id, so a stale edit can't land on a newer one", () => {
    const old = add(ANA, { title: "Old" }).items[0]!;
    deleteMarketItem(as(ANA), { id: old.id });
    const fresh = add(ANA, { title: "New" }).items[0]!;
    expect(fresh.id).not.toBe(old.id);
    expect(() => saveMarketItem(as(ANA), { id: old.id, kind: "give", title: "Old, edited" })).toThrow(/couldn’t find/);
    expect(() => saveMarketItem(as(ANA), { kind: "give", title: "\u200b\u2060" })).toThrow(/Give it a title/); // nothing a reader could see
  });
  it("is changed or removed only by her", () => {
    const item = add(ANA, {}).items[0]!;
    expect(() => saveMarketItem(as(BEA), { id: item.id, kind: "swap", title: "Mine now" })).toThrow(/couldn’t find/);
    expect(() => deleteMarketItem(as(BEA), { id: item.id })).toThrow(/couldn’t find/);
    expect(saveMarketItem(as(ANA), { id: item.id, kind: "swap", title: "Monstera for a fern" }).items[0]).toMatchObject({ id: item.id, kind: "swap", title: "Monstera for a fern" });
    expect(deleteMarketItem(as(ANA), { id: item.id }).items).toEqual([]);
  });
});

describe("an admin's take-down", () => {
  it("only an admin, only confirmed, logged with ids only", () => {
    const item = add(ANA, {}).items[0]!;
    expect(() => removeMarketItem(as(BEA), { id: item.id, confirm: true })).toThrow(AccessError);
    expect(() => removeMarketItem(as(ADMIN), { id: item.id })).toThrow(/confirmation/);
    expect(removeMarketItem(as(ADMIN), { id: item.id, confirm: true })).toEqual({ removed: true });
    expect(ownMarket(as(ANA)).items).toEqual([]);
    expect({ ...db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind = 'market.item-removed'").get() })
      .toEqual({ actor_id: ADMIN, kind: "market.item-removed", subject_type: "market_item", subject_id: String(item.id), detail: JSON.stringify({ member: ANA, kind: "give" }) });
    expect(() => removeMarketItem(as(ADMIN), { id: item.id, confirm: true })).toThrow(/couldn’t find/);
  });
});

describe("erasure", () => {
  it("her listings go with her account", () => {
    add(ANA, {});
    run(`delete from "user" where id = ?`, ANA);
    expect(db.prepare("select count(*) as n from market_items").get()).toEqual({ n: 0 });
  });
});
