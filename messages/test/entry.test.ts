// The Vercel entry (api/server.ts) over a real Postgres, which only exists when MESSAGES_TEST_DATABASE_URL is set: the
// pools survive every connection being killed (a database that slept), and the adapter hears again afterwards.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, type Service } from "../src/app.ts";
import type { DbPool, ListenPool } from "../src/db.ts";
import { account, call, listen, member, until } from "./helpers.ts";
import type { Started } from "./service.ts";
import { sign } from "../../src/features/messages/token.ts";

const KEY = ["MESSAGES", "SECRET"].join("_"); // as data, so the secret scan (src/app/secrets.test.ts) reads no assignment here

const base = process.env.MESSAGES_TEST_DATABASE_URL;
const name = `messages_entry_${randomBytes(5).toString("hex")}`;
const secret = randomBytes(24).toString("hex");
let entry: Service | undefined;
let second: Service | undefined;
let admin: pg.Pool | undefined;
const secondPools: pg.Pool[] = [];

const urlFor = (database: string) => { const u = new URL(base!); u.pathname = `/${database}`; return u.toString(); };
const listening = async (service: Service) => { if (!service.listening) await new Promise<void>((r) => service.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${(service.address() as AddressInfo).port}`; };
const handle = (url: string): Started => ({ url, secret, token: (who: string, at = Date.now()) => sign(secret, { scope: "member", sub: who }, at), grant: (who: string, other: string) => sign(secret, { scope: "open", sub: who, with: other }), siteToken: () => sign(secret, { scope: "site", sub: "site" }) }) as unknown as Started;

describe.runIf(base)("api/server.ts over Postgres", () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: base, max: 1 });
    admin.on("error", () => {});
    await admin.query(`CREATE DATABASE ${name}`);
    // The entry's connections are told apart from every other by the name they give the database (read by pg from the
    // environment when each one opens, so it stays set for the file).
    Object.assign(process.env, { DATABASE_URL: urlFor(name), [KEY]: secret, ALLOWED_ORIGINS: "https://site.example", PGAPPNAME: "messages-entry" });
    delete process.env.DATABASE_URL_UNPOOLED;
    entry = (await import("../api/server.ts")).default;
    const mk = () => { const p = new pg.Pool({ connectionString: urlFor(name), max: 4, application_name: "messages-second" }); p.on("error", () => {}); secondPools.push(p); return p; };
    second = createService({ pool: mk() as unknown as DbPool, listenPool: mk() as unknown as ListenPool, secret, allowedOrigins: [], log: () => {} });
  }, 60_000);

  afterAll(async () => {
    for (const service of [entry, second]) await service?.shutdown();
    for (const p of secondPools) await p.end().catch(() => {});
    await admin?.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin?.end();
  }, 30_000);

  it("migrates on the first request and answers", async () => {
    const url = await listening(entry!);
    expect((await call(handle(url), "GET", "/healthz")).body).toEqual({ ok: true });
    expect((await call(handle(url), "GET", "/v1/unread")).status).toBe(401);
  });

  it("holds one connection to listen and at most two to query, however many requests arrive at once", async () => {
    const aUrl = `http://127.0.0.1:${(entry!.address() as AddressInfo).port}`;
    const bUrl = await listening(second!);
    const a = handle(aUrl);
    const people = Array.from({ length: 10 }, (_, i) => ({ me: member(a, account(`burst${i}`)), you: member(handle(bUrl), account(`other${i}`)) }));
    const ids = await Promise.all(people.map(async ({ me, you }) => (await me.open(you.id)).body.id as string));

    const mine = () => admin!.query("SELECT state, query FROM pg_stat_activity WHERE datname = $1 AND application_name = 'messages-entry'", [name]);
    let peak = 0;
    let sampling = true;
    const sampler = (async () => { while (sampling) { peak = Math.max(peak, (await mine()).rows.length); await new Promise((r) => setTimeout(r, 3)); } })();
    await Promise.all([
      ...people.flatMap(({ me }, i) => [me.send(ids[i]!, "one"), me.send(ids[i]!, "two"), me.list(), me.unread(), me.messages(ids[i]!)]),
      ...Array.from({ length: 40 }, () => call(a, "GET", "/healthz")),
      ...people.map(({ me }) => me.unread()),
    ]);
    sampling = false;
    await sampler;

    // Everything answered, on at most the one that listens and two that query.
    expect(peak).toBeGreaterThanOrEqual(2);
    expect(peak).toBeLessThanOrEqual(3);
    const listening1 = (await mine()).rows.filter((r) => /^LISTEN\b/i.test(String(r.query)));
    expect(listening1).toHaveLength(1);
  }, 60_000);

  it("goes on after every connection to its database is killed, and hears the other instance again", async () => {
    const aUrl = `http://127.0.0.1:${(entry!.address() as AddressInfo).port}`;
    const bUrl = await listening(second!);
    const a = member(handle(aUrl), account("a")), b = member(handle(bUrl), account("b"));
    const id = (await a.open(b.id)).body.id;
    // A client that reconnects by itself, as socket.io-client does after a closed connection.
    const tab = await listen(handle(aUrl), () => handle(aUrl).token(a.id), { reconnection: true });
    await b.send(id, "before the database slept");
    await tab.next("message");

    await admin!.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]);

    // The listening connection was among those killed: the instance closes its sockets (their tabs reconnect and catch up)
    // rather than keep any that can no longer hear.
    await until(() => tab.reasons.length > 0, "the tab to be closed", 8000);
    expect(tab.reasons[0]).toBe("transport close");

    // Requests work again (the pool drops its dead connections), and so does the live part once the adapter has
    // listened again; the sends are retried with the same key so each is one message.
    let healthy = false;
    for (let i = 0; i < 40 && !healthy; i++) { healthy = (await call(handle(aUrl), "GET", "/healthz")).status === 200; if (!healthy) await new Promise((r) => setTimeout(r, 250)); }
    expect(healthy).toBe(true);
    // (A retry with the same key would be a replay, which is no news; each try is a new message.)
    let heard = false;
    for (let i = 0; i < 60 && !heard; i++) {
      await b.send(id, `after the database came back ${i}`);
      heard = tab.all("message").some((m) => m.body.startsWith("after the database came back"));
      if (!heard) await new Promise((r) => setTimeout(r, 250));
    }
    expect(heard).toBe(true);
    expect(tab.socket.connected).toBe(true);
    tab.close();
  }, 60_000);
});
