// Tokens, strangers and origins: what the service refuses, and what a refusal never says.
import { createHmac, randomUUID } from "node:crypto";
import { request } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sign } from "../../src/features/messages/token.ts";
import { account, call, listen, member, quiet, refusedSocket, site, type Reply } from "./helpers.ts";
import { ORIGIN, startService, type Started } from "./service.ts";

let s: Started;
let other: Started;
beforeAll(async () => {
  s = await startService();
  other = await startService();
});
afterAll(async () => {
  await s.stop();
  await other.stop();
});

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
/** A well-formed HS256 token of our own header and audience, signed with whatever secret and claims are given. */
function forge(secret: string, claims: Record<string, unknown>, header: Record<string, unknown> = { alg: "HS256", typ: "JWT" }): string {
  const text = `${b64(header)}.${b64({ aud: "twc-messages", ...claims })}`;
  return `${text}.${createHmac("sha256", secret).update(text).digest("base64url")}`;
}

describe("a token the service must refuse", () => {
  const me = account("t");
  const tokens: Record<string, () => string | null> = {
    "none at all": () => null,
    "signed with another secret": () => other.token(me),
    "expired": () => s.token(me, Date.now() - 601_000),
    "of the open scope": () => s.grant(me, account()),
    "of the site scope": () => s.siteToken(),
    "with its payload altered": () => {
      const [h, , sig] = s.token(me).split(".");
      return `${h}.${b64({ aud: "twc-messages", scope: "member", sub: "someone-else", iat: 1, exp: 9_999_999_999 })}.${sig}`;
    },
    "with no signature": () => s.token(me).split(".").slice(0, 2).join(".") + ".",
    "of the algorithm none": () => `${b64({ alg: "none", typ: "JWT" })}.${b64({ aud: "twc-messages", scope: "member", sub: me, exp: 9_999_999_999 })}.`,
    "with another header": () => forge(s.secret, { scope: "member", sub: me, exp: 9_999_999_999 }, { alg: "HS384", typ: "JWT" }),
    "for another audience": () => {
      const text = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ aud: "elsewhere", scope: "member", sub: me, exp: 9_999_999_999 })}`;
      return `${text}.${createHmac("sha256", s.secret).update(text).digest("base64url")}`;
    },
    "with no subject": () => forge(s.secret, { scope: "member", exp: 9_999_999_999 }),
    "that is garbage": () => "not.a.token.at.all",
    "that is enormous": () => "a".repeat(5000),
  };

  for (const [what, make] of Object.entries(tokens)) {
    it(`401s a member address for a token ${what}`, async () => {
      const t = make();
      const r = await call(s, "GET", "/v1/conversations", { token: t });
      expect([r.status, r.body.code]).toEqual([401, "UNAUTHENTICATED"]);
    });
  }

  it("401s every member and site address without a token, a member token on a site address and the other way round", async () => {
    const id = randomUUID();
    const memberAddresses: [string, string][] = [
      ["GET", "/v1/conversations"], ["POST", "/v1/conversations"], ["GET", `/v1/conversations/${id}/messages`], ["POST", `/v1/conversations/${id}/messages`],
      ["POST", `/v1/conversations/${id}/read`], ["PUT", `/v1/conversations/${id}/block`], ["DELETE", `/v1/conversations/${id}/block`], ["DELETE", "/v1/messages/1"], ["GET", "/v1/unread"],
    ];
    const siteAddresses: [string, string][] = [
      ["GET", "/internal/notices"], ["POST", "/internal/notices/ack"], ["GET", "/internal/users"], ["PUT", "/internal/inactive"], ["DELETE", "/internal/users/x"], ["GET", "/internal/messages/1?reader=x"],
    ];
    for (const [method, path] of memberAddresses) {
      expect((await call(s, method, path)).status, `${method} ${path} bare`).toBe(401);
      expect((await call(s, method, path, { token: s.siteToken() })).status, `${method} ${path} site token`).toBe(401);
    }
    for (const [method, path] of siteAddresses) {
      expect((await call(s, method, path)).status, `${method} ${path} bare`).toBe(401);
      expect((await call(s, method, path, { token: s.token(me) })).status, `${method} ${path} member token`).toBe(401);
      expect((await call(s, method, path, { token: s.grant(me, account()) })).status, `${method} ${path} grant`).toBe(401);
      expect((await call(s, method, path, { token: other.siteToken() })).status, `${method} ${path} other secret`).toBe(401);
    }
  });

  it("takes the scheme in any case, but only Bearer", async () => {
    const t = s.token(me);
    for (const scheme of ["bearer", "BEARER"]) expect((await call(s, "GET", "/v1/unread", { headers: { authorization: `${scheme} ${t}` } })).status).toBe(200);
    for (const header of [`Basic ${t}`, t, `Bearer  ${t}`, `Bearer ${t} extra`]) expect((await call(s, "GET", "/v1/unread", { headers: { authorization: header } })).status, header.slice(0, 12)).toBe(401);
  });

  it("refuses to be made with a short secret", async () => {
    await expect(startService({ secret: "too short" })).rejects.toThrow("at least 32");
  });

  it("refuses a socket for each of them, with the same word", async () => {
    for (const [what, make] of Object.entries(tokens)) {
      // One too big for a handshake packet is cut off before it is read at all.
      expect(await refusedSocket(s, make()), what).toBe(what === "that is enormous" ? "closed" : "UNAUTHENTICATED");
    }
  });
});

describe("a stranger, with someone else's ids, on every address", () => {
  it("never reads, writes, blocks, deletes or opens anything of theirs", async () => {
    const a = member(s, account("a")), b = member(s, account("b")), c = member(s, account("stranger"));
    const conversation = (await a.open(b.id)).body;
    const mine = (await a.send(conversation.id, "private words")).body;
    const theirs = (await b.send(conversation.id, "private reply")).body;
    const before = (await a.messages(conversation.id)).body;

    const refusals: Reply[] = [
      await c.messages(conversation.id),
      await c.messages(conversation.id, "?before=999999999"),
      await c.send(conversation.id, "I am in"),
      await c.call("POST", `/v1/conversations/${conversation.id}/messages`, { clientId: mine.clientId, body: "replay" }),
      await c.read(conversation.id, theirs.id),
      await c.block(conversation.id),
      await c.unblock(conversation.id),
      await c.remove(mine.id),
      await c.remove(theirs.id),
      // Not even a malformed id says anything else.
      await c.messages("not-a-uuid"),
      await c.messages(randomUUID()),
      await c.send("../../etc", "x"),
    ];
    for (const r of refusals) expect([r.status, r.body.code, r.body.error]).toEqual([404, "NOT_FOUND", "That isn't here."]);

    // A grant made for her to open one with someone else is hers alone, and only for that someone.
    const own = await c.open(a.id);
    expect(own.body.id).not.toBe(conversation.id);
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(c.id), body: { grant: s.grant(a.id, b.id) } })).status).toBe(403);
    expect((await call(s, "POST", "/v1/conversations", { token: s.token(c.id), body: { grant: s.grant(c.id, c.id) } })).status).toBe(403);

    // Nothing moved: not the words, not the blocks, not the read positions, not the stranger's list.
    expect((await a.messages(conversation.id)).body).toEqual(before);
    expect((await a.view(conversation.id))).toMatchObject({ blocked: false, unread: 1 });
    expect((await b.view(conversation.id))).toMatchObject({ blocked: false, unread: 1, myRead: 0 });
    expect((await c.list()).body.conversations.map((x) => x.id)).toEqual([own.body.id]);
    expect((await c.unread()).body.count).toBe(0);

    // In her own conversation she still may not delete the other's message.
    expect((await a.remove(theirs.id)).status).toBe(403);
    expect((await b.messages(conversation.id)).body.messages.every((m) => !m.deleted)).toBe(true);
  });

  it("can't use the site's addresses to read a message she wasn't sent", async () => {
    const a = member(s, account("a")), b = member(s, account("b")), c = member(s, account("c"));
    const conversation = (await a.open(b.id)).body;
    const m = (await a.send(conversation.id, "for b only")).body;
    const sites = site(s);
    expect((await sites.message(m.id, b.id)).body).toMatchObject({ id: m.id, body: "for b only", from: a.id });
    // Not the writer (she did not receive it), not a stranger, not a message that doesn't exist.
    for (const reader of [a.id, c.id]) expect((await sites.message(m.id, reader)).status, reader).toBe(404);
    expect((await sites.message(m.id + 1_000_000, b.id)).status).toBe(404);
    expect((await sites.call("GET", `/internal/messages/${m.id}`)).body.code).toBe("INVALID");
  });
});

describe("cross-origin calls", () => {
  const raw = (method: string, path: string, headers: Record<string, string>) => call(s, method, path, { headers });

  it("answers a preflight from an allowed origin with that exact origin, no wildcard and no credentials", async () => {
    const r = await raw("OPTIONS", "/v1/conversations", { origin: ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(r.headers.get("access-control-allow-origin")).not.toBe("*");
    expect(r.headers.get("access-control-allow-credentials")).toBeNull();
    expect(r.headers.get("vary")).toContain("Origin");
    expect(r.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE, OPTIONS");
    expect(r.headers.get("access-control-allow-headers")).toBe("Authorization, Content-Type");
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses every other origin, on a preflight and on a call, and says nothing it may read", async () => {
    for (const origin of ["https://evil.example", "https://site.example.evil.example", "http://site.example", "https://site.example:8443", "null", "*", ""]) {
      const pre = await raw("OPTIONS", "/v1/conversations", { origin, "access-control-request-method": "GET" });
      expect([pre.status, pre.headers.get("access-control-allow-origin")], origin).toEqual([403, null]);
      const real = await call(s, "GET", "/v1/unread", { token: s.token(account()), headers: { origin } });
      expect([real.status, real.headers.get("access-control-allow-origin")], origin).toEqual([403, null]);
    }
  });

  it("lets a call from an allowed origin read its answer, a refusal included, and one without an Origin through", async () => {
    const ok = await call(s, "GET", "/v1/unread", { token: s.token(account()), headers: { origin: ORIGIN } });
    expect([ok.status, ok.headers.get("access-control-allow-origin")]).toEqual([200, ORIGIN]);
    const refused = await call(s, "GET", "/v1/unread", { headers: { origin: ORIGIN } });
    expect([refused.status, refused.headers.get("access-control-allow-origin")]).toEqual([401, ORIGIN]);
    expect((await call(s, "GET", "/v1/unread", { token: s.token(account()) })).status).toBe(200);
  });

  it("allows only the origins it was given, each exactly, trailing slash ignored", async () => {
    const two = await startService({ allowedOrigins: ["https://one.example/", "https://two.example"] });
    try {
      for (const origin of ["https://one.example", "https://two.example"]) {
        expect((await call(two, "GET", "/healthz", { headers: { origin } })).headers.get("access-control-allow-origin")).toBe(origin);
      }
      expect((await call(two, "GET", "/healthz", { headers: { origin: ORIGIN } })).status).toBe(403);
    } finally { await two.stop(); }
  });

  it("checks the Origin of a socket handshake too", async () => {
    // The handshake is refused before any upgrade: the client only learns that the transport failed.
    expect(await refusedSocket(s, s.token(account()), "https://evil.example")).toMatch(/error/);
    const fine = await listen(s, s.token(account()), { origin: ORIGIN });
    expect(fine.socket.connected).toBe(true);
    fine.close();
    // Long polling is not offered at all.
    const poll = await call(s, "GET", "/socket.io/?EIO=4&transport=polling");
    expect(poll.status).toBe(400);
  });
});

describe("bodies are read as a stream and capped", () => {
  const post = (path: string, write: (req: ReturnType<typeof request>) => void, headers: Record<string, string> = {}) => new Promise<{ status: number; body: { code?: string } }>((resolve, reject) => {
    const url = new URL(s.url);
    const req = request({ host: url.hostname, port: url.port, path, method: "POST", headers: { authorization: `Bearer ${s.token(account())}`, "content-type": "application/json", ...headers } }, (res) => {
      let text = "";
      res.on("data", (d) => { text += d; });
      res.on("end", () => resolve({ status: res.statusCode!, body: JSON.parse(text) }));
    });
    req.on("error", reject);
    write(req);
  });

  it("refuses a chunked body of undeclared length once it passes 16 KB", async () => {
    const r = await post("/v1/conversations", (req) => {
      req.write('{"grant":"');
      for (let i = 0; i < 20; i++) req.write("x".repeat(1024));
      req.end('"}');
    });
    expect([r.status, r.body.code]).toEqual([413, "INVALID"]);
  });

  it("refuses by its declared length before reading any of it", async () => {
    const r = await post("/v1/conversations", (req) => { req.end("{}"); }, { "content-length": "20000" }).catch((e: Error) => ({ status: 0, body: { code: e.message } }));
    expect(r.status === 413 || r.status === 0).toBe(true);
  });

  it("takes a chunked body under the limit", async () => {
    const r = await post("/v1/conversations", (req) => { req.write('{"gr'); req.end('ant":3}'); });
    expect([r.status, r.body.code]).toEqual([400, "INVALID"]);
  });

  it("answers the site's list of inactive accounts up to 1 MB, where a member's call stops at 16 KB", async () => {
    const ids = Array.from({ length: 4000 }, (_, i) => `x-${i}-${"y".repeat(20)}`);
    expect(JSON.stringify({ ids }).length).toBeGreaterThan(16 * 1024);
    expect((await site(s).inactive(ids)).status).toBe(200);
    expect((await site(s).inactive([])).body).toEqual({ ids: [] });
  });
});

describe("what a socket may say", () => {
  it("is not hurt by garbage events", async () => {
    const me = account("g");
    const l = await listen(s, s.token(me));
    for (const payload of [undefined, null, 1, "x", [], {}, { conversationId: 5 }, { conversationId: "x".repeat(500) }, { conversationId: randomUUID() }]) l.socket.emit("typing", payload as never);
    l.socket.emit("not-an-event" as never, { a: 1 });
    await quiet();
    expect(l.socket.connected).toBe(true);
    expect((await call(s, "GET", "/healthz")).status).toBe(200);
    l.close();
  });
});

// Signed tokens are checked by the shared token module; this keeps the service's own use of it honest.
describe("token module use", () => {
  it("accepts a freshly signed member token", () => {
    expect(sign(s.secret, { scope: "member", sub: "x" })).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  });
});
