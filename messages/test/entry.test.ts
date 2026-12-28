// The Vercel entry (api/server.ts) over a real Postgres, which only exists when MESSAGES_TEST_DATABASE_URL is set: the
// pools survive every connection being killed (a database that slept), and the adapter hears again afterwards.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService, type Service } from "../src/app.ts";
import type { DbPool, ListenPool } from "../src/db.ts";
import { account, call, listen, member } from "./helpers.ts";
import type { Started } from "./service.ts";
import { sign } from "../../src/features/messages/token.ts";

const base = process.env.MESSAGES_TEST_DATABASE_URL;
const name = `messages_entry_${randomBytes(5).toString("hex")}`;
const secret = randomBytes(24).toString("hex");
let entry: Service | undefined;
let second: Service | undefined;
let admin: pg.Pool | undefined;
const secondPools: pg.Pool[] = [];

const urlFor = (database: string) => { const u = new URL(base!); u.pathname = `/${database}`; return u.toString(); };
const listening = async (service: Service) => { await new Promise<void>((r) => service.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${(service.address() as AddressInfo).port}`; };
const handle = (url: string): Started => ({ url, secret, token: (who: string, at = Date.now()) => sign(secret, { scope: "member", sub: who }, at), grant: (who: string, other: string) => sign(secret, { scope: "open", sub: who, with: other }), siteToken: () => sign(secret, { scope: "site", sub: "site" }) }) as unknown as Started;

describe.runIf(base)("api/server.ts over Postgres", () => {
  beforeAll(async () => {
    admin = new pg.Pool({ connectionString: base, max: 1 });
    admin.on("error", () => {});
    await admin.query(`CREATE DATABASE ${name}`);
    Object.assign(process.env, { DATABASE_URL: urlFor(name), MESSAGES_SECRET: secret, ALLOWED_ORIGINS: "https://site.example" });
    delete process.env.DATABASE_URL_UNPOOLED;
    entry = (await import("../api/server.ts")).default;
    const mk = () => { const p = new pg.Pool({ connectionString: urlFor(name), max: 4 }); p.on("error", () => {}); secondPools.push(p); return p; };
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

  it("goes on after every connection to its database is killed, and hears the other instance again", async () => {
    const aUrl = `http://127.0.0.1:${(entry!.address() as AddressInfo).port}`;
    const bUrl = await listening(second!);
    const a = member(handle(aUrl), account("a")), b = member(handle(bUrl), account("b"));
    const id = (await a.open(b.id)).body.id;
    const tab = await listen(handle(aUrl), handle(aUrl).token(a.id));
    await b.send(id, "before the database slept");
    await tab.next("message");

    await admin!.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()", [name]);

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
    tab.close();
  }, 60_000);
});
