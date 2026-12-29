// A block is never disclosed: not by a refusal's words, not by a view, not by an event. While one stands, no typing and no
// read receipt passes between the two, in either direction.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { account, listen, member, quiet, site } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

let s: Started;
beforeAll(async () => { s = await startService(); });
afterAll(async () => { await s.stop(); });

async function pair() {
  const a = member(s, account("a")), b = member(s, account("b"));
  const id = (await a.open(b.id)).body.id;
  return { a, b, id };
}

describe("a refused send", () => {
  it("says the same thing whether she blocked me or has left, and BLOCKED_BY_ME only to the one who blocked", async () => {
    const { a, b, id } = await pair();
    await a.send(id, "hello");
    await a.block(id);
    const byHer = await b.send(id, "are you there?");

    const c = member(s, account("c")), d = member(s, account("d"));
    const idCD = (await c.open(d.id)).body.id;
    await c.send(idCD, "hi");
    await site(s).inactive([d.id]);
    const left = await c.send(idCD, "hello?");
    await site(s).inactive([]);

    expect([byHer.status, byHer.body.code]).toEqual([409, "NOT_AVAILABLE"]);
    expect({ status: left.status, body: left.body }).toEqual({ status: byHer.status, body: byHer.body });
    expect(JSON.stringify(byHer.body)).not.toMatch(/block/i);
    const mine = await a.send(id, "I blocked you");
    expect([mine.status, mine.body.code]).toEqual([409, "BLOCKED_BY_ME"]);
    // Nothing was stored for any of them.
    expect((await a.messages(id)).body.messages.map((m) => m.body)).toEqual(["hello"]);
  });

  it("is the same for a member who has left on her own side, and opening a conversation with one who has is refused alike", async () => {
    const a = member(s, account("a")), gone = member(s, account("gone"));
    await site(s).inactive([gone.id]);
    try {
      const open = await a.open(gone.id);
      expect([open.status, open.body.code]).toEqual([409, "NOT_AVAILABLE"]);
      // She herself, left, may not begin one either.
      expect((await gone.open(a.id)).body.code).toBe("NOT_AVAILABLE");
    } finally { await site(s).inactive([]); }
  });
});

describe("what the blocked member sees", () => {
  it("does not change at all: not the list, not the messages, not the unread count, not the blocked flag", async () => {
    const { a, b, id } = await pair();
    await a.send(id, "one");
    await b.send(id, "two");
    const before = { list: (await b.list()).body, page: (await b.messages(id)).body, unread: (await b.unread()).body };
    await a.block(id);
    expect({ list: (await b.list()).body, page: (await b.messages(id)).body, unread: (await b.unread()).body }).toEqual(before);
    expect((await b.view(id))!.blocked).toBe(false);
    // And she may still read and mark what is there, which tells her nothing.
    const last = before.page.messages.at(-1)!.id;
    expect((await b.read(id, last)).status).toBe(200);
  });

  it("hears nothing when she is blocked, while the blocker's other tabs do", async () => {
    const { a, b, id } = await pair();
    const blocked = await listen(s, s.token(b.id));
    const tab = await listen(s, s.token(a.id));
    await a.block(id);
    await tab.next("changed");
    await a.unblock(id);
    await tab.next("changed");
    await quiet();
    expect(blocked.heard).toEqual([]);
    blocked.close();
    tab.close();
  });
});

describe("while one has blocked the other", () => {
  it("no typing passes, either way, and it passes again after the block is lifted", async () => {
    const { a, b, id } = await pair();
    const la = await listen(s, s.token(a.id)), lb = await listen(s, s.token(b.id));
    // Control: typing passes before the block.
    lb.socket.emit("typing", { conversationId: id });
    expect(await la.next("typing")).toEqual({ conversationId: id, from: b.id });
    await a.block(id);
    await quiet(2600); // the throttle: one a TYPING_EVERY_MS
    lb.socket.emit("typing", { conversationId: id });
    la.socket.emit("typing", { conversationId: id });
    await quiet();
    expect(la.all("typing")).toHaveLength(1);
    expect(lb.all("typing")).toHaveLength(0);
    await a.unblock(id);
    await quiet(2600);
    la.socket.emit("typing", { conversationId: id });
    expect(await lb.next("typing")).toEqual({ conversationId: id, from: a.id });
    la.close();
    lb.close();
  }, 15_000);

  it("no read receipt passes, either way; the blocked member's position freezes where it was shown", async () => {
    const { a, b, id } = await pair();
    const m1 = (await a.send(id, "1")).body.id, m2 = (await a.send(id, "2")).body.id;
    const m3 = (await b.send(id, "3")).body.id;
    const la = await listen(s, s.token(a.id)), lb = await listen(s, s.token(b.id));
    await a.block(id);

    // The blocked one reads: the blocker is never told, in an event or in her view.
    await b.read(id, m2);
    expect((await b.view(id))!.myRead).toBe(m2);
    expect((await a.view(id))!.theirRead).toBe(0);
    // The blocker reads: the blocked one is not told either.
    await a.read(id, m3);
    expect((await a.view(id))!.myRead).toBe(m3);
    expect((await b.view(id))!.theirRead).toBe(0);
    await quiet();
    expect(la.all("read").map((r) => r.by)).toEqual([a.id]); // her own tab, about herself
    expect(lb.all("read").map((r) => r.by)).toEqual([b.id]);

    // Lifted: nothing is told until the next read, which then shows where each has got to.
    await a.unblock(id);
    expect((await a.view(id))!.theirRead).toBe(0);
    const m4 = (await a.send(id, "4")).body.id;
    await b.read(id, m4);
    expect(await la.next("read", (r) => r.by === b.id)).toEqual({ conversationId: id, by: b.id, messageId: m4 });
    expect((await a.view(id))!.theirRead).toBe(m4);
    expect(m1).toBeLessThan(m4);
    la.close();
    lb.close();
  });

  it("re-reading after the block is lifted tells the other even if nothing newer arrived", async () => {
    const { a, b, id } = await pair();
    const m1 = (await a.send(id, "1")).body.id;
    await a.block(id);
    await b.read(id, m1);
    await a.unblock(id);
    expect((await a.view(id))!.theirRead).toBe(0);
    const la = await listen(s, s.token(a.id));
    expect((await b.read(id, m1)).body.myRead).toBe(m1);
    expect(await la.next("read", (r) => r.by === b.id)).toMatchObject({ messageId: m1 });
    expect((await a.view(id))!.theirRead).toBe(m1);
    la.close();
  });
});

describe("a member who has left", () => {
  it("is told no typing and no read receipts, and can't be written to; the list keeps her words", async () => {
    const { a, b, id } = await pair();
    const m = (await a.send(id, "before")).body.id;
    const la = await listen(s, s.token(a.id)), lb = await listen(s, s.token(b.id));
    await site(s).inactive([b.id]);
    try {
      lb.socket.emit("typing", { conversationId: id });
      await b.read(id, m);
      await quiet();
      expect(la.all("typing")).toEqual([]);
      expect(la.all("read")).toEqual([]);
      expect((await a.send(id, "after")).body.code).toBe("NOT_AVAILABLE");
      expect((await b.send(id, "from the grave")).body.code).toBe("NOT_AVAILABLE");
      expect((await a.messages(id)).body.messages.map((x) => x.body)).toEqual(["before"]);
      expect((await a.view(id))!.last!.body).toBe("before");
    } finally { await site(s).inactive([]); }
    expect((await a.send(id, "back")).status).toBe(201);
    la.close();
    lb.close();
  });
});
