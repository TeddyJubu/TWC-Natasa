// An instance answers a handshake only while it can hear the others: @socket.io/postgres-adapter starts its LISTEN in the
// background, so a fresh instance (or one whose listening connection has just gone) would otherwise take a socket that
// then misses news. Here the adapter's LISTEN is made slow, and its listener is made to drop.
import type { EventEmitter } from "node:events";
import { afterAll, describe, expect, it } from "vitest";
import type { ListenClient, ListenPool } from "../src/db.ts";
import { account, call, listen, member, quiet, refusedSocket, until } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

const started: Started[] = [];
const start = async (options: Parameters<typeof startService>[0] = {}) => { const s = await startService(options); started.push(s); return s; };
afterAll(async () => { for (const s of started) await s.stop(); });

/** A listening connection the test can slow down (every LISTEN waits for `release`) and cut. */
function control() {
  let gate: Promise<void> | null = null;
  let openGate = () => {};
  const clients: (ListenClient & { processID?: number })[] = [];
  const state = { connects: 0 };
  return {
    state,
    wrap: (inner: ListenPool): ListenPool => ({
      connect: async () => {
        state.connects += 1;
        const client: ListenClient & { processID?: number } = await inner.connect();
        clients.push(client);
        const query = client.query.bind(client);
        client.query = async (text: string, params?: unknown[]) => {
          const waiting = /^\s*LISTEN\b/i.test(text) ? gate : null;
          if (waiting) await waiting;
          return query(text, params);
        };
        return client;
      },
    }),
    /** The next LISTEN, and every one after it, waits. */
    hold: () => { gate = new Promise<void>((resolve) => { openGate = () => { gate = null; resolve(); }; }); },
    release: () => openGate(),
    /** The listening connection is lost: its backend is killed on a real Postgres, its `end` is sent on PGlite. */
    drop: async (s: Started) => {
      const client = clients.at(-1)!;
      if (s.backing.kind === "postgres") await s.backing.pool.query("SELECT pg_terminate_backend($1)", [client.processID]);
      else (client as unknown as EventEmitter).emit("end");
    },
  };
}

describe("a fresh instance", () => {
  it("holds a handshake until its LISTEN has completed, while plain requests are answered, and then hears the other instance", async () => {
    const slow = control();
    slow.hold();
    const a = await start();
    const b = await start({ share: a, wrapListenPool: slow.wrap });
    expect(b.service.hears()).toBe(false);

    const who = account("slow"), other = account("other");
    let connected = false;
    const pending = listen(b, b.token(who)).then((tab) => { connected = true; return tab; });
    await quiet(500);
    expect(connected).toBe(false);
    // Only the handshake waits: this instance's requests are answered already.
    expect((await call(b, "GET", "/healthz")).status).toBe(200);
    expect((await call(b, "GET", "/v1/unread", { token: b.token(who) })).body).toEqual({ count: 0 });

    slow.release();
    const tab = await pending;
    expect(b.service.hears()).toBe(true);

    // A write through the other instance now reaches the tab on this one.
    const id = (await member(a, who).open(other)).body.id;
    const sent = (await member(a, other).send(id, "written on the other instance")).body;
    expect(await tab.next("message")).toMatchObject({ id: sent.id, body: "written on the other instance" });
    tab.close();
  });

  it("refuses the handshake with FAILED once the wait is over, so the client asks again, and checks the token first", async () => {
    const slow = control();
    slow.hold();
    const s = await start({ wrapListenPool: slow.wrap, adapter: { listenWaitMs: 1000 } });
    const who = account("late");

    const t0 = Date.now();
    expect(await refusedSocket(s, s.token(who))).toBe("FAILED");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(900);

    // A token that is no good is never made to wait.
    const t1 = Date.now();
    expect(await refusedSocket(s, "forged")).toBe("UNAUTHENTICATED");
    expect(Date.now() - t1).toBeLessThan(700);

    // Once it hears, the same client's next try is let in.
    slow.release();
    await until(() => s.service.hears(), "the instance to hear");
    const tab = await listen(s, s.token(who));
    tab.close();
  }, 20_000);

  it("lets a waiting handshake go when the service stops, instead of holding the shutdown for the wait", async () => {
    const slow = control();
    slow.hold();
    const s = await start({ wrapListenPool: slow.wrap });
    const waiting = refusedSocket(s, s.token(account("stopped")));
    await quiet(300);
    const t = Date.now();
    await s.stop();
    expect(Date.now() - t).toBeLessThan(3000);
    expect(["FAILED", "closed"]).toContain(await waiting);
  }, 20_000);

  it("has nothing to wait for without the adapter: that instance is alone", async () => {
    const s = await start({ adapter: false });
    expect(s.service.hears()).toBe(true);
    (await listen(s, s.token(account("alone")))).close();
  });
});

describe("an instance that loses its listening connection", () => {
  it("closes its sockets so the tabs reconnect, holds a new handshake until it listens again, and then delivers", async () => {
    const c = control();
    const s = await start({ wrapListenPool: c.wrap });
    await until(() => s.service.hears(), "the instance to hear");
    const x = account("x"), y = account("y");
    // t1 is a client that reconnects by itself, as socket.io-client does after a closed connection; t2 does not.
    const t1 = await listen(s, () => s.token(x), { reconnection: true }), t2 = await listen(s, s.token(y));

    // The adapter's reconnection (one to three seconds after the loss) will wait on its LISTEN.
    c.hold();
    await c.drop(s);
    await until(() => t1.reasons.length > 0 && t2.reasons.length > 0, "both tabs to be closed", 4000);
    // "transport close", not "io server disconnect": after the first a client reconnects by itself, after the second never.
    expect([t1.reasons[0], t2.reasons[0]]).toEqual(["transport close", "transport close"]);
    expect(s.service.hears()).toBe(false);
    expect(s.lines.filter((l) => /listening connection lost; closed 2 sockets/.test(l))).toHaveLength(1);

    let connected = false;
    const again = listen(s, s.token(x)).then((tab) => { connected = true; return tab; });
    // The first connection was the adapter's own start; the second is its reconnection, whose LISTEN is held.
    await until(() => c.state.connects >= 2, "the adapter to reconnect", 6000);
    await quiet(400);
    expect(connected).toBe(false);
    expect(t1.socket.connected).toBe(false);

    c.release();
    const tab = await again;
    expect(s.service.hears()).toBe(true);
    // t1 came back on its own, with nothing done by the test.
    await until(() => t1.socket.connected, "the tab to reconnect by itself", 8000);

    const id = (await member(s, x).open(y)).body.id;
    const sent = (await member(s, y).send(id, "after it listened again")).body;
    expect(await tab.next("message")).toMatchObject({ id: sent.id });
    expect(await t1.next("message")).toMatchObject({ id: sent.id });
    tab.close();
    t1.close();
  }, 30_000);

  it("is not a loss when the service itself stops", async () => {
    const c = control();
    const s = await start({ wrapListenPool: c.wrap });
    await until(() => s.service.hears(), "the instance to hear");
    const tab = await listen(s, s.token(account("stays")));
    await s.stop();
    expect(s.lines.filter((l) => /listening connection lost/.test(l))).toHaveLength(0);
    tab.close();
  });
});
