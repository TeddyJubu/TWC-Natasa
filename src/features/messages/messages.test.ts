// The site's side of private messages (docs/agents/messages.md, "The site's side"): who may use them and what the page may
// ask, each against a small stand-in for the service (src/test/fake-messages-service.ts). Off, nothing is asked or answered.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { canRetry, Refusal } from "@/app/refusal";
import { publicError } from "@/server/request";
import { viewer } from "@/features/auth/viewer.server";
import { SECRET, startFakeMessages, type FakeService } from "@/test/fake-messages-service";
import { callService, SERVICE_TIMEOUT_MS } from "./service.server";
import { FORMER, forgetLimits, forgetPartners, grant, MAX_IDS, people, report, reportText, requireMessages, search, session, unread } from "./messages.server";
import { sign, verify } from "./token";
import { REPORT_TOPIC } from "@/features/contact/inbox-kinds";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
// Nia, Noor (Business) and Wren (Western Queens) are members, Gia is on the guest tier, Ada is an admin with no membership,
// Pen is pending, Una is approved but not listed, Dot's account was deleted.
const [NIA, NOOR, WREN, GIA, ADA, PEN, UNA, DOT, BEA] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id);
let db: DB;
let fake: FakeService;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const rows = <T,>(sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as T[];
const cat = (who: string) => (db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n;
const refused = async (fn: () => unknown) => {
  try { await fn(); } catch (error) { const e = publicError(error); return { status: e.status, code: e.code, message: e.message }; }
  throw new Error("was not refused");
};

beforeAll(async () => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-messages-")));
  fake = await startFakeMessages();
});
afterAll(async () => { await fake.close(); vi.unstubAllEnvs(); });
beforeEach(() => {
  vi.stubEnv("MESSAGES_URL", fake.url);
  vi.stubEnv("MESSAGES_SECRET", SECRET);
  Object.assign(fake, { calls: [], conversations: {}, unread: {}, notices: [], messages: {}, fail: {}, delay: 0, down: false });
  forgetPartners();
  forgetLimits();
  db = openDb(":memory:");
  const at = new Date().toISOString();
  for (const [who, name, hood, tier, status, listed] of [
    [NIA, "Nia Okafor", "Greenpoint", "member", "approved", 1], [NOOR, "Noor Haddad", "Williamsburg", "business", "approved", 1], [WREN, "Wren Lau", "Astoria", "member", "approved", 1],
    [GIA, "Gia Rossi", "Greenpoint", "guest", "approved", 1], [ADA, "Ada Admin", null, "member", "pending", 0], [PEN, "Pen Pending", "Greenpoint", "member", "pending", 1],
    [UNA, "Una Unlisted", "Greenpoint", "member", "approved", 0], [BEA, "Bea Okafor", "Greenpoint", "member", "approved", 1],
  ] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`, who, name, `${who}@x.test`, at, at);
    run("update profiles set status = ?, directory_visible = ?, full_name = ?, neighborhood = ?, tier = ? where id = ?", status, listed, name, hood, tier, who);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
});
afterEach(() => vi.unstubAllEnvs());
// stubAllEnvs would drop DATA_DIR too: put it back.
afterEach(() => vi.stubEnv("DATA_DIR", process.env.DATA_DIR ?? ""));

describe("who may use messages", () => {
  it("is nobody while MESSAGES_URL or MESSAGES_SECRET is unset: a plain not-found, and the service is never asked", async () => {
    for (const unset of ["MESSAGES_URL", "MESSAGES_SECRET"]) {
      vi.stubEnv(unset, "");
      for (const who of [NIA, ADA, GIA]) {
        expect(await refused(() => session(as(who)))).toMatchObject({ status: 404, code: "NOT_FOUND" });
        expect(await refused(() => people(as(who), { ids: [] }))).toMatchObject({ status: 404 });
        expect(await refused(() => search(as(who), { words: "no" }))).toMatchObject({ status: 404 });
        expect(await refused(() => grant(as(who), { number: cat(NOOR) }))).toMatchObject({ status: 404 });
        expect(await refused(() => report(as(who), { messageId: 1, why: "x" }))).toMatchObject({ status: 404 });
        expect(await unread(as(who))).toBeNull();
      }
      vi.stubEnv(unset, unset === "MESSAGES_URL" ? fake.url : SECRET);
    }
    expect(fake.calls).toEqual([]);
  });

  it("is an approved member of any paid tier, and an admin with or without a membership; never a guest, a pending account or a visitor", async () => {
    for (const who of [NIA, NOOR, WREN, ADA]) expect(session(as(who)).me, who).toBe(who);
    expect(await refused(() => session(as(GIA)))).toMatchObject({ status: 403, code: "TIER_LOCKED", message: "Messages come with Member. Become a Member." });
    expect(await refused(() => session(as(PEN)))).toMatchObject({ status: 403, message: "Members only." });
    expect(await refused(() => session(as(null)))).toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    for (const fn of [() => requireMessages(as(GIA)), () => requireMessages(as(null))]) expect(fn).toThrow();
  });

  it("is told to the viewer read only while on: a link for who may, the lock's words for a guest, and nothing for anyone else", () => {
    expect(viewer(as(NIA)).messages).toBe(true);
    expect(viewer(as(ADA)).messages).toBe(true);
    expect(viewer(as(GIA)).messages).toBeUndefined();
    expect(viewer(as(GIA)).locked?.directMessages).toBe("Messages come with Member. Become a Member.");
    expect(viewer(as(PEN)).messages).toBeUndefined();
    expect(viewer(as(NIA)).locked?.directMessages).toBeUndefined();
    vi.stubEnv("MESSAGES_SECRET", "");
    for (const who of [NIA, ADA, GIA]) {
      expect(viewer(as(who)).messages).toBeUndefined();
      expect(viewer(as(who)).locked?.directMessages).toBeUndefined();
    }
  });

  it("gives a member's token for her own id alone, signed with the shared key and good for the contract's ten minutes", () => {
    const now = Date.now();
    const got = session(as(NIA));
    expect(got.url).toBe(fake.url);
    const claims = verify(SECRET, got.token, "member", now);
    expect(claims).toMatchObject({ scope: "member", sub: NIA });
    expect(claims!.exp * 1000 - now).toBeLessThanOrEqual(600_000 + 1000);
    expect(verify(SECRET, got.token, "site")).toBeNull();
  });
});

describe("people", () => {
  const talk = (who: string, ...to: string[]) => { fake.conversations[who] = to.map((w) => ({ id: `c-${w.slice(-2)}`, with: w })); };

  it("names only who she has a conversation with, and answers any other id as gone and nameless", async () => {
    talk(NIA, NOOR);
    const got = await people(as(NIA), { ids: [NOOR, WREN, NIA] });
    expect(got.map((p) => [p.id, p.name, p.gone ?? false])).toEqual([[NOOR, "Noor Haddad", false], [WREN, "A member", true], [NIA, "Nia Okafor", false]]);
    expect(got[0]).toMatchObject({ area: "North Brooklyn" });
    expect(got[1]).toEqual({ id: WREN, name: "A member", area: "", gone: true });
    // The service was asked with her own member token, never the site's.
    expect(fake.calls.filter((c) => c.path === "/v1/conversations").map((c) => [c.scope, c.sub])).toEqual([["member", NIA]]);
  });

  it("gives her page and portrait only as the feed gives an author's, and none for a member who is gone", async () => {
    talk(NIA, NOOR, UNA, GIA, DOT, PEN);
    run("update profiles set avatar_path = ? where id = ?", `${NOOR}/me.png`, NOOR);
    const got = Object.fromEntries((await people(as(NIA), { ids: [NOOR, UNA, GIA, DOT, PEN] })).map((p) => [p.id, p]));
    expect(got[NOOR]!.slug).toBe(`noor-haddad-${cat(NOOR)}`);
    expect(got[NOOR]!.image).toMatch(/^\/media\/avatars\/.+me\.png$/);
    // Approved but unlisted: named, with no page.
    expect(got[UNA]).toMatchObject({ name: "Una Unlisted" });
    expect(got[UNA]!.slug).toBeUndefined();
    // The guest tier lost the feature and a pending account isn't approved: her words stay readable, she is gone, nothing else.
    expect(got[GIA]).toEqual({ id: GIA, name: "Gia Rossi", area: "", gone: true });
    expect(got[PEN]).toEqual({ id: PEN, name: "Pen Pending", area: "", gone: true });
    // An account that was deleted.
    expect(got[DOT]).toEqual({ id: DOT, name: FORMER, area: "", gone: true });
  });

  it("names someone new who has just written, however soon after the last look, and reads the list again at most every few seconds", async () => {
    const reads = () => fake.calls.filter((c) => c.path === "/v1/conversations").length;
    talk(NIA, NOOR);
    await people(as(NIA), { ids: [NOOR] });
    await people(as(NIA), { ids: [NOOR] });
    expect(reads()).toBe(1);
    talk(NIA, NOOR, WREN);
    expect((await people(as(NIA), { ids: [WREN] }))[0]).toMatchObject({ name: "Wren Lau" });
    expect(reads()).toBe(2);
    // Right after that, ids it doesn't hold wait for one more read, together.
    const late = Promise.all([people(as(NIA), { ids: [BEA] }), people(as(NIA), { ids: [UNA] }), people(as(NIA), { ids: ["nobody"] })]);
    talk(NIA, NOOR, WREN, BEA);
    expect((await late).map(([p]) => [p!.name, p!.gone ?? false])).toEqual([["Bea Okafor", false], ["A member", true], ["A member", true]]);
    expect(reads()).toBe(3);
  }, 15_000);

  it("takes at most 200 ids, only strings, and none while the service is down", async () => {
    expect(await refused(() => people(as(NIA), { ids: Array.from({ length: MAX_IDS + 1 }, (_, i) => `x${i}`) }))).toMatchObject({ status: 400 });
    expect(await refused(() => people(as(NIA), { ids: [5] }))).toMatchObject({ status: 400 });
    expect(await refused(() => people(as(NIA), {}))).toMatchObject({ status: 400 });
    expect(await people(as(NIA), { ids: [] })).toEqual([]);
    fake.down = true;
    expect(await refused(() => people(as(NIA), { ids: [NOOR] }))).toMatchObject({ status: 503, code: "UNAVAILABLE" });
  });

  it("is refused to anyone who may not use messages", async () => {
    expect(await refused(() => people(as(GIA), { ids: [NOOR] }))).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    expect(await refused(() => people(as(null), { ids: [NOOR] }))).toMatchObject({ status: 401 });
    expect(fake.calls).toEqual([]);
  });
});

describe("search and grant", () => {
  it("finds listed members with the feature by name, never herself, a guest, a pending or an unlisted account", () => {
    expect(search(as(NIA), { words: "o" }).map((p) => p.name)).toEqual(["Bea Okafor", "Noor Haddad"]);
    expect(search(as(NIA), { words: "NOOR" })).toEqual([{ number: cat(NOOR), name: "Noor Haddad", area: "North Brooklyn" }]);
    expect(search(as(NIA), { words: "okafor" }).map((p) => p.name)).toEqual(["Bea Okafor"]);
    for (const nobody of ["gia", "pen", "una", "ada", "dot"]) expect(search(as(NIA), { words: nobody }), nobody).toEqual([]);
    // Names that begin with her words come first.
    expect(search(as(NOOR), { words: "n" }).map((p) => p.name)).toEqual(["Nia Okafor", "Wren Lau"]);
    expect(search(as(NOOR), { words: "a" }).map((p) => p.name)).toEqual(["Bea Okafor", "Nia Okafor", "Wren Lau"]);
    expect(search(as(NIA), { words: "   " })).toEqual([]);
    expect(search(as(ADA), { words: "wren" }).map((p) => p.name)).toEqual(["Wren Lau"]);
  });

  it("answers at most 20 and gives a portrait as the feed does", () => {
    for (let i = 0; i < 25; i++) {
      const who = `00000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`;
      run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, 'x', 'x')`, who, `Sam ${i}`, `${who}@x.test`);
      run("update profiles set status = 'approved', directory_visible = 1, full_name = ?, neighborhood = 'Greenpoint', tier = 'member' where id = ?", `Sam ${String.fromCharCode(97 + i)}`, who);
    }
    expect(search(as(NIA), { words: "sam" })).toHaveLength(20);
    run("update profiles set avatar_path = ? where id = ?", `${NOOR}/me.png`, NOOR);
    expect(search(as(NIA), { words: "noor" })[0]!.image).toMatch(/^\/media\/avatars\//);
  });

  it("is refused to a guest, a visitor and anyone when the words aren't words", async () => {
    expect(await refused(() => search(as(GIA), { words: "noor" }))).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    expect(await refused(() => search(as(null), { words: "noor" }))).toMatchObject({ status: 401 });
    expect(await refused(() => search(as(NIA), { words: 5 }))).toMatchObject({ status: 400 });
    expect(await refused(() => search(as(NIA), null))).toMatchObject({ status: 400 });
  });

  it("limits a member's searches to 60 a minute", async () => {
    for (let i = 0; i < 60; i++) search(as(WREN), { words: "n" });
    expect(await refused(() => search(as(WREN), { words: "n" }))).toMatchObject({ status: 429 });
  });

  it("gives a grant to begin one conversation, for the member of that number alone, signed as the contract says", () => {
    const now = Date.now();
    const got = grant(as(NIA), { number: cat(NOOR) });
    expect(verify(SECRET, got.grant, "open", now)).toMatchObject({ scope: "open", sub: NIA, with: NOOR });
    expect(verify(SECRET, got.grant, "member", now)).toBeNull();
    expect(grant(as(ADA), { number: cat(WREN) }).grant).toBeTruthy();
  });

  it("refuses her own number, and answers a number that is nobody's, a guest's, a pending account's and an unlisted member's alike", async () => {
    expect(await refused(() => grant(as(NIA), { number: cat(NIA) }))).toMatchObject({ status: 400 });
    const unknown = await refused(() => grant(as(NIA), { number: 99999 }));
    expect(unknown).toMatchObject({ status: 404, code: "NOT_FOUND" });
    for (const number of [cat(GIA), cat(UNA), cat(PEN) ?? 99998]) expect(await refused(() => grant(as(NIA), { number })), String(number)).toEqual(unknown);
    for (const bad of [0, -1, 1.5, "3", null]) expect(await refused(() => grant(as(NIA), { number: bad })), String(bad)).toMatchObject({ status: 400 });
    expect(await refused(() => grant(as(GIA), { number: cat(NOOR) }))).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    expect(await refused(() => grant(as(null), { number: cat(NOOR) }))).toMatchObject({ status: 401 });
  });
});

describe("reporting a message", () => {
  const words = "She wrote this private sentence about a secret address, 14 Rose Street.\nAnd a second line.";
  const inbox = () => rows<{ id: string; kind: string; name: string; email: string; topic: string; message: string }>("select id, kind, name, email, topic, message from inbox_messages");
  const mail = () => rows<{ recipient: string; subject: string; body: string; topic: string }>("select recipient, subject, body, topic from outbox");
  const ring = () => rows<{ kind: string; link: string; ref: string }>("select kind, link, ref from notifications");
  beforeEach(() => {
    fake.messages[7] = { id: 7, conversationId: "c1", from: NOOR, body: words, createdAt: new Date().toISOString(), readers: [NIA] };
  });

  it("files it in the contact inbox as a reported message, with who reported, who wrote, why and the words she was sent", async () => {
    await report(as(NIA), { messageId: 7, why: "  This is   unkind. " });
    const [row] = inbox();
    expect(row).toMatchObject({ kind: "contact", name: "Nia Okafor", email: `${NIA}@x.test`, topic: REPORT_TOPIC });
    expect(row!.message).toContain("Reported by: Nia Okafor");
    expect(row!.message).toContain(`Written by: Noor Haddad (member ${cat(NOOR)})`);
    expect(row!.message).toContain("Why: This is unkind.");
    expect(row!.message).toContain(words);
    // It asked the service as the site, for the one message, as its reader.
    expect(fake.calls.at(-1)).toMatchObject({ method: "GET", path: `/internal/messages/7?reader=${encodeURIComponent(NIA)}`, scope: "site" });
  });

  it("tells the admins in an email and on the bell that there is a report and where to read it, and nothing she wrote or said", async () => {
    await report(as(NIA), { messageId: 7, why: "Frightening, my reason in full." });
    const [alert] = mail();
    expect(alert!.recipient).toBe(`${ADA}@x.test`);
    expect(alert!.subject).toBe("A member reported a private message");
    expect(alert!.body).toContain("/admin/inbox");
    for (const secret of ["Rose Street", "private sentence", "second line", "Frightening", "my reason", "Noor", "Haddad", `${NIA}@x.test`, "Okafor"]) {
      expect(alert!.body, secret).not.toContain(secret);
      expect(alert!.subject, secret).not.toContain(secret);
    }
    expect(alert!.body).toContain("Nia reported a private message.");
    expect(alert!.topic).toBe(`inbox-alert:${inbox()[0]!.id}`);
    expect(ring()).toEqual([{ kind: "admin.contact", link: "/admin/inbox", ref: alert!.topic }]);
  });

  it("gives the team the whole message however many lines it has, last and as it came", () => {
    const sent = `hi${"\n".repeat(1900)}the part that matters`;
    const text = reportText("N".repeat(120), "W".repeat(120), 12, "y".repeat(500), sent);
    expect(text.length).toBeLessThanOrEqual(5000);
    expect(text.endsWith(`The message:\n${sent}`)).toBe(true);
    expect(reportText("Nia", "Noor", 12, "why", "x").startsWith("Reported by: Nia\nWritten by: Noor (member 12)\n\nWhy: why\n\nThe message:\nx")).toBe(true);
  });

  it("reaches the Inbox page whole, and Eve without its words or the reason", async () => {
    await report(as(NIA), { messageId: 7, why: "Frightening, my reason in full." });
    const { adminInbox } = await import("@/features/admin/admin.server");
    const { EVE_OPERATIONS } = await import("@/features/eve/catalog.server");
    expect(JSON.stringify(adminInbox(as(ADA)))).toContain("private sentence");
    const seen = JSON.stringify(await EVE_OPERATIONS.list_inbox!.run(as(ADA), {}));
    expect(seen).toContain("A member reported a private message.");
    for (const secret of ["private sentence", "Rose Street", "Frightening", "Noor"]) expect(seen, secret).not.toContain(secret);
  });

  it("answers a message she didn't receive, one that is gone or her own, and one that doesn't exist, alike", async () => {
    fake.messages[8] = { id: 8, conversationId: "c1", from: NOOR, body: "", deleted: true, createdAt: "x", readers: [NIA] };
    fake.messages[9] = { id: 9, conversationId: "c2", from: NOOR, body: words, createdAt: "x", readers: [WREN] };
    const none = await refused(() => report(as(NIA), { messageId: 404, why: "no" }));
    expect(none).toMatchObject({ status: 404 });
    for (const messageId of [8, 9]) expect(await refused(() => report(as(NIA), { messageId, why: "no" }))).toEqual(none);
    expect(inbox()).toEqual([]);
    expect(mail()).toEqual([]);
  });

  it("takes a reason of 1 to 500 characters and a whole message number, and five reports in ten minutes", async () => {
    for (const bad of [{ messageId: 7, why: "" }, { messageId: 7, why: "   " }, { messageId: 7, why: "x".repeat(501) }, { messageId: 7 }, { messageId: "7", why: "x" }, { messageId: 0, why: "x" }, { messageId: 1.5, why: "x" }]) {
      expect(await refused(() => report(as(NIA), bad)), JSON.stringify(bad)).toMatchObject({ status: 400 });
    }
    expect(fake.calls).toEqual([]);
    for (let i = 0; i < 5; i++) await report(as(NIA), { messageId: 7, why: `again ${i}` });
    expect(await refused(() => report(as(NIA), { messageId: 7, why: "once more" }))).toMatchObject({ status: 429 });
    expect(inbox()).toHaveLength(5);
  });

  it("is for members who may use messages, and files nothing when the service is down", async () => {
    expect(await refused(() => report(as(GIA), { messageId: 7, why: "x" }))).toMatchObject({ status: 403, code: "TIER_LOCKED" });
    expect(await refused(() => report(as(null), { messageId: 7, why: "x" }))).toMatchObject({ status: 401 });
    fake.down = true;
    expect(await refused(() => report(as(NIA), { messageId: 7, why: "x" }))).toMatchObject({ status: 503, code: "UNAVAILABLE" });
    expect(inbox()).toEqual([]);
  });
});

describe("the unread count", () => {
  it("is the service's count for her, or null: no badge, never an error, for anything else", async () => {
    fake.unread[NIA] = 3;
    expect(await unread(as(NIA))).toBe(3);
    expect(await unread(as(NOOR))).toBe(0);
    expect(fake.calls.map((c) => [c.path, c.scope, c.sub])).toEqual([["/v1/unread", "member", NIA], ["/v1/unread", "member", NOOR]]);
    expect(await unread(as(GIA))).toBeNull();
    expect(await unread(as(null))).toBeNull();
    fake.fail["/v1/unread"] = 500;
    expect(await unread(as(NIA))).toBeNull();
    fake.fail["/v1/unread"] = 401;
    expect(await unread(as(NIA))).toBeNull();
    fake.fail = {};
    fake.down = true;
    expect(await unread(as(NIA))).toBeNull();
  });

  it("gives up on a slow service after two seconds, and shows no badge", async () => {
    fake.delay = 2600;
    const started = Date.now();
    expect(await unread(as(NIA))).toBeNull();
    expect(Date.now() - started).toBeLessThan(2500);
  }, 10_000);
});

describe("every call to the service", () => {
  it("is signed for what it is, is not retried, and a service that is down is one plain sentence the page may offer Try again on", async () => {
    fake.down = true;
    const error = publicError(await callService({ scope: "site", sub: "site" }, "PUT", "/internal/inactive", { ids: [] }).catch((e) => e));
    expect(error).toMatchObject({ status: 503, code: "UNAVAILABLE", message: "Messages aren’t available right now. Please try again in a moment." });
    expect(fake.calls).toHaveLength(1);
    // As the browser receives it.
    expect(canRetry(new Refusal(error.message, error.status, error.code))).toBe(true);
    fake.down = false;
    fake.fail["/internal"] = 503;
    await expect(callService({ scope: "site", sub: "site" }, "GET", "/internal/notices")).rejects.toMatchObject({ status: 503 });
    expect(fake.calls).toHaveLength(2);
  });

  it("gives each call the contract's five seconds, and a slower answer is the same refusal", async () => {
    expect(SERVICE_TIMEOUT_MS).toBe(5000);
    fake.delay = 400;
    await expect(callService({ scope: "site", sub: "site" }, "GET", "/internal/notices", undefined, 100)).rejects.toMatchObject({ status: 503, code: "UNAVAILABLE" });
  });

  it("logs a failure as one line with a status or a word and nothing of the call's", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      fake.fail["/internal/messages"] = 502;
      await callService({ scope: "site", sub: "site" }, "GET", `/internal/messages/7?reader=${NIA}`).catch(() => undefined);
      fake.fail = {};
      fake.down = true;
      await callService({ scope: "member", sub: NIA }, "GET", "/v1/conversations").catch(() => undefined);
      const lines = warn.mock.calls.map((c) => String(c[0]));
      expect(lines).toEqual(["[messages] GET /internal/messages failed: 502", "[messages] GET /v1/conversations failed: no answer"]);
      for (const line of lines) expect(line).not.toContain(NIA);
    } finally { warn.mockRestore(); }
  });

  it("refuses to be made at all while the service isn't set up", async () => {
    vi.stubEnv("MESSAGES_URL", "");
    await expect(callService({ scope: "site", sub: "site" }, "GET", "/internal/notices")).rejects.toMatchObject({ status: 503 });
    expect(fake.calls).toEqual([]);
    expect(sign(SECRET, { scope: "site", sub: "site" })).toBeTruthy();
  });
});

describe("the notice of a message", () => {
  it("is a live kind in the Messages group with a fixed bell line, so the owner's two settings alone turn it on", async () => {
    const { KINDS, bellOf, groupOf } = await import("@/features/notifications/catalogue");
    expect(KINDS["message.received"]).not.toHaveProperty("new");
    expect(groupOf("message.received")).toBe("messages");
    expect(bellOf("message.received")).toEqual({ text: "A member sent you a message.", link: "/messages" });
  });

  it("says who wrote and where to read it, never what she wrote", async () => {
    const { messageMail } = await import("@/features/notifications/texts");
    const mail = messageMail("https://club.test", "Ana", "Bea", "/messages?c=abc");
    expect(mail.subject).toBe("Bea sent you a message");
    expect(mail.text).toContain("https://club.test/messages?c=abc");
    expect(mail.text).toMatch(/We don't put what she wrote in an email/);
  });

  it("has a topic per conversation and writer, which erasing the writer takes", async () => {
    const { messageTopic } = await import("./notices");
    expect(messageTopic("c1", "w1")).toBe("message:c1:w1");
  });
});
