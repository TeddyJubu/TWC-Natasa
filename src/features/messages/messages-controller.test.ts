// @vitest-environment jsdom
import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeService, PEOPLE } from "@/test/fake-messages";
import { emitAuthEvent } from "@/app/auth-events";
import { Refusal } from "@/app/refusal";
import { CATCH_UP_RETRY_MS, controllerFor, keys, mergeMessages, MessagesController, POLL_MS, QUIET_MS, READ_RETRY_MS, SYNC_MS, type ThreadData } from "./messages-controller";
import type { Conversation, Message } from "./wire";

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] }); vi.setSystemTime(new Date("2026-12-20T15:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

const msg = (id: number, from = "ines", body = `m${id}`): Message => ({ id, conversationId: "c", from, body, createdAt: new Date(Date.UTC(2026, 11, 20, 14, id)).toISOString() });

async function setup(me = "me") {
  const service = new FakeService(PEOPLE);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const c = new MessagesController({ site: service.site(me), qc, fetch: service.fetch, loadIo: async () => ({ io: service.io }) });
  const flush = () => vi.advanceTimersByTimeAsync(0);
  const start = async () => { c.start(); await flush(); await flush(); };
  return { service, qc, c, flush, start };
}
const thread = (qc: QueryClient, id: string) => qc.getQueryData<ThreadData>(keys.thread(id))!;
const list = (qc: QueryClient) => qc.getQueryData<Conversation[]>(keys.list)!;

describe("mergeMessages", () => {
  it("keeps each message once, oldest first, and lets a newer copy replace an older", () => {
    const gone = { ...msg(2), body: "", deleted: true as const };
    expect(mergeMessages([msg(1), msg(3)], [msg(2), msg(3), gone]).map((m) => [m.id, m.deleted ?? false])).toEqual([[1, false], [2, true], [3, false]]);
  });
});

describe("what arrives", () => {
  it("puts a message from the socket in its conversation and the list once, however many times it comes", async () => {
    const { service, qc, c, start } = await setup();
    service.say("ines", "me", "Hello", -5);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    const m = service.say("ines", "me", "Are you there?");
    expect(thread(qc, id).messages.map((x) => x.body)).toEqual(["Hello", "Are you there?"]);
    c.receive(m); c.receive(m);
    expect(thread(qc, id).messages).toHaveLength(2);
    expect(list(qc)[0]).toMatchObject({ unread: 2, last: { body: "Are you there?" } });
  });

  it("keeps messages in order of their ids when they arrive out of order", async () => {
    const { qc, c } = await setup();
    qc.setQueryData(keys.thread("c"), { messages: [msg(1), msg(4)], earlier: false });
    c.receive(msg(3)); c.receive(msg(2)); c.receive(msg(5));
    expect(thread(qc, "c").messages.map((m) => m.id)).toEqual([1, 2, 3, 4, 5]);
  });

  it("shows a deleted message where it was, with nothing in it", async () => {
    const { qc, c } = await setup();
    qc.setQueryData(keys.thread("c"), { messages: [msg(1), msg(2)], earlier: false });
    c.receive({ ...msg(2), body: "", deleted: true });
    expect(thread(qc, "c").messages.map((m) => [m.id, m.body])).toEqual([[1, "m1"], [2, ""]]);
  });

  it("asks for the list again when a message comes in a conversation she hasn't got", async () => {
    const { service, qc, c, start, flush } = await setup();
    service.room("me", "cara", "me");
    await start(); await c.loadList();
    const before = service.calls.length;
    service.say("ines", "me", "A new face");
    await flush(); await flush();
    expect(service.calls.slice(before).some((x) => x.path === "/v1/conversations")).toBe(true);
    expect(list(qc).map((x) => x.with).sort()).toEqual(["cara", "ines"]);
  });
});

describe("sending", () => {
  async function open() {
    const t = await setup();
    t.service.say("ines", "me", "Hi", -10);
    await t.start();
    const id = [...t.service.rooms.keys()][0]!;
    await t.c.loadList(); await t.c.loadThread(id);
    return { ...t, id };
  }

  it("shows the words at once as sending, and the answer settles the same row", async () => {
    const { c, id, qc, flush } = await open();
    c.send(id, "On my way");
    expect(c.outbox.get().get(id)).toMatchObject([{ body: "On my way", state: "sending" }]);
    await flush();
    expect(c.outbox.get().get(id)).toBeUndefined();
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["Hi", "On my way"]);
  });

  it("settles on the socket's event when it comes before the answer, and shows the message once", async () => {
    const { c, id, qc, service } = await open();
    let release!: () => void;
    const hold = { promise: new Promise<void>((r) => { release = r; }), resolve: () => release() };
    const real = service.fetch;
    service.fetch = async (input, init) => { if (init?.method === "POST" && String(input).endsWith("/messages")) { const r = await real(input, init); await hold.promise; return r; } return real(input, init); };
    const c2 = new MessagesController({ site: service.site("me"), qc, fetch: service.fetch, loadIo: async () => ({ io: service.io }) });
    c2.start(); await vi.advanceTimersByTimeAsync(0);
    c2.send(id, "Two things");
    await vi.advanceTimersByTimeAsync(0);
    expect(c2.outbox.get().get(id)).toBeUndefined(); // the event (delivered while the answer was held) settled it
    expect(thread(qc, id).messages.filter((m) => m.body === "Two things")).toHaveLength(1);
    hold.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(thread(qc, id).messages.filter((m) => m.body === "Two things")).toHaveLength(1);
    c2.stop(); c.stop();
  });

  it("sends one after another, in the order they were written", async () => {
    const { c, id, service, flush } = await open();
    c.send(id, "one"); c.send(id, "two"); c.send(id, "three");
    await flush(); await flush(); await flush();
    expect(service.calls.filter((x) => x.method === "POST" && x.path.endsWith("/messages")).map((x) => (x.body as { body: string }).body)).toEqual(["one", "two", "three"]);
  });

  it("keeps her words when nobody answers, marks what waited behind it too, and sends all again, in order, with the same keys", async () => {
    const { c, id, service, qc, flush } = await open();
    service.offline = true;
    c.send(id, "first"); c.send(id, "second");
    await flush(); await flush();
    const rows = c.outbox.get().get(id)!;
    expect(rows.map((r) => [r.body, r.state, r.retry])).toEqual([["first", "failed", true], ["second", "failed", true]]);
    const keysBefore = rows.map((r) => r.clientId);
    service.offline = false; service.calls.length = 0;
    c.retry(id);
    await flush(); await flush(); await flush();
    const sent = service.calls.filter((x) => x.method === "POST");
    expect(sent.map((x) => (x.body as { clientId: string }).clientId)).toEqual(keysBefore);
    expect(c.outbox.get().get(id)).toBeUndefined();
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["Hi", "first", "second"]);
  });

  it("does not send twice a message the service did get when its answer was lost", async () => {
    const { c, id, service, qc, flush } = await open();
    const real = service.fetch;
    let lose = true;
    service.fetch = async (input, init) => { const r = await real(input, init); if (lose && init?.method === "POST" && String(input).endsWith("/messages")) { lose = false; throw new TypeError("lost"); } return r; };
    const c2 = new MessagesController({ site: service.site("me"), qc, fetch: service.fetch });
    c2.start(); await flush();
    c2.send(id, "Once");
    await flush(); await flush();
    // The event may or may not have settled it; either way retrying is the same message.
    c2.retry(id);
    await flush(); await flush();
    expect(thread(qc, id).messages.filter((m) => m.body === "Once")).toHaveLength(1);
    expect([...service.rooms.values()][0]!.messages.filter((m) => m.body === "Once")).toHaveLength(1);
    c2.stop(); c.stop();
  });

  it("says a refusal can't be helped by sending again, and shuts the box when she can't write to her", async () => {
    const { c, id, service, flush } = await open();
    service.failSends.push({ status: 409, code: "NOT_AVAILABLE", error: "She isn’t here." });
    c.send(id, "Hello?");
    await flush(); await flush();
    expect(c.outbox.get().get(id)).toMatchObject([{ state: "failed", retry: false, error: "She isn’t here." }]);
    expect(c.unavailable.get().has(id)).toBe(true);
    expect(c.discard(id, c.outbox.get().get(id)![0]!.clientId)).toBe("Hello?");
    expect(c.outbox.get().get(id)).toBeUndefined();
  });
});

describe("the connection", () => {
  it("shows nothing for a gap under ten seconds, then Reconnecting…, and nothing again once it is back", async () => {
    const { service, c, start } = await setup();
    service.say("ines", "me", "Hi");
    await start();
    expect(c.reconnecting.get()).toBe(false);
    service.socketOf("me")!.drop("transport close");
    await vi.advanceTimersByTimeAsync(QUIET_MS - 1000);
    expect(c.reconnecting.get()).toBe(false);
    await vi.advanceTimersByTimeAsync(1500);
    expect(c.reconnecting.get()).toBe(true);
    service.socketOf("me")!.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(c.reconnecting.get()).toBe(false);
  });

  it("reconnects by itself when the service closes the socket, with a fresh token", async () => {
    const { service, c, start } = await setup();
    await start();
    expect(service.connections).toBe(1);
    service.socketOf("me")!.drop("io server disconnect");
    await vi.advanceTimersByTimeAsync(2000);
    expect(service.connections).toBe(2);
    c.stop();
  });

  it("keeps trying, and backs off, when the service won't take it", async () => {
    const { service, c, start } = await setup();
    service.socketsDown = "reject";
    await start();
    await vi.advanceTimersByTimeAsync(60_000);
    const tried = service.refused;
    expect(tried).toBeGreaterThan(2);
    expect(tried).toBeLessThan(15);
    service.socketsDown = false;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(service.connections).toBeGreaterThan(0);
    c.stop();
  });

  it("fetches what was missed when the socket comes back: the list, and each open conversation", async () => {
    const { service, qc, c, start, flush } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    const socket = service.socketOf("me")!;
    socket.lose();
    service.say("ines", "me", "two", -3); service.say("ines", "me", "three", -2); // nobody is listening
    expect(thread(qc, id).messages).toHaveLength(1);
    service.calls.length = 0;
    socket.connect();
    await flush(); await flush(); await flush();
    expect(service.calls.filter((x) => x.path.endsWith("/messages"))).toHaveLength(1);
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two", "three"]);
    expect(list(qc)[0]).toMatchObject({ unread: 3, last: { body: "three" } });
    c.stop();
  });

  it("asks again soon when the read of what she missed gets no answer, and stops once it has", async () => {
    const { service, qc, c, start, flush } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    let broken = 0;
    const call = c.api.call;
    c.api.call = (async (...args: Parameters<typeof call>) => { if (args[1].endsWith("/messages") && broken > 0) { broken -= 1; throw new Refusal("No answer.", 0, "NETWORK"); } return call(...args); }) as typeof call;
    const socket = service.socketOf("me")!;
    socket.lose();
    service.say("ines", "me", "two", -3); // nobody is listening
    broken = 2; // the first read after the reconnect fails, and the next
    socket.connect();
    await flush(); await flush();
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one"]);
    await vi.advanceTimersByTimeAsync(CATCH_UP_RETRY_MS * 2 + 100);
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two"]);
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(CATCH_UP_RETRY_MS * 3);
    expect(service.calls).toHaveLength(0);
    // one still to be asked again when she leaves the page is not
    socket.lose(); broken = 1; socket.connect();
    await flush(); await flush();
    c.stop();
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(CATCH_UP_RETRY_MS * 3);
    expect(service.calls).toHaveLength(0);
  });

  it("asks every ten seconds while there is no socket, and no longer once there is", async () => {
    const { service, qc, c, start, flush } = await setup();
    service.socketsDown = "unreachable";
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    service.calls.length = 0;
    service.say("ines", "me", "two", -1);
    await vi.advanceTimersByTimeAsync(POLL_MS + 100);
    await flush();
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two"]);
    expect(service.calls.length).toBeGreaterThan(0);
    service.socketsDown = false;
    await vi.advanceTimersByTimeAsync(40_000); // it connects
    expect(service.connections).toBeGreaterThan(0);
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    // not every ten seconds any more: at most the one minute's asking falls in these thirty
    expect(service.calls.filter((x) => x.path === "/v1/conversations").length).toBeLessThanOrEqual(1);
    c.stop();
  });

  it("asks again every minute while connected and visible, so an event the socket never delivered still shows", async () => {
    const { service, qc, c, start } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    expect(service.socketOf("me")!.connected).toBe(true);
    service.dropEvents = true;
    service.say("ines", "me", "two", -1); // the socket is up, and never hears it
    service.dropEvents = false;
    await vi.advanceTimersByTimeAsync(SYNC_MS - 1_000);
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one"]);
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(1_100);
    expect(service.calls.some((x) => x.path.endsWith("/messages"))).toBe(true);
    expect(service.calls.some((x) => x.path === "/v1/conversations")).toBe(true);
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two"]);
    expect(list(qc)[0]).toMatchObject({ unread: 2, last: { body: "two" } });
    // asking again with nothing new changes nothing, and a message that did arrive by event is not doubled
    service.say("ines", "me", "three", 0);
    await vi.advanceTimersByTimeAsync(SYNC_MS + 100);
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two", "three"]);
    c.stop();
  });

  it("does not ask the minute-by-minute while the page is hidden, nor once the controller has stopped", async () => {
    const { service, c, start } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    await c.loadList(); await c.loadThread(id);
    let visible = false;
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (visible ? "visible" : "hidden") });
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(SYNC_MS * 2 + 100); // hidden under five minutes: the socket stays, nobody asks
    expect(service.calls).toHaveLength(0);
    visible = true;
    c.stop();
    service.calls.length = 0;
    await vi.advanceTimersByTimeAsync(SYNC_MS * 2);
    expect(service.calls).toHaveLength(0);
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("closes the socket after the tab has been hidden five minutes, and opens it again on return, fetching what it missed", async () => {
    const { service, c, start } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const socket = service.socketOf("me")!;
    const set = (v: "hidden" | "visible") => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v }); document.dispatchEvent(new Event("visibilitychange")); };
    set("hidden");
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(socket.closed).toBe(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(socket.closed).toBe(true);
    set("visible");
    await vi.advanceTimersByTimeAsync(10);
    expect(service.sockets.length).toBe(2);
    expect(service.socketOf("me")!.connected).toBe(true);
    c.stop();
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("says she is writing for five seconds, and no longer once her message is in", async () => {
    const { service, c, start } = await setup();
    service.say("ines", "me", "Hi");
    await start();
    const id = [...service.rooms.keys()][0]!;
    service.emit(["me"], "typing", { conversationId: id, from: "ines" });
    expect(c.typing.get().get(id)).toBe("ines");
    await vi.advanceTimersByTimeAsync(5100);
    expect(c.typing.get().has(id)).toBe(false);
    service.emit(["me"], "typing", { conversationId: id, from: "ines" });
    service.say("ines", "me", "Done writing");
    expect(c.typing.get().has(id)).toBe(false);
    c.stop();
  });

  it("sends that she is typing at most every two and a half seconds", async () => {
    const { service, c, start } = await setup();
    service.say("ines", "me", "Hi");
    await start();
    const id = [...service.rooms.keys()][0]!;
    c.noteTyping(id); c.noteTyping(id);
    await vi.advanceTimersByTimeAsync(2600);
    c.noteTyping(id);
    expect(service.typed).toHaveLength(2);
    c.stop();
  });
});

describe("reading", () => {
  it("marks read once, only forward, and the list shows nothing unread", async () => {
    const { service, qc, c, start } = await setup();
    service.say("ines", "me", "a", -9); const last = service.say("ines", "me", "b", -8);
    await start(); await c.loadList();
    const id = list(qc)[0]!.id;
    expect(list(qc)[0]!.unread).toBe(2);
    await Promise.all([c.markRead(id, last.id), c.markRead(id, last.id)]);
    expect(service.calls.filter((x) => x.path.endsWith("/read"))).toHaveLength(1);
    expect(list(qc)[0]).toMatchObject({ unread: 0, myRead: last.id });
    await c.markRead(id, last.id - 1);
    expect(service.calls.filter((x) => x.path.endsWith("/read"))).toHaveLength(1);
    c.stop();
  });

  it("shows that she has read mine when the service says so", async () => {
    const { service, qc, c, start } = await setup();
    const mine = service.say("me", "ines", "Hello", -9);
    await start(); await c.loadList();
    expect(list(qc)[0]!.theirRead).toBe(0);
    service.emit(["me"], "read", { conversationId: list(qc)[0]!.id, by: "ines", messageId: mine.id });
    expect(list(qc)[0]!.theirRead).toBe(mine.id);
    c.stop();
  });
});

describe("conversations", () => {
  it("opens one with a grant, adds it to the list and names its member", async () => {
    const { service, qc, c, start } = await setup();
    await start(); await c.loadList();
    const id = await c.open(102); // PEOPLE[2], Cara
    expect(list(qc).map((x) => x.id)).toEqual([id]);
    expect(c.people.get().cara?.name).toBe("Cara Lindqvist");
    expect(service.calls.some((x) => x.method === "POST" && x.path === "/v1/conversations")).toBe(true);
    expect(await c.open(102)).toBe(id);
    expect(list(qc)).toHaveLength(1);
    c.stop();
  });

  it("blocks and unblocks, and the list follows", async () => {
    const { service, qc, c, start } = await setup();
    service.say("ines", "me", "Hi");
    await start(); await c.loadList();
    const id = list(qc)[0]!.id;
    await c.setBlocked(id, true);
    expect(list(qc)[0]!.blocked).toBe(true);
    await c.setBlocked(id, false);
    expect(list(qc)[0]!.blocked).toBe(false);
    c.stop();
  });

  it("names a person the site can't as gone", async () => {
    const { service, c } = await setup();
    service.say("zoe", "me", "Hi");
    await c.ensurePeople(["zoe"]);
    expect(c.people.get().zoe).toMatchObject({ gone: true });
  });

  it("keeps a draft per conversation", async () => {
    const { c } = await setup();
    c.setDraft("a", "half a thought"); c.setDraft("b", "another");
    expect([c.draft("a"), c.draft("b"), c.draft("z")]).toEqual(["half a thought", "another", ""]);
  });
});

describe("nothing lost", () => {
  async function open(before = 1) {
    const t = await setup();
    for (let i = 0; i < before; i++) t.service.say("ines", "me", `old ${i + 1}`, -200 + i);
    await t.start();
    const id = [...t.service.rooms.keys()][0]!;
    await t.c.loadList(); await t.c.loadThread(id);
    const settle = async () => { for (let i = 0; i < 6; i++) await t.flush(); };
    const words = () => thread(t.qc, id).messages.map((m) => (m.deleted ? "gone" : m.body));
    return { ...t, id, settle, words };
  }

  it("still brings a message she missed when a later one reached her first", async () => {
    const { service, c, id, settle, words } = await open();
    const socket = service.socketOf("me")!;
    socket.lose();
    service.say("ines", "me", "missed", -3);
    c.send(id, "mine"); // its answer comes before she has asked what she missed
    await settle();
    expect(words()).toEqual(["old 1", "mine"]);
    socket.connect();
    await settle();
    expect(words()).toEqual(["old 1", "missed", "mine"]);
    c.stop();
  });

  it("brings the first message of an empty conversation too", async () => {
    const { service, c, qc, settle } = await open();
    const room = service.room("me", "cara", "me");
    await c.loadList(); await c.loadThread(room.id);
    service.dropEvents = true; service.say("cara", "me", "first", -3); service.dropEvents = false;
    service.say("cara", "me", "second", -2);
    await c.catchUp(); await settle();
    expect(thread(qc, room.id).messages.map((m) => m.body)).toEqual(["first", "second"]);
    c.stop();
  });

  it("closes a gap longer than a page, with nothing missing", async () => {
    const { service, c, settle, words } = await open(3);
    const socket = service.socketOf("me")!;
    socket.lose();
    for (let i = 0; i < 95; i++) service.say("ines", "me", `new ${i + 1}`, -100 + i);
    socket.connect(); await settle();
    expect(words()).toEqual([...["old 1", "old 2", "old 3"], ...Array.from({ length: 95 }, (_, i) => `new ${i + 1}`)]);
    c.stop();
  });

  it("keeps one unbroken run when far too much came, the rest under Earlier messages", async () => {
    const { service, qc, c, id, settle, words } = await open(3);
    const socket = service.socketOf("me")!;
    socket.lose();
    for (let i = 0; i < 500; i++) service.say("ines", "me", `new ${i + 1}`, -100);
    socket.connect(); await settle(); await settle();
    expect(words()).toEqual(Array.from({ length: 400 }, (_, i) => `new ${i + 101}`));
    expect(thread(qc, id).earlier).toBe(true);
    c.stop();
  });

  it("learns of a message deleted while it wasn't listening, in the older ones she has read back to as well", async () => {
    const { service, c, qc, id, settle } = await open(60);
    await c.loadEarlier(id);
    expect(thread(qc, id).messages).toHaveLength(60);
    const socket = service.socketOf("me")!, room = service.rooms.get(id)!;
    socket.lose();
    for (const at of [4, 58]) room.messages[at] = { ...room.messages[at]!, body: "", deleted: true };
    socket.connect(); await settle();
    expect(thread(qc, id).messages.flatMap((m, i) => (m.deleted ? [i] : []))).toEqual([4, 58]);
    c.stop();
  });

  it("puts no hole in what she has when an older message, not read back to yet, is deleted", async () => {
    const { service, c, qc, id } = await open(60);
    const room = service.rooms.get(id)!;
    service.emit(["me"], "deleted", { ...room.messages[2]!, body: "", deleted: true });
    expect(thread(qc, id).messages).toHaveLength(40);
    await c.loadEarlier(id);
    expect(thread(qc, id).messages).toHaveLength(60);
    c.stop();
  });

  it("keeps a message that comes while the conversation, or the list, is still loading", async () => {
    const { service, qc, c, start, flush } = await setup();
    service.say("ines", "me", "one", -9);
    await start();
    const id = [...service.rooms.keys()][0]!;
    let release!: () => void;
    const held = new Promise<void>((ok) => { release = ok; });
    const real = service.fetch;
    let hold = true;
    service.fetch = async (input, init) => { const answer = await real(input, init); if (hold) await held; return answer; };
    const c2 = new MessagesController({ site: service.site("me"), qc, fetch: (...a) => service.fetch(...a), loadIo: async () => ({ io: service.io }) });
    c.stop(); c2.start(); await flush();
    const both = Promise.all([c2.loadList(), c2.loadThread(id)]);
    await flush();
    service.say("ines", "me", "two", -1);
    hold = false; release();
    await both; await flush(); await flush();
    expect(thread(qc, id).messages.map((m) => m.body)).toEqual(["one", "two"]);
    expect(list(qc)[0]).toMatchObject({ unread: 2, last: { body: "two" } });
    c2.stop();
  });

  it("sends one that failed before what she writes next, never after it", async () => {
    const { service, c, id, settle, words } = await open();
    service.offline = true;
    c.send(id, "first"); await settle();
    expect(c.outbox.get().get(id)).toMatchObject([{ state: "failed" }]);
    service.offline = false;
    c.send(id, "second"); await settle();
    expect(words()).toEqual(["old 1", "first", "second"]);
    c.stop();
  });

  it("sends a read mark that failed again after a while, not over and over", async () => {
    const { service, c, id, settle } = await open();
    const last = service.say("ines", "me", "new", -1);
    const reads = () => service.calls.filter((x) => x.path.endsWith("/read")).length;
    service.offline = true;
    await c.markRead(id, last.id);
    service.offline = false;
    await c.markRead(id, last.id); await c.refreshList(); await c.markRead(id, last.id); await settle();
    expect(reads()).toBe(0);
    await vi.advanceTimersByTimeAsync(READ_RETRY_MS + 10);
    expect(reads()).toBe(1);
    expect(service.rooms.get(id)!.read.me).toBe(last.id);
    c.stop();
  });
});

describe("the session's one controller", () => {
  const made = () => {
    const service = new FakeService(PEOPLE);
    service.say("ines", "me", "Hi", -9);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = { site: service.site("me"), fetch: ((...a: Parameters<typeof fetch>) => service.fetch(...a)) as typeof fetch, loadIo: async () => ({ io: service.io }) };
    return { service, qc, id: [...service.rooms.keys()][0]!, get: () => controllerFor(qc, options) };
  };
  const settle = async () => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0); };

  it("keeps words that weren't sent when she leaves the page and comes back", async () => {
    const { service, id, get } = made();
    const c = get();
    c.start(); await settle(); await c.loadList();
    service.offline = true;
    c.send(id, "Don’t lose me"); await settle();
    c.stop(); // another page
    const back = get();
    back.start();
    expect(back.outbox.get().get(id)).toMatchObject([{ body: "Don’t lose me", state: "failed", retry: true }]);
    service.offline = false;
    back.retry(id); await settle();
    expect(service.rooms.get(id)!.messages.map((m) => m.body)).toEqual(["Hi", "Don’t lose me"]);
    back.stop();
  });

  it("still sends what was on its way when she left", async () => {
    const { service, id, get } = made();
    const c = get();
    c.start(); await settle();
    c.send(id, "one"); c.send(id, "two"); c.stop();
    await settle();
    expect(service.rooms.get(id)!.messages.map((m) => m.body)).toEqual(["Hi", "one", "two"]);
  });

  it("ends when she signs out: an answer still on its way is not kept, and the next member gets her own", async () => {
    const { service, qc, id, get } = made();
    const c = get();
    c.start(); await settle();
    const late = Promise.allSettled([c.loadList(), c.loadThread(id)]);
    emitAuthEvent("SIGNED_OUT");
    qc.clear();
    expect((await late).map((x) => x.status)).toEqual(["rejected", "rejected"]);
    expect(qc.getQueryData(keys.list)).toBeUndefined();
    expect(qc.getQueryData(keys.thread(id))).toBeUndefined();
    expect(service.sockets.every((s) => s.closed)).toBe(true);
    expect(get()).not.toBe(c);
  });
});
