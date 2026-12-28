// The site's own addresses: notices, the list of accounts, who has left, erasure and a reported message.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NOTICE_AFTER_SECONDS } from "../../src/features/messages/wire.ts";
import { account, listen, member, quiet, site, until } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

let s: Started;
let clock = Date.now();
const advance = (seconds: number) => { clock += seconds * 1000; };
beforeAll(async () => { s = await startService({ now: () => clock }); });
afterAll(async () => { await s.stop(); });

const mine = (conversationId: string, to: string) => async () => (await site(s).notices()).body.notices.filter((n) => n.conversationId === conversationId && n.to === to);

describe("GET /internal/notices and its ack", () => {
  it("tells once per unread spell, only after NOTICE_AFTER_SECONDS, never what was written", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const due = mine(id, b.id);
    await a.send(id, "my secret words");
    advance(NOTICE_AFTER_SECONDS - 1);
    expect(await due()).toEqual([]);
    advance(2);
    const [notice] = await due();
    expect(notice).toMatchObject({ to: b.id, from: a.id, conversationId: id });
    expect(Object.keys(notice!).sort()).toEqual(["conversationId", "from", "id", "to"]);
    expect(JSON.stringify(await site(s).notices())).not.toContain("secret");
    // Until it is acked it stays due; once acked it is told no more, however many more arrive.
    expect(await due()).toHaveLength(1);
    expect((await site(s).ack([notice!.id])).body).toEqual({ acked: 1 });
    expect((await site(s).ack([notice!.id])).body).toEqual({ acked: 1 });
    expect(await due()).toEqual([]);
    await a.send(id, "and another");
    advance(NOTICE_AFTER_SECONDS + 5);
    expect(await due()).toEqual([]);
    // She reads; the next unread spell is told again.
    await b.read(id, (await b.messages(id)).body.messages.at(-1)!.id);
    advance(10);
    await a.send(id, "a new spell");
    expect(await due()).toEqual([]);
    advance(NOTICE_AFTER_SECONDS + 1);
    expect(await due()).toHaveLength(1);
  });

  it("tells each of the two separately, and never tells the writer about her own message", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "from a");
    advance(1);
    await b.send(id, "from b");
    advance(NOTICE_AFTER_SECONDS + 5);
    const both = (await site(s).notices()).body.notices.filter((n) => n.conversationId === id);
    expect(both.map((n) => [n.to, n.from]).sort()).toEqual([[a.id, b.id], [b.id, a.id]].sort());
  });

  it("leaves out a message that was deleted, one she has read, and a conversation with nothing sent", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const due = mine(id, b.id);
    advance(NOTICE_AFTER_SECONDS + 5);
    expect(await due()).toEqual([]);
    const m = (await a.send(id, "oops")).body;
    advance(NOTICE_AFTER_SECONDS + 5);
    expect(await due()).toHaveLength(1);
    await a.remove(m.id);
    expect(await due()).toEqual([]);
    const m2 = (await a.send(id, "read soon")).body;
    advance(NOTICE_AFTER_SECONDS + 5);
    expect(await due()).toHaveLength(1);
    await b.read(id, m2.id);
    expect(await due()).toEqual([]);
  });

  it("takes an ack for as many notices as it gives out at once (500)", async () => {
    const ids = Array.from({ length: 500 }, (_, i) => Buffer.from(JSON.stringify([crypto.randomUUID(), `${"x".repeat(32)}${i}`, 1_700_000_000_000 + i])).toString("base64url"));
    expect(JSON.stringify({ ids }).length).toBeGreaterThan(16 * 1024);
    expect((await site(s).ack(ids)).status).toBe(200);
  });

  it("does not suppress the next spell when she read before the ack came", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const due = mine(id, b.id);
    const m = (await a.send(id, "1")).body;
    advance(NOTICE_AFTER_SECONDS + 5);
    const [notice] = await due();
    await b.read(id, m.id);
    advance(5);
    expect((await site(s).ack([notice!.id])).body.acked).toBe(1);
    await a.send(id, "2");
    advance(NOTICE_AFTER_SECONDS + 5);
    expect(await due()).toHaveLength(1);
  });

  it("passes none while either has blocked the other, or either has left, and tells again when that ends", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "to b");
    await b.send(id, "to a");
    advance(NOTICE_AFTER_SECONDS + 5);
    const both = async () => (await site(s).notices()).body.notices.filter((n) => n.conversationId === id).length;
    expect(await both()).toBe(2);
    await a.block(id);
    expect(await both()).toBe(0);
    await a.unblock(id);
    expect(await both()).toBe(2);
    await b.block(id);
    expect(await both()).toBe(0);
    await b.unblock(id);
    for (const gone of [a.id, b.id]) {
      await site(s).inactive([gone]);
      expect(await both(), gone).toBe(0);
    }
    await site(s).inactive([]);
    expect(await both()).toBe(2);
  });

  it("ignores ids that aren't ours and refuses a body that isn't a list", async () => {
    const r = await site(s).ack(["nope", "", "e30", Buffer.from(JSON.stringify(["x", "y", 1])).toString("base64url")]);
    expect(r.body).toEqual({ acked: 0 });
    for (const body of [{}, { ids: "x" }, { ids: Array(501).fill("x") }]) expect((await site(s).call("POST", "/internal/notices/ack", body)).body.code).toBe("INVALID");
    // An id naming a conversation she is not in tells nothing.
    const a = member(s, account("a")), b = member(s, account("b")), c = account("c");
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "x");
    advance(NOTICE_AFTER_SECONDS + 5);
    const [n] = await mine(id, b.id)();
    const forged = Buffer.from(JSON.stringify([n!.conversationId, c, 10 ** 9])).toString("base64url");
    await site(s).ack([forged]);
    expect(await mine(id, b.id)()).toHaveLength(1);
  });
});

describe("GET /internal/users", () => {
  it("pages 500 accounts at a time, in order, with a cursor until the end", async () => {
    await s.backing.pool.query(
      `INSERT INTO conversations (a, b, opened_by, created_at, updated_at)
       SELECT 'zz' || lpad(i::text, 4, '0'), 'zz' || lpad((i + 1000)::text, 4, '0'), 'zz' || lpad(i::text, 4, '0'), $1::timestamptz, $1::timestamptz FROM generate_series(0, 299) AS i`,
      [new Date(clock).toISOString()],
    );
    const first = (await site(s).users("zz")).body;
    expect(first.ids).toHaveLength(500);
    expect(first.next).toBe(first.ids.at(-1));
    expect(first.ids).toEqual([...first.ids].sort());
    const second = (await site(s).users(first.next!)).body;
    expect(second.ids).toHaveLength(100);
    expect(second.next).toBeNull();
    expect(new Set([...first.ids, ...second.ids]).size).toBe(600);
    expect((await site(s).users("zz" + "9".repeat(10))).body).toEqual({ ids: [], next: null });
    expect((await site(s).call("GET", `/internal/users?after=${"x".repeat(300)}`)).body.code).toBe("INVALID");
  });

  it("names every account that is in a conversation, once", async () => {
    const a = member(s, account("userlist-a")), b = member(s, account("userlist-b"));
    await a.open(b.id);
    const { ids } = (await site(s).users("userlist-")).body;
    expect(ids.filter((id) => id === a.id || id === b.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe("PUT /internal/inactive", () => {
  it("replaces the whole list, and takes nobody back unless the site says so", async () => {
    const x = account("x"), y = account("y"), z = account("z");
    expect((await site(s).inactive([y, x, y])).body).toEqual({ ids: [x, y].sort() });
    expect((await site(s).inactive([z])).body).toEqual({ ids: [z] });
    const rows = (await s.backing.pool.query("SELECT account FROM inactive")).rows.map((r) => r.account);
    expect(rows).toEqual([z]);
    expect((await site(s).inactive([])).body).toEqual({ ids: [] });
    for (const body of [{}, { ids: "x" }, { ids: [1] }, { ids: [""] }, { ids: ["x".repeat(201)] }]) {
      expect((await site(s).call("PUT", "/internal/inactive", body)).body.code, JSON.stringify(body).slice(0, 30)).toBe("INVALID");
    }
  });
});

describe("DELETE /internal/users/:id", () => {
  const tables: [string, string[]][] = [
    ["conversations", ["a", "b", "opened_by"]], ["messages", ["sender"]], ["blocks", ["blocker", "blocked"]], ["inactive", ["account"]],
    ["sends", ["account"]], ["opens", ["account"]], ["reads", ["account"]], ["notices_told", ["account"]],
  ];
  const rowsNaming = async (id: string) => {
    let n = 0;
    for (const [table, columns] of tables) {
      n += Number((await s.backing.pool.query(`SELECT count(*) AS n FROM ${table} WHERE ${columns.map((c) => `${c} = $1`).join(" OR ")}`, [id])).rows[0]!.n);
    }
    return n;
  };

  it("leaves no row of hers, and no word of either side, anywhere", async () => {
    const a = member(s, account("erase-a")), b = member(s, account("b")), c = member(s, account("c"));
    const ab = (await a.open(b.id)).body.id, ac = (await c.open(a.id)).body.id, bc = (await b.open(c.id)).body.id;
    const m1 = (await a.send(ab, "words of a")).body, m2 = (await b.send(ab, "words of b")).body;
    await c.send(ac, "words of c to a");
    await b.send(bc, "b and c, not a");
    await a.read(ab, m2.id);
    await a.block(ac);
    advance(NOTICE_AFTER_SECONDS + 5);
    const [due] = (await site(s).notices()).body.notices.filter((n) => n.conversationId === ab && n.to === b.id);
    await site(s).ack([due!.id]);
    await site(s).inactive([a.id]);
    expect(await rowsNaming(a.id)).toBeGreaterThanOrEqual(7);

    const tabA = await listen(s, s.token(a.id)), tabB = await listen(s, s.token(b.id));
    expect((await site(s).erase(a.id)).body).toEqual({ erased: 2 });
    expect(await rowsNaming(a.id)).toBe(0);
    // Both sides' words went with it, the others' own conversation did not.
    const words = (await s.backing.pool.query("SELECT body FROM messages WHERE conversation_id IN ($1, $2)", [ab, ac])).rows;
    expect(words).toEqual([]);
    expect((await b.messages(ab)).status).toBe(404);
    expect((await b.view(bc))).toBeDefined();
    expect((await b.messages(bc)).body.messages.map((m) => m.body)).toEqual(["b and c, not a"]);
    expect((await site(s).message(m1.id, b.id)).status).toBe(404);
    // The others are told to ask again; her own sockets are closed.
    await tabB.next("changed");
    await until(() => !tabA.socket.connected, "her socket to close");
    tabB.close();
    expect((await a.list()).body.conversations).toEqual([]);
    // Again, and for someone who never wrote: nothing to erase, nothing wrong.
    expect((await site(s).erase(a.id)).body).toEqual({ erased: 0 });
    expect((await site(s).erase(account("nobody"))).body).toEqual({ erased: 0 });
  });

  it("takes an id that needs escaping, and refuses one that is too long or can't be read", async () => {
    const odd = "a/b c?d#e%f";
    const x = member(s, odd), y = member(s, account());
    await x.open(y.id);
    expect((await site(s).erase(odd)).body).toEqual({ erased: 1 });
    expect((await site(s).call("DELETE", `/internal/users/${"x".repeat(201)}`)).body.code).toBe("INVALID");
    expect((await site(s).call("DELETE", "/internal/users/%E0%A4%A")).body.code).toBe("INVALID");
  });
});

describe("GET /internal/messages/:id", () => {
  it("gives a message to who received it, a deleted one emptied, and nothing to anyone else", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const m = (await a.send(id, "report me")).body;
    expect((await site(s).message(m.id, b.id)).body).toMatchObject({ id: m.id, from: a.id, conversationId: id, body: "report me" });
    await a.remove(m.id);
    expect((await site(s).message(m.id, b.id)).body).toMatchObject({ id: m.id, body: "", deleted: true });
    expect((await site(s).message(m.id, a.id)).status).toBe(404);
    expect((await site(s).call("GET", "/internal/messages/abc?reader=x")).status).toBe(404);
    expect((await site(s).call("GET", `/internal/messages/${m.id}?reader=`)).body.code).toBe("INVALID");
  });
});

describe("what the site's calls do not do", () => {
  it("wake nobody's sockets with a read, and send nothing to a member on a notice", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    await a.send(id, "x");
    const lb = await listen(s, s.token(b.id));
    advance(NOTICE_AFTER_SECONDS + 5);
    const [n] = await mine(id, b.id)();
    await site(s).ack([n!.id]);
    await quiet();
    expect(lb.heard).toEqual([]);
    lb.close();
  });
});
