// The Worker's front (messages/cloudflare/front.ts) over a stand-in for Cloudflare's container.
import { describe, expect, it, vi } from "vitest";
import { DRAIN_TRIES, Front, IDLE_MS, INSTANCE, overHttps, PORT, TRIES, type ContainerLike } from "../cloudflare/front.ts";

/** A container that starts answering after `slow` tries. */
function stand(options: { slow?: number; running?: boolean; answer?: (r: Request) => Promise<Response>; stamp?: string; image?: string; deaf?: boolean } = {}) {
  let end: { ok: () => void; bad: (e: Error) => void } = { ok: () => {}, bad: () => {} };
  let left = options.slow ?? 0;
  const seen: Request[] = [];
  const probes: Request[] = [];
  const container = {
    running: options.running ?? false,
    images: { service: options.image ?? "registry.example/service@sha256:1" },
    signal: vi.fn((_n: number) => { if (!options.deaf) { container.running = false; end.ok(); } }),
    destroy: vi.fn(async () => { container.running = false; end.ok(); }),
    start: vi.fn(() => { container.running = true; }),
    monitor: vi.fn(() => new Promise<void>((ok, bad) => { end = { ok, bad }; })),
    setInactivityTimeout: vi.fn(async () => {}),
    getTcpPort: vi.fn((_port: number) => ({
      fetch: async (r: Request) => {
        if (new URL(r.url).host === "container") {
          probes.push(r);
          if (left > 0) { left -= 1; throw new Error("connection refused"); }
          return new Response("{}", { status: 404 });
        }
        seen.push(r);
        return options.answer ? options.answer(r) : new Response("yes");
      },
    })),
  };
  const kept: Promise<unknown>[] = [];
  const lines: string[] = [];
  const pause = vi.fn(async () => {});
  const kv = { stamp: options.stamp };
  const started = { get: async () => kv.stamp, put: async (v: string) => { kv.stamp = v; } };
  const front = new Front({ started, container: container as ContainerLike, env: { DEMO: "on" }, waitUntil: (p) => { kept.push(p); }, log: (l) => lines.push(l), pause });
  const die = async (how: "ok" | "bad") => { container.running = false; if (how === "ok") end.ok(); else end.bad(new Error("exit 1: postgres://secret")); await Promise.all(kept); };
  return { front, container, seen, probes, lines, pause, die, kv };
}
const ask = (path = "/v1/unread", init?: RequestInit) => new Request(`https://messages.example${path}`, init);

describe("the front", () => {
  it("starts the container once for requests that come together, with its environment and a time limit, and waits until it answers", async () => {
    const s = stand({ slow: 3 });
    const all = await Promise.all([s.front.fetch(ask()), s.front.fetch(ask()), s.front.fetch(ask("/healthz"))]);
    expect(all.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(s.container.start).toHaveBeenCalledTimes(1);
    expect(s.container.start).toHaveBeenCalledWith({ image: "registry.example/service@sha256:1", instance: INSTANCE, env: { DEMO: "on" }, enableInternet: true });
    expect(s.container.setInactivityTimeout).toHaveBeenCalledWith(IDLE_MS);
    expect(s.probes).toHaveLength(4);
    // Up now: the next is not asked about first.
    await s.front.fetch(ask());
    expect(s.probes).toHaveLength(4);
  });

  it("passes a request on as it came: method, path, host, headers and body", async () => {
    const s = stand();
    await s.front.fetch(ask("/v1/conversations?x=1", { method: "POST", body: "words", headers: { authorization: "Bearer t", origin: "https://site.example", upgrade: "websocket" } }));
    const r = s.seen[0]!;
    expect([r.method, r.url, await r.text()]).toEqual(["POST", "http://messages.example/v1/conversations?x=1", "words"]);
    expect([r.headers.get("authorization"), r.headers.get("origin"), r.headers.get("upgrade")]).toEqual(["Bearer t", "https://site.example", "websocket"]);
    expect(s.container.getTcpPort).toHaveBeenLastCalledWith(PORT);
  });

  it("gives the container's answer back untouched, so an upgraded socket stays one", async () => {
    const answer = new Response("x", { status: 201 });
    const s = stand({ answer: async () => answer });
    expect(await s.front.fetch(ask())).toBe(answer);
  });

  it.each(["ok", "bad"] as const)("starts another after one ended (%s), and logs nothing of why", async (how) => {
    const s = stand();
    await s.front.fetch(ask());
    await s.die(how);
    expect((await s.front.fetch(ask())).status).toBe(200);
    expect(s.container.start).toHaveBeenCalledTimes(2);
    expect(s.container.monitor).toHaveBeenCalledTimes(2);
    expect(s.lines.join()).not.toContain("postgres");
  });

  it("answers 503 when a request is lost on the way, never sends it twice, and looks again before the next", async () => {
    let lose = true;
    const s = stand({ answer: async () => { if (lose) throw new Error("Network connection lost"); return new Response("yes"); } });
    const lost = await s.front.fetch(ask("/v1/conversations/x/messages", { method: "POST", body: "words" }));
    expect([lost.status, lost.headers.get("retry-after"), (await lost.json()).code]).toEqual([503, "2", "FAILED"]);
    expect(s.seen).toHaveLength(1);
    expect(s.lines.join()).not.toContain("/v1");
    lose = false;
    expect((await s.front.fetch(ask())).status).toBe(200);
    expect(s.probes).toHaveLength(2);
    expect(s.container.start).toHaveBeenCalledTimes(1);
  });

  it("gives up on a container that never answers, and tries afresh for the next request", async () => {
    const s = stand({ slow: TRIES });
    expect((await s.front.fetch(ask())).status).toBe(503);
    expect(s.pause).toHaveBeenCalledTimes(TRIES);
    expect((await s.front.fetch(ask())).status).toBe(200);
  });

  it("takes over a container that already runs: its limit is set again and it is not started", async () => {
    const before = stand();
    await before.front.fetch(ask());
    const s = stand({ running: true, stamp: before.kv.stamp });
    await s.front.resume();
    expect(s.container.signal).not.toHaveBeenCalled();
    expect(s.container.setInactivityTimeout).toHaveBeenCalledWith(IDLE_MS);
    expect((await s.front.fetch(ask())).status).toBe(200);
    expect(s.container.start).not.toHaveBeenCalled();
    expect(s.container.monitor).toHaveBeenCalledTimes(1);
    const gone = stand({ running: true, stamp: before.kv.stamp });
    gone.container.setInactivityTimeout.mockRejectedValueOnce(new Error("not running"));
    await gone.front.resume();
    expect((await gone.front.fetch(ask())).status).toBe(200);
    const idle = stand();
    await idle.front.resume();
    expect(idle.container.setInactivityTimeout).not.toHaveBeenCalled();
  });

  it("replaces a container of another deployment: told to end, waited for, ended if it won't, then the new one is started", async () => {
    const before = stand();
    await before.front.fetch(ask());
    expect(before.kv.stamp).toMatch(/^[0-9a-f]{64}$/);

    const s = stand({ running: true, stamp: before.kv.stamp, image: "registry.example/service@sha256:2" });
    await s.front.resume();
    expect(s.container.signal).toHaveBeenCalledWith(15);
    expect((await s.front.fetch(ask())).status).toBe(200);
    expect(s.container.start).toHaveBeenCalledTimes(1);
    expect(s.container.destroy).not.toHaveBeenCalled();
    expect(s.kv.stamp).not.toBe(before.kv.stamp);

    const deaf = stand({ running: true, stamp: before.kv.stamp, image: "registry.example/service@sha256:2", deaf: true });
    await deaf.front.resume();
    expect((await deaf.front.fetch(ask())).status).toBe(200);
    expect(deaf.container.destroy).toHaveBeenCalledTimes(1);
    expect(deaf.pause.mock.calls.length).toBeGreaterThanOrEqual(DRAIN_TRIES);
    expect(deaf.container.start).toHaveBeenCalledTimes(1);
  });
});

describe("plain http", () => {
  it("is sent to the same address over https, and https goes on", () => {
    const sent = overHttps(new Request("http://messages.example.org/v1/unread?a=http:b", { method: "POST" }))!;
    expect([sent.status, sent.headers.get("location")]).toEqual([308, "https://messages.example.org/v1/unread?a=http:b"]);
    expect(overHttps(new Request("https://messages.example.org/v1/unread"))).toBeNull();
  });
});
