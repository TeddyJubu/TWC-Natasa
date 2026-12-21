// "Where do you live?" on the server (neighborhoods.server.ts): who may ask, how often, what it reads, and that the text
// she typed is kept nowhere: not in the database, the audit log, a log line, an error or the answer.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { publicError } from "@/server/request";
import { findNeighborhood } from "./neighborhoods.server";
import * as match from "./place-match";

vi.mock("./place-match", async (orig) => {
  const real = await orig<typeof import("./place-match")>();
  return { ...real, matchPlace: vi.fn(real.matchPlace) };
});

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANNA, BEA, CARA, PAT, ZOE, DEE] = ["a1", "b1", "c1", "e1", "f1", "d1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...a: (string | number | null)[]) => db.prepare(sql).run(...a);
const addUser = (who: string, status: "approved" | "pending" | "declined") => {
  const now = new Date().toISOString();
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, `Name ${who}`, `${who}@x.test`, now, now);
  run("update profiles set status = ? where id = ?", status, who);
};
const find = (who: string | null, text: unknown) => findNeighborhood(as(who), { text });
const refusal = (fn: () => unknown) => {
  try { fn(); } catch (e) { const { status, code, message } = e as { status: number; code: string; message: string }; return { status, code, message }; }
  throw new Error("expected a refusal");
};
/** Everything in the database, as one string. */
const everything = () => {
  const tables = (db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
  return JSON.stringify(Object.fromEntries(tables.map((t) => [t, db.prepare(`select * from "${t}"`).all()])));
};
const counts = () => {
  const tables = (db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").all() as { name: string }[]).map((t) => t.name);
  return Object.fromEntries(tables.map((t) => [t, (db.prepare(`select count(*) as n from "${t}"`).get() as { n: number }).n]));
};

beforeAll(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-find-")));
  db = openDb(":memory:");
  addUser(ANNA, "approved"); addUser(BEA, "approved"); addUser(CARA, "approved"); addUser(DEE, "approved");
  addUser(PAT, "pending"); addUser(ZOE, "declined");
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => vi.unstubAllEnvs());

describe("who may ask", () => {
  it("nobody who is signed out", () => {
    expect(refusal(() => find(null, "Astoria"))).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
  });

  it("a member, and one still waiting for her answer, as the profile's own save allows (an account that was declined has no editor)", () => {
    expect(find(ANNA, "Astoria")).toEqual({ kind: "sure", hood: { name: "Astoria", con: "wq" } });
    expect(find(PAT, "Greenpiont")).toEqual({ kind: "sure", hood: { name: "Greenpoint", con: "nb" } });
  });
});

describe("what it reads", () => {
  it("the neighborhoods that are on, not the ones an admin switched off", () => {
    expect(find(BEA, "Rego Park")).toMatchObject({ kind: "sure" });
    run("update neighborhoods set active = 0 where slug = 'rego-park'");
    expect(find(BEA, "Rego Park")).toEqual({ kind: "con", con: "wq", via: "place", place: "Rego Park" });
    run("update neighborhoods set active = 1 where slug = 'rego-park'");
    expect(find(BEA, "Rego Park")).toMatchObject({ kind: "sure" });
  });

  it("a neighborhood an admin adds is offered, and put in no constellation until the five cover it", () => {
    run("insert into neighborhoods (slug, name, color, sort_order) values ('yonkers', 'Yonkers', '#123456', 90)");
    expect(find(BEA, "yonkrs")).toEqual({ kind: "sure", hood: { name: "Yonkers", con: null } });
    run("delete from neighborhoods where slug = 'yonkers'");
  });

  it("refuses what is not a short text, without a word of it in the refusal", () => {
    const secret = "zorblaxx-the-secret";
    for (const bad of [undefined, null, 5, { secret }, [secret], `${secret} ${"x".repeat(400)}`]) {
      const r = refusal(() => find(CARA, bad));
      expect(r).toMatchObject({ status: 400, message: "Invalid search." });
      expect(JSON.stringify(r)).not.toContain(secret);
    }
    expect(refusal(() => findNeighborhood(as(CARA), "Astoria")).status).toBe(400);
    expect(refusal(() => findNeighborhood(as(CARA), null)).status).toBe(400);
  });

  it("answers nothing typed with empty, and nothing it knows with none", () => {
    expect(find(CARA, "")).toEqual({ kind: "empty" });
    expect(find(CARA, "banana")).toEqual({ kind: "none" });
  });
});

describe("how often", () => {
  it("20 times in ten minutes for one member, then asks her to wait, or choose from the list", () => {
    for (let i = 0; i < 20; i++) find(DEE, i % 2 ? "Astoria" : "11222");
    const r = refusal(() => find(DEE, "Astoria"));
    expect(r).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(r.message).toMatch(/choose from the list/);
    // Another member is not held up, and she is still counted when the text was not worth a look.
    expect(find(ANNA, "Astoria")).toMatchObject({ kind: "sure" });
    expect(refusal(() => find(DEE, "")).status).toBe(429);
  });

  it("a refusal of the shape comes before a count, so a bad call costs her nothing", () => {
    for (let i = 0; i < 30; i++) expect(refusal(() => find(ZOE, 5)).status).toBe(400);
    expect(find(ZOE, "Astoria")).toMatchObject({ kind: "sure" });
  });
});

describe("what it keeps", () => {
  const secret = "zorblaxx-mulberry-lane";
  const noise = () => ["log", "info", "warn", "error", "debug"].map((m) => vi.spyOn(console, m as "log").mockImplementation(() => undefined));

  it("writes nothing: not a row in any table, the audit log included, and nothing of it in the database", () => {
    const before = counts();
    const audit = (db.prepare("select count(*) as n from audit_log").get() as { n: number }).n;
    for (const text of [`${secret} Astoria 11106`, `${secret} 11222`, `${secret} Park Slope`, secret, `${secret} 90210`]) find(BEA, text);
    expect(counts()).toEqual(before);
    expect((db.prepare("select count(*) as n from audit_log").get() as { n: number }).n).toBe(audit);
    expect(everything()).not.toContain(secret);
  });

  it("the answer holds no word of it", () => {
    for (const text of [`${secret} Astoria`, `${secret} 11222`, `${secret} North Brooklyn`, secret, `${secret} 90210`]) {
      expect(JSON.stringify(find(BEA, text))).not.toContain(secret);
    }
  });

  it("logs nothing, a lookup that goes wrong included, and the refusal for it is a fixed sentence", () => {
    const spies = noise();
    find(BEA, `${secret} Astoria`);
    vi.mocked(match.matchPlace).mockImplementationOnce(() => { throw new Error(`could not read ${secret}`); });
    const r = refusal(() => find(BEA, `${secret} Astoria`));
    expect(r).toEqual({ status: 500, code: "INTERNAL", message: "We couldn’t look that up just now. Please choose from the list." });
    // What serve() would make of it: the same refusal, and nothing logged for it.
    vi.mocked(match.matchPlace).mockImplementationOnce(() => { throw new Error(`could not read ${secret}`); });
    let thrown: unknown;
    try { find(BEA, `${secret} Astoria`); } catch (e) { thrown = e; }
    expect(publicError(thrown)).toBe(thrown);
    for (const spy of spies) expect(JSON.stringify(spy.mock.calls), spy.getMockName()).not.toContain(secret);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
