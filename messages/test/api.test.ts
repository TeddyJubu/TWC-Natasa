// Every address a member calls, its answers and its refusals (docs/agents/messages.md).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_BODY, PAGE_SIZE } from "../../src/features/messages/wire.ts";
import { account, call, member } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

let s: Started;
let clock = Date.now();
beforeAll(async () => { s = await startService({ now: () => clock }); });
afterAll(async () => { await s.stop(); });

const pair = async () => {
  const a = member(s, account("a")), b = member(s, account("b"));
  const c = (await a.open(b.id)).body;
  return { a, b, id: c.id };
};

describe("GET /healthz", () => {
  it("answers { ok: true } after reading the database, with no token", async () => {
    const r = await call(s, "GET", "/healthz");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("POST /v1/conversations", () => {
  it("opens a conversation, the same one every time for the same two, whoever asks", async () => {
    const a = member(s, account()), b = member(s, account());
    const first = await a.open(b.id);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ with: b.id, last: null, unread: 0, myRead: 0, theirRead: 0, blocked: false });
    expect((await a.open(b.id)).body.id).toBe(first.body.id);
    const fromB = await b.open(a.id);
    expect(fromB.body.id).toBe(first.body.id);
    expect(fromB.body.with).toBe(a.id);
  });

  it("refuses a grant that isn't hers, isn't ours, is for herself or is missing", async () => {
    const a = account(), b = account(), c = account();
    // A grant made for someone else.
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(c), body: { grant: s.grant(a, b) } })).body.code).toBe("FORBIDDEN");
    // Forged with another secret, expired, and of the wrong scope.
    const other = await startService();
    try {
      expect((await call(s, "POST", "/v1/conversations", { token: s.token(a), body: { grant: other.grant(a, b) } })).status).toBe(403);
    } finally { await other.stop(); }
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(a), body: { grant: s.grant(a, b, clock - 120_000) } })).status).toBe(403);
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(a), body: { grant: s.token(a) } })).status).toBe(403);
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(a), body: { grant: 12 } })).body.code).toBe("INVALID");
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(a), body: {} })).body.code).toBe("INVALID");
    // Nothing was made by any of these.
    expect((await member(s, a).list()).body.conversations).toEqual([]);
  });

  it("is in both lists, still empty, once the other one has opened it too", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    expect((await b.list()).body.conversations).toEqual([]);
    expect((await b.open(a.id)).body.id).toBe(id);
    expect((await b.list()).body.conversations.map((c) => c.id)).toEqual([id]);
    expect((await a.list()).body.conversations.map((c) => c.id)).toEqual([id]);
  });

  it("is shown in the list only to who opened it until a message is sent", async () => {
    const { a, b, id } = await pair();
    expect((await a.list()).body.conversations.map((c) => c.id)).toEqual([id]);
    expect((await b.list()).body.conversations).toEqual([]);
    await a.send(id, "hello");
    expect((await b.list()).body.conversations.map((c) => c.id)).toEqual([id]);
  });
});

describe("GET /v1/conversations", () => {
  it("lists newest first, with the last message, the unread count and both read positions", async () => {
    const me = member(s, account("me")), x = member(s, account("x")), y = member(s, account("y"));
    const cx = (await me.open(x.id)).body, cy = (await me.open(y.id)).body;
    await x.send(cx.id, "from x");
    clock += 5000;
    const sent = (await y.send(cy.id, "from y")).body;
    clock += 5000;
    const list = (await me.list()).body.conversations;
    expect(list.map((c) => c.id)).toEqual([cy.id, cx.id]);
    expect(list[0]).toMatchObject({ with: y.id, unread: 1, myRead: 0, theirRead: 0, blocked: false, last: { id: sent.id, from: y.id, body: "from y", conversationId: cy.id } });
    expect(new Date(list[0]!.updatedAt).getTime()).toBe(new Date(sent.createdAt).getTime());
    await me.send(cx.id, "answer");
    expect((await me.list()).body.conversations.map((c) => c.id)).toEqual([cx.id, cy.id]);
  });
});

describe("messages", () => {
  it("sends, once per clientId, and lists oldest first", async () => {
    const { a, b, id } = await pair();
    const clientId = randomUUID();
    const one = await a.send(id, "  first\r\nline  ", clientId);
    expect(one.status).toBe(201);
    expect(one.body).toMatchObject({ conversationId: id, from: a.id, body: "first\nline", clientId });
    const again = await a.send(id, "a different body", clientId);
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(one.body.id);
    expect(again.body.body).toBe("first\nline");
    clock += 1000;
    await b.send(id, "second");
    const page = (await b.messages(id)).body;
    expect(page.earlier).toBe(false);
    expect(page.messages.map((m) => m.body)).toEqual(["first\nline", "second"]);
    expect(page.messages[0]!.id).toBeLessThan(page.messages[1]!.id);
    // Her own key goes back to her alone.
    expect(page.messages[0]!.clientId).toBeUndefined();
    expect(page.messages[1]!.clientId).toBeTypeOf("string");
    expect((await a.messages(id)).body.messages[0]!.clientId).toBe(clientId);
  });

  it("returns ids as numbers", async () => {
    const { a, id } = await pair();
    const m = (await a.send(id, "n")).body;
    expect(typeof m.id).toBe("number");
    expect(typeof (await a.messages(id)).body.messages[0]!.id).toBe("number");
  });

  it("refuses a body that can't be one, and takes exactly MAX_BODY characters", async () => {
    const { a, id } = await pair();
    for (const body of ["", "   \n\t ", "x".repeat(MAX_BODY + 1), 5, null, undefined]) {
      const r = await a.call("POST", `/v1/conversations/${id}/messages`, { clientId: randomUUID(), body });
      expect([r.status, r.body.code]).toEqual([400, "INVALID"]);
    }
    for (const clientId of ["", "not-a-uuid", 7, null, undefined]) {
      expect((await a.call("POST", `/v1/conversations/${id}/messages`, { clientId, body: "hi" })).body.code).toBe("INVALID");
    }
    expect((await a.send(id, "x".repeat(MAX_BODY))).status).toBe(201);
    expect((await a.send(id, "a\u0000b\u0007c")).body.body).toBe("abc");
    expect((await a.messages(id)).body.messages).toHaveLength(2);
  });

  it("pages: the newest PAGE_SIZE, then earlier ones, then what came after", async () => {
    const { a, id } = await pair();
    const sent: number[] = [];
    for (let i = 0; i < PAGE_SIZE + 5; i++) {
      if (i % 25 === 0) clock += 61_000; // SENDS_PER_MINUTE
      sent.push((await a.send(id, `m${i}`)).body.id);
    }
    const newest = (await a.messages(id)).body;
    expect(newest.messages).toHaveLength(PAGE_SIZE);
    expect(newest.earlier).toBe(true);
    expect(newest.messages.map((m) => m.id)).toEqual(sent.slice(5));
    const older = (await a.messages(id, `?before=${newest.messages[0]!.id}`)).body;
    expect(older.messages.map((m) => m.id)).toEqual(sent.slice(0, 5));
    expect(older.earlier).toBe(false);
    const later = (await a.messages(id, `?after=${sent[sent.length - 3]}`)).body;
    expect(later.messages.map((m) => m.id)).toEqual(sent.slice(-2));
    expect((await a.messages(id, `?after=${sent.at(-1)}`)).body.messages).toEqual([]);
    for (const query of ["?before=1&after=2", "?before=x", "?after=-1", "?before=1.5", "?after="]) {
      expect((await a.messages(id, query)).body.code, query).toBe("INVALID");
    }
  });

  it("deletes her own message for both, emptied, keeping its place", async () => {
    const { a, b, id } = await pair();
    const keep = (await a.send(id, "keep")).body;
    const gone = (await b.send(id, "to delete")).body;
    expect((await a.remove(gone.id)).status).toBe(403);
    const done = await b.remove(gone.id);
    expect(done.status).toBe(200);
    expect(done.body).toMatchObject({ id: gone.id, body: "", deleted: true });
    expect((await b.remove(gone.id)).body.deleted).toBe(true);
    for (const who of [a, b]) {
      const page = (await who.messages(id)).body.messages;
      expect(page.map((m) => m.id)).toEqual([keep.id, gone.id]);
      expect(page[1]).toMatchObject({ body: "", deleted: true });
    }
    expect((await a.view(id))!.last).toMatchObject({ id: gone.id, body: "", deleted: true });
    // A deleted message is not unread.
    expect((await a.view(id))!.unread).toBe(0);
    expect((await a.remove(99_999_999)).status).toBe(404);
  });
});

describe("read positions and the unread count", () => {
  it("only ever moves forward and never past the newest message", async () => {
    const { a, b, id } = await pair();
    const ids = [(await a.send(id, "1")).body.id, (await a.send(id, "2")).body.id, (await a.send(id, "3")).body.id];
    expect((await b.view(id))!.unread).toBe(3);
    expect((await b.unread()).body).toEqual({ count: 1 });
    expect((await b.read(id, ids[1]!)).body).toEqual({ myRead: ids[1] });
    expect((await b.view(id))).toMatchObject({ unread: 1, myRead: ids[1] });
    // Backwards: nothing moves.
    expect((await b.read(id, ids[0]!)).body).toEqual({ myRead: ids[1] });
    // Far beyond: the newest.
    expect((await b.read(id, 999_999_999)).body).toEqual({ myRead: ids[2] });
    expect((await b.unread()).body).toEqual({ count: 0 });
    expect((await a.view(id))!.theirRead).toBe(ids[2]);
    for (const messageId of [0, -1, 1.5, "x", null, undefined]) {
      expect((await b.call("POST", `/v1/conversations/${id}/read`, { messageId })).body.code, String(messageId)).toBe("INVALID");
    }
  });

  it("keeps a conversation with no message at 0, and counts conversations, not messages", async () => {
    const me = member(s, account()), x = member(s, account()), y = member(s, account());
    const cx = (await x.open(me.id)).body, cy = (await y.open(me.id)).body;
    expect((await me.read(cx.id, 5)).body).toEqual({ myRead: 0 });
    await x.send(cx.id, "1");
    await x.send(cx.id, "2");
    await y.send(cy.id, "1");
    expect((await me.unread()).body).toEqual({ count: 2 });
  });
});

describe("blocking, from the one who blocks", () => {
  it("blocks and unblocks, and says so only to her", async () => {
    const { a, b, id } = await pair();
    await b.send(id, "hi");
    const blocked = await a.block(id);
    expect(blocked.body.blocked).toBe(true);
    expect((await a.block(id)).body.blocked).toBe(true);
    expect((await b.view(id))!.blocked).toBe(false);
    expect((await a.send(id, "no")).body.code).toBe("BLOCKED_BY_ME");
    expect((await a.unblock(id)).body.blocked).toBe(false);
    expect((await a.send(id, "yes")).status).toBe(201);
  });
});

describe("the router", () => {
  it("answers an unknown address 404 and a known one with the wrong method 405, always JSON and no-store", async () => {
    const t = s.token(account());
    for (const [method, path] of [["GET", "/"], ["GET", "/v1"], ["GET", "/v1/nothing"], ["GET", "/internal"], ["GET", "/demo/people"], ["POST", "/socket.io-not"]] as const) {
      const r = await call(s, method, path, { token: t });
      expect([r.status, r.body.code, r.headers.get("cache-control")], `${method} ${path}`).toEqual([404, "NOT_FOUND", "no-store"]);
    }
    // A target with a host in it, or two slashes, is none of ours either.
    for (const path of ["//v1/unread", "//evil.example/v1/unread", "/v1//unread", "/v1/unread/", "/V1/unread"]) {
      expect((await call(s, "GET", path, { token: t })).status, path).toBe(404);
    }
    const wrong = await call(s, "PATCH", "/v1/unread", { token: t });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toBe("GET");
    expect(wrong.headers.get("content-type")).toContain("application/json");
    expect(wrong.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("reads only a JSON object of at most 16 KB, as a stream", async () => {
    const a = member(s, account());
    for (const raw of ["{", "[1]", "null", '"x"', "12"]) {
      expect((await call(s, "POST", "/v1/conversations", { token: s.token(a.id), body: raw })).body.code, raw).toBe("INVALID");
    }
    const big = await call(s, "POST", "/v1/conversations", { token: s.token(a.id), body: JSON.stringify({ grant: "x".repeat(17 * 1024) }) });
    expect([big.status, big.body.code]).toEqual([413, "INVALID"]);
    expect((await call(s, "GET", "/healthz")).status).toBe(200);
  });
});
