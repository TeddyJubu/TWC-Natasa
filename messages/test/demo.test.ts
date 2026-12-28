// DEMO=on: six made-up members and four addresses, which are plain 404s when it is off, and which never touch a real account.
import { afterAll, describe, expect, it } from "vitest";
import { verify } from "../../src/features/messages/token.ts";
import { DEMO_PEOPLE } from "../src/demo.ts";
import { account, call, member } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

const started: Started[] = [];
const start = async (options: Parameters<typeof startService>[0] = {}) => { const x = await startService(options); started.push(x); return x; };
afterAll(async () => { for (const x of started.reverse()) await x.stop(); });

const AREAS = ["North Brooklyn", "Western Queens", "Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"];

describe("with DEMO off", () => {
  it("answers every demo address with the plain not-found", async () => {
    const s = await start();
    for (const [method, path] of [["GET", "/demo/people"], ["POST", "/demo/session"], ["POST", "/demo/grant"], ["POST", "/demo/reset"]] as const) {
      const r = await call(s, method, path, { body: method === "POST" ? { as: "demo-1" } : undefined });
      expect([r.status, r.body.code], path).toEqual([404, "NOT_FOUND"]);
    }
    // And a same-origin page is no reason to let a foreign Origin in.
    expect((await call(s, "GET", "/healthz", { headers: { origin: s.url } })).status).toBe(403);
  });
});

describe("with DEMO on", () => {
  it("lists six made-up members of the five areas, with ids demo-1 to demo-6", async () => {
    const s = await start({ demo: true });
    const r = await call(s, "GET", "/demo/people");
    expect(r.status).toBe(200);
    expect(r.body.people).toHaveLength(6);
    expect(r.body.people.map((p: { id: string }) => p.id)).toEqual(["demo-1", "demo-2", "demo-3", "demo-4", "demo-5", "demo-6"]);
    expect(r.body.people.map((p: { number: number }) => p.number)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const p of r.body.people) {
      expect(p.name).toMatch(/^\S+ \S+/);
      expect(AREAS).toContain(p.area);
    }
    expect(new Set(r.body.people.map((p: { area: string }) => p.area))).toEqual(new Set(AREAS));
    expect(r.body.people).toEqual(DEMO_PEOPLE);
  });

  it("gives a session for any of them and for no one else", async () => {
    const s = await start({ demo: true });
    const r = await call(s, "POST", "/demo/session", { body: { as: "demo-3" } });
    expect(r.body.me).toBe("demo-3");
    expect(verify(s.secret, r.body.token, "member")).toMatchObject({ sub: "demo-3" });
    expect(verify(s.secret, r.body.token, "site")).toBeNull();
    for (const as of ["real-1", "demo-7", "demo-0", "", 3, null, undefined, "DEMO-1", "demo-1 "]) {
      expect((await call(s, "POST", "/demo/session", { body: { as } })).body.code, String(as)).toBe("INVALID");
    }
    // It works as any other token does.
    const list = await call(s, "GET", "/v1/conversations", { token: r.body.token });
    expect(list.status).toBe(200);
  });

  it("starts with a few friendly conversations, some unread", async () => {
    const s = await start({ demo: true });
    const one = member(s, "demo-1");
    const list = (await one.list()).body.conversations;
    expect(list.length).toBeGreaterThanOrEqual(3);
    expect(list.every((c) => c.with.startsWith("demo-") && c.last)).toBe(true);
    expect((await one.unread()).body.count).toBeGreaterThanOrEqual(1);
    expect((await member(s, "demo-5").list()).body.conversations.length).toBeGreaterThanOrEqual(1);
    // Conversations are newest first.
    const times = list.map((c) => new Date(c.updatedAt).getTime());
    expect(times).toEqual([...times].sort((x, y) => y - x));
  });

  it("gives a grant for one of them to open a conversation with another, never with herself or a stranger", async () => {
    const s = await start({ demo: true });
    const session = (await call(s, "POST", "/demo/session", { body: { as: "demo-6" } })).body;
    const grant = await call(s, "POST", "/demo/grant", { body: { as: "demo-6", number: 4 } });
    expect(verify(s.secret, grant.body.grant, "open")).toMatchObject({ sub: "demo-6", with: "demo-4" });
    const opened = await call(s, "POST", "/v1/conversations", { token: session.token, body: { grant: grant.body.grant } });
    expect([opened.status, opened.body.with]).toEqual([200, "demo-4"]);
    for (const body of [{ as: "demo-6", number: 6 }, { as: "demo-6", number: 7 }, { as: "demo-6", number: 0 }, { as: "demo-6", number: "4" }, { as: "someone", number: 1 }, { number: 1 }, {}]) {
      expect((await call(s, "POST", "/demo/grant", { body })).body.code, JSON.stringify(body)).toBe("INVALID");
    }
  });

  it("resets to the seeded state, wiping what was written, blocks and rate counts included", async () => {
    const s = await start({ demo: true });
    const one = member(s, "demo-1"), two = member(s, "demo-2");
    const before = (await one.list()).body.conversations.map((c) => ({ with: c.with, last: c.last!.body, unread: c.unread }));
    const id = (await one.open("demo-2")).body.id;
    await one.send(id, "something new");
    await two.block(id);
    expect((await one.list()).body.conversations.length).toBeGreaterThan(before.length - 1);
    const reset = await call(s, "POST", "/demo/reset");
    expect([reset.status, reset.body]).toEqual([200, { ok: true }]);
    expect((await one.list()).body.conversations.map((c) => ({ with: c.with, last: c.last!.body, unread: c.unread }))).toEqual(before);
    expect(Number((await s.backing.pool.query("SELECT count(*) AS n FROM blocks")).rows[0]!.n)).toBe(0);
    expect(Number((await s.backing.pool.query("SELECT count(*) AS n FROM sends")).rows[0]!.n)).toBe(0);
  });

  it("seeds only an empty database: a second instance leaves what is there", async () => {
    const first = await start({ demo: true });
    const one = member(first, "demo-1");
    const id = (await one.list()).body.conversations[0]!.id;
    await one.send(id, "kept across instances");
    const second = await start({ demo: true, share: first });
    await second.service.ready();
    expect((await member(second, "demo-1").messages(id)).body.messages.at(-1)!.body).toBe("kept across instances");
  });

  it("lets its own page, served from the same host, call it, and nobody else's", async () => {
    const s = await start({ demo: true });
    const own = await call(s, "GET", "/demo/people", { headers: { origin: s.url } });
    expect([own.status, own.headers.get("access-control-allow-origin")]).toEqual([200, s.url]);
    expect((await call(s, "GET", "/demo/people", { headers: { origin: "https://evil.example" } })).status).toBe(403);
  });
});

describe("over a database that holds a real account", () => {
  it("refuses to start, answers every request with a failure, and wipes nothing", async () => {
    const real = await start();
    const a = member(real, account("real-a")), b = member(real, account("real-b"));
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "real words");
    const demo = await start({ demo: true, share: real });
    await expect(demo.service.ready()).rejects.toThrow("refuses to run");
    await expect(demo.service.ready()).rejects.toThrow("refuses to run");
    for (const [method, path] of [["GET", "/demo/people"], ["POST", "/demo/reset"], ["GET", "/healthz"]] as const) {
      const r = await call(demo, method, path);
      expect([r.status, r.body.code], path).toEqual([500, "FAILED"]);
    }
    expect(demo.lines.every((l) => l.startsWith("[messages] ") && !l.includes("real-"))).toBe(true);
    expect((await a.messages(id)).body.messages.map((m) => m.body)).toEqual(["real words"]);
  });

  it("refuses to reset when a real account has turned up since it started", async () => {
    const demo = await start({ demo: true });
    expect((await call(demo, "GET", "/demo/people")).status).toBe(200);
    const plain = await start({ share: demo });
    const a = member(plain, account("real-a")), b = member(plain, account("real-b"));
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "must survive");
    const r = await call(demo, "POST", "/demo/reset");
    expect([r.status, r.body.code]).toEqual([500, "FAILED"]);
    expect((await a.messages(id)).body.messages.map((m) => m.body)).toEqual(["must survive"]);
  });
});
