// Things that happen at the same moment, and the limits that are counted in the database for many instances.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OPENS_PER_DAY, SENDS_PER_MINUTE } from "../../src/features/messages/wire.ts";
import { account, member } from "./helpers.ts";
import { startService, type Started } from "./service.ts";

let s: Started;
let clock = Date.now();
beforeAll(async () => { s = await startService({ now: () => clock }); });
afterAll(async () => { await s.stop(); });

const count = async (sql: string, params: unknown[]) => Number((await s.backing.pool.query(sql, params)).rows[0]!.n);

describe("at the same moment", () => {
  it("two members opening one conversation at once get the same one, and it counts once", async () => {
    for (let round = 0; round < 5; round++) {
      const a = member(s, account("a")), b = member(s, account("b"));
      const replies = await Promise.all([...Array.from({ length: 6 }, () => a.open(b.id)), ...Array.from({ length: 6 }, () => b.open(a.id))]);
      expect(replies.map((r) => r.status)).toEqual(Array(12).fill(200));
      expect(new Set(replies.map((r) => r.body.id)).size).toBe(1);
      expect(await count("SELECT count(*) AS n FROM conversations WHERE a = $1 OR b = $1", [a.id])).toBe(1);
      expect(await count("SELECT count(*) AS n FROM opens WHERE account IN ($1, $2)", [a.id, b.id])).toBe(1);
    }
  });

  it("the same clientId sent many times at once is one message", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const clientId = randomUUID();
    const replies = await Promise.all(Array.from({ length: 10 }, () => a.send(id, "once", clientId)));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
    expect(replies.filter((r) => r.status === 200)).toHaveLength(9);
    expect(new Set(replies.map((r) => r.body.id)).size).toBe(1);
    expect((await a.messages(id)).body.messages).toHaveLength(1);
    expect(await count("SELECT count(*) AS n FROM sends WHERE account = $1", [a.id])).toBe(1);
  });

  it("different clientIds sent at once are all kept, each once, in an order both see alike", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const replies = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? a : b).send(id, `m${i}`)));
    expect(replies.map((r) => r.status)).toEqual(Array(12).fill(201));
    const mine = (await a.messages(id)).body.messages, theirs = (await b.messages(id)).body.messages;
    expect(mine.map((m) => m.id)).toEqual(theirs.map((m) => m.id));
    expect(new Set(mine.map((m) => m.id)).size).toBe(12);
    expect([...mine.map((m) => m.id)].sort((x, y) => x - y)).toEqual(mine.map((m) => m.id));
  });

  it("reads arriving out of order leave the position at the newest", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const ids = [(await a.send(id, "1")).body.id, (await a.send(id, "2")).body.id, (await a.send(id, "3")).body.id];
    await Promise.all([ids[2]!, ids[0]!, ids[1]!, ids[0]!, ids[2]!].map((m) => b.read(id, m)));
    expect((await b.view(id))!.myRead).toBe(ids[2]);
  });

  it("sends racing past the minute's limit let exactly the limit through", async () => {
    const a = member(s, account("a")), b = member(s, account("b"));
    const id = (await a.open(b.id)).body.id;
    const replies = await Promise.all(Array.from({ length: SENDS_PER_MINUTE + 8 }, (_, i) => a.send(id, `m${i}`)));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(SENDS_PER_MINUTE);
    expect(replies.filter((r) => r.body.code === "RATE_LIMITED")).toHaveLength(8);
    expect((await a.messages(id)).body.messages).toHaveLength(SENDS_PER_MINUTE);
  });

  it("opens racing past the day's limit let exactly the limit through", async () => {
    const a = member(s, account("a"));
    const replies = await Promise.all(Array.from({ length: OPENS_PER_DAY + 5 }, () => a.open(account("b"))));
    expect(replies.filter((r) => r.status === 200)).toHaveLength(OPENS_PER_DAY);
    expect(replies.filter((r) => r.body.code === "RATE_LIMITED")).toHaveLength(5);
  });
});

describe("the rate limits", () => {
  it("allow SENDS_PER_MINUTE a minute per member, answer the rest RATE_LIMITED with Retry-After, and free up as the minute passes", async () => {
    const a = member(s, account("a")), b = member(s, account("b")), c = member(s, account("c"));
    const id = (await a.open(b.id)).body.id;
    const idC = (await a.open(c.id)).body.id;
    const first = (await a.send(id, "0")).body;
    for (let i = 1; i < SENDS_PER_MINUTE; i++) expect((await a.send(i % 2 ? id : idC, `m${i}`)).status).toBe(201);
    const over = await a.send(id, "too many");
    expect([over.status, over.body.code, over.headers.get("retry-after")]).toEqual([429, "RATE_LIMITED", "60"]);
    // Another member is not held back, and a retry of a message already sent is not refused.
    expect((await b.send(id, "my turn")).status).toBe(201);
    const retry = await a.send(id, "0", first.clientId!);
    expect([retry.status, retry.body.id]).toEqual([200, first.id]);
    clock += 61_000;
    expect((await a.send(id, "again")).status).toBe(201);
  });

  it("allow OPENS_PER_DAY new conversations a day, though not one already begun", async () => {
    const a = member(s, account("a"));
    const others = Array.from({ length: OPENS_PER_DAY }, () => account("o"));
    for (const o of others) expect((await a.open(o)).status).toBe(200);
    const over = await a.open(account("o"));
    expect([over.status, over.body.code, over.headers.get("retry-after")]).toEqual([429, "RATE_LIMITED", "3600"]);
    expect((await a.open(others[0]!)).status).toBe(200);
    // Others opening one with her do not count against her.
    expect((await member(s, others[1]!).open(a.id)).status).toBe(200);
    expect((await member(s, account("other")).open(account("o"))).status).toBe(200);
    clock += 24 * 3600_000 + 1000;
    expect((await a.open(account("o"))).status).toBe(200);
  });

  it("are counted in the database: two instances share one count", async () => {
    const second = await startService({ share: s, now: () => clock });
    try {
      const name = account("a");
      const one = member(s, name), two = member(second, name);
      const peer = member(s, account("b"));
      const id = (await one.open(peer.id)).body.id;
      for (let i = 0; i < SENDS_PER_MINUTE; i++) expect((await (i % 2 ? one : two).send(id, `m${i}`)).status).toBe(201);
      expect((await one.send(id, "x")).body.code).toBe("RATE_LIMITED");
      expect((await two.send(id, "x")).body.code).toBe("RATE_LIMITED");
      clock += 61_000;
    } finally { await second.stop(); }
  });
});
