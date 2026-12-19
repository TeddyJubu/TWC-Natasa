// "This month" on a member's profile: her RSVPs are read only for a reader who may see that tab of hers, and only the
// cards' facts leave the server. Cal is a stand-in; the visibility rules are T-B's, on a real database.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";

const cal = vi.hoisted(() => ({ goingSoon: vi.fn() }));
vi.mock("@/features/cal/cal.server", () => ({ goingSoon: cal.goingSoon }));

import { saveLexicon } from "@/features/lexicon/lexicon.server";
import { profileMonth } from "./month.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, BEA, CORA, DORA, PEN] = ["a2", "b2", "c2", "d2", "e2"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const now = () => new Date().toISOString();
function member(who: string, name: string, hood: string, listed = true) {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, now(), now());
  run("update profiles set status = 'approved', directory_visible = ?, full_name = ?, neighborhood = ? where id = ?", listed ? 1 : 0, name, hood, who);
}
const slug = (who: string) => `x-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
const EVENT = { id: "ev1", slug: "sunday-coffee", full: false, title: "Sunday coffee", description: "Bring a friend", location: "Kinship", mode: null, neighborhood: "Astoria", starts_at: "2026-12-13T15:00:00Z", kind: "gathering", rsvp: null };

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-month-")));
  db = openDb(":memory:");
  member(ANA, "Ana", "Astoria");          // Western Queens
  member(BEA, "Bea", "Sunnyside");        // Western Queens
  member(CORA, "Cora", "Greenpoint");     // North Brooklyn, on Business: she reads members in every constellation
  run("update profiles set tier = 'business' where id = ?", CORA);
  member(DORA, "Dora", "Astoria", false); // directory switch off
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Pen', 'pen@x.test', 1, ?, ?)`, PEN, now(), now()); // pending
});
afterAll(() => vi.unstubAllEnvs());
beforeEach(() => { cal.goingSoon.mockReset(); cal.goingSoon.mockResolvedValue([EVENT]); });

describe("profileMonth", () => {
  it("a member reads another listed member's events by her address, as the cards' facts only", async () => {
    expect(await profileMonth(as(BEA), slug(ANA))).toEqual([
      { id: "ev1", slug: "sunday-coffee", title: "Sunday coffee", starts_at: "2026-12-13T15:00:00Z", location: "Kinship", neighborhood: "Astoria" },
    ]);
    expect(cal.goingSoon).toHaveBeenCalledWith(db, `${ANA}@x.test`, expect.any(Number));
  });

  it("nobody but an approved member reads it, and never an unlisted member's, nor an unknown slug", async () => {
    expect(await profileMonth(as(null), slug(ANA))).toBeNull();
    expect(await profileMonth(as(PEN), slug(ANA))).toBeNull();
    expect(await profileMonth(as(BEA), slug(DORA))).toBeNull();
    expect(await profileMonth(as(BEA), "x-9999")).toBeNull();
    expect(await profileMonth(as(BEA), "no-number")).toBeNull();
    expect(cal.goingSoon).not.toHaveBeenCalled();
  });

  it("follows her choice for the tab: her constellation only, or hidden (she still sees her own)", async () => {
    saveLexicon(as(ANA), { visibility: { month: "constellation" } });
    expect(await profileMonth(as(BEA), slug(ANA))).not.toBeNull();
    expect(await profileMonth(as(CORA), slug(ANA))).toBeNull();
    saveLexicon(as(ANA), { visibility: { month: "hidden" } });
    expect(await profileMonth(as(BEA), slug(ANA))).toBeNull();
    expect(await profileMonth(as(ANA), slug(ANA))).not.toBeNull();
    saveLexicon(as(ANA), { visibility: { month: "members" } });
    expect(await profileMonth(as(CORA), slug(ANA))).not.toBeNull();
  });
});
