// The live part: what Socket.IO brings, to which tabs, and what closes a socket.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TYPING_EVERY_MS } from "../../src/features/messages/wire.ts";
import { account, listen, member, quiet, site, until } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

let s: Started;
beforeAll(async () => { s = await startService(); });
afterAll(async () => { await s.stop(); });

async function pair() {
  const a = member(s, account("a")), b = member(s, account("b"));
  const id = (await a.open(b.id)).body.id;
  return { a, b, id };
}

describe("news after a write", () => {
  it("reaches every tab of both members, with the sender's own key only on hers", async () => {
    const { a, b, id } = await pair();
    const a1 = await listen(s, s.token(a.id)), a2 = await listen(s, s.token(a.id)), b1 = await listen(s, s.token(b.id)), b2 = await listen(s, s.token(b.id));
    const sent = (await b.send(id, "to both of a's tabs")).body;
    expect(sent.clientId).toBeTypeOf("string");
    for (const tab of [a1, a2]) {
      const m = await tab.next("message");
      expect(m).toMatchObject({ id: sent.id, conversationId: id, from: b.id, body: "to both of a's tabs" });
      expect(m.clientId).toBeUndefined();
    }
    for (const tab of [b1, b2]) expect((await tab.next("message")).clientId).toBe(sent.clientId);
    for (const tab of [a1, a2, b1, b2]) tab.close();
  });

  it("brings a deletion to both, and a read to the other and to her own tabs", async () => {
    const { a, b, id } = await pair();
    const a1 = await listen(s, s.token(a.id)), a2 = await listen(s, s.token(a.id)), b1 = await listen(s, s.token(b.id));
    const m = (await a.send(id, "soon gone")).body;
    await b1.next("message");
    await b.read(id, m.id);
    expect(await a1.next("read")).toEqual({ conversationId: id, by: b.id, messageId: m.id });
    expect(await a2.next("read")).toEqual({ conversationId: id, by: b.id, messageId: m.id });
    expect(await b1.next("read")).toEqual({ conversationId: id, by: b.id, messageId: m.id });
    // A read that moves nothing is not news.
    await b.read(id, m.id);
    await a.remove(m.id);
    for (const tab of [a1, a2, b1]) expect(await tab.next("deleted")).toMatchObject({ id: m.id, body: "", deleted: true });
    await quiet();
    expect(a1.all("read")).toHaveLength(1);
    for (const tab of [a1, a2, b1]) tab.close();
  });

  it("tells only the opener's tabs of a new conversation, and asks the list again when an account is erased", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const a1 = await listen(s, s.token(a.id)), b1 = await listen(s, s.token(b.id));
    const id = (await a.open(b.id)).body.id;
    await a1.next("changed");
    await a.open(b.id); // the same one again: nothing new
    await quiet();
    expect(a1.all("changed")).toHaveLength(1);
    expect(b1.heard).toEqual([]);
    await site(s).erase(a.id);
    await b1.next("changed");
    expect(id).toBeTruthy();
    a1.close();
    b1.close();
  });

  it("never reaches a member who is not in the conversation, however she asks", async () => {
    const { a, b, id } = await pair();
    const stranger = await listen(s, s.token(account("stranger")));
    for (const room of [`user:${a.id}`, `user:${b.id}`, id]) {
      stranger.socket.emit("join" as never, room as never);
      stranger.socket.emit("subscribe" as never, { room } as never);
    }
    stranger.socket.emit("typing", { conversationId: id });
    const l = await listen(s, s.token(b.id));
    const m = (await a.send(id, "private")).body;
    await a.read(id, m.id);
    await b.read(id, m.id);
    await l.next("message");
    await quiet();
    expect(stranger.heard).toEqual([]);
    l.close();
    stranger.close();
  });
});

describe("typing", () => {
  it("goes to the other member only, once in TYPING_EVERY_MS however often it is sent", async () => {
    const { a, b, id } = await pair();
    const la = await listen(s, s.token(a.id)), lb = await listen(s, s.token(b.id)), lb2 = await listen(s, s.token(b.id));
    for (let i = 0; i < 6; i++) lb.socket.emit("typing", { conversationId: id });
    expect(await la.next("typing")).toEqual({ conversationId: id, from: b.id });
    await quiet();
    expect(la.all("typing")).toHaveLength(1);
    // Not back to her own tabs.
    expect(lb.all("typing")).toEqual([]);
    expect(lb2.all("typing")).toEqual([]);
    await quiet(TYPING_EVERY_MS);
    lb.socket.emit("typing", { conversationId: id });
    await until(() => la.all("typing").length === 2, "a second typing signal");
    for (const l of [la, lb, lb2]) l.close();
  }, 15_000);

  it("is not sent for a conversation she is not in", async () => {
    const { a, id } = await pair();
    const la = await listen(s, s.token(a.id));
    const stranger = await listen(s, s.token(account("stranger")));
    stranger.socket.emit("typing", { conversationId: id });
    stranger.socket.emit("typing", { conversationId: "00000000-0000-4000-8000-000000000000" });
    await quiet();
    expect(la.heard).toEqual([]);
    la.close();
    stranger.close();
  });
});

describe("a socket's life", () => {
  it("is closed when its token runs out, and comes back with a fresh one", async () => {
    const me = account("short");
    // Issued 599 seconds ago: a second or less of its ten minutes remains.
    const l = await listen(s, s.token(me, Date.now() - 599_000));
    expect(await until(() => l.reasons[0], "the socket to be closed")).toBe("io server disconnect");
    // The old token is refused now; a fresh one is not.
    l.socket.auth = { token: s.token(me, Date.now() - 700_000) };
    const refused = await new Promise<string>((resolve) => { l.socket.once("connect_error", (e) => resolve(e.message)); l.socket.connect(); });
    expect(refused).toBe("UNAUTHENTICATED");
    l.socket.auth = { token: s.token(me) };
    await new Promise<void>((resolve) => { l.socket.once("connect", () => resolve()); l.socket.connect(); });
    expect(l.socket.connected).toBe(true);
    l.close();
  }, 15_000);

  it("reconnects after the connection drops and catches up by asking for what came after", async () => {
    const { a, b, id } = await pair();
    const first = (await b.send(id, "before")).body;
    let token = s.token(a.id);
    const l = await listen(s, () => token, { reconnection: true });
    l.socket.io.reconnectionDelay(20);
    await b.send(id, "while she is connected");
    await l.next("message");
    // The transport dies under her; two messages arrive while she is away.
    token = s.token(a.id);
    const away = new Promise<void>((resolve) => l.socket.once("disconnect", () => resolve()));
    l.socket.io.engine.close();
    await away;
    const missed = [(await b.send(id, "missed 1")).body, (await b.send(id, "missed 2")).body];
    await until(() => l.socket.connected, "the socket to reconnect");
    const caught = (await a.messages(id, `?after=${first.id + 1}`)).body.messages.filter((m) => m.body.startsWith("missed"));
    expect(caught.map((m) => m.id)).toEqual(missed.map((m) => m.id));
    // And it is live again.
    const third = (await b.send(id, "live again")).body;
    expect(await l.next("message", (m) => m.id === third.id)).toMatchObject({ body: "live again" });
    l.close();
  }, 15_000);

  it("is closed for an erased account, and a token for it opens nothing", async () => {
    const { a, b } = await pair();
    const l = await listen(s, s.token(a.id));
    await site(s).erase(a.id);
    await until(() => !l.socket.connected, "the socket to close");
    expect((await a.list()).body.conversations).toEqual([]);
    expect((await b.list()).body.conversations).toEqual([]);
  });
});

describe("two instances on one database", () => {
  it("bring news to a tab on the other instance, typing and erasure included", async () => {
    const second = await startService({ share: s });
    try {
      const a = member(s, account("a")), b = member(second, account("b"));
      const id = (await a.open(b.id)).body.id;
      const onFirst = await listen(s, s.token(a.id));
      const onSecond = await listen(second, second.token(b.id));
      // Written through the second, heard on the first; and the other way round.
      const m = (await b.send(id, "across")).body;
      expect(await onFirst.next("message")).toMatchObject({ id: m.id, body: "across" });
      expect(await onSecond.next("message")).toMatchObject({ id: m.id, clientId: m.clientId });
      const back = (await a.send(id, "and back")).body;
      expect(await onSecond.next("message", (x) => x.id === back.id)).toMatchObject({ body: "and back" });
      onSecond.socket.emit("typing", { conversationId: id });
      expect(await onFirst.next("typing")).toEqual({ conversationId: id, from: b.id });
      await b.read(id, back.id);
      expect(await onFirst.next("read", (r) => r.by === b.id)).toMatchObject({ messageId: back.id });
      // Erased through the second, her socket on the first is closed.
      await site(second).erase(a.id);
      await until(() => !onFirst.socket.connected, "the first instance's socket to close");
      await onSecond.next("changed");
      onSecond.close();
    } finally { await second.stop(); }
  }, 20_000);

  it("keep the adapter's heartbeat long, and take it from the options", async () => {
    const adapter = (svc: Started) => (svc.service.io.of("/").adapter as unknown as { _opts: { heartbeatInterval: number; heartbeatTimeout: number; cleanupInterval: number } })._opts;
    expect(adapter(s).heartbeatInterval).toBe(60_000);
    expect(adapter(s).heartbeatTimeout).toBeGreaterThan(adapter(s).heartbeatInterval);
    const tuned = await startService({ share: s, adapter: { heartbeatIntervalMs: 120_000, heartbeatTimeoutMs: 400_000, cleanupIntervalMs: 900_000, channelPrefix: s.backing.channelPrefix } });
    try {
      expect(adapter(tuned)).toMatchObject({ heartbeatInterval: 120_000, heartbeatTimeout: 400_000, cleanupInterval: 900_000 });
    } finally { await tuned.stop(); }
  });

  it("run alone when the adapter is off", async () => {
    const alone = await startService({ adapter: false });
    try {
      const a = member(alone, account("a")), b = member(alone, account("b"));
      const id = (await a.open(b.id)).body.id;
      const l = await listen(alone, alone.token(b.id));
      await a.send(id, "no database needed to hear this");
      expect(await l.next("message")).toMatchObject({ body: "no database needed to hear this" });
      l.close();
    } finally { await alone.stop(); }
  });
});
