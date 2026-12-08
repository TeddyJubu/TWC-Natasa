import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listMessages, mailflareConfig, mailflareOn, mailflarePartial, MAILFLARE_TIMEOUT_MS, markRead, sendMessage } from "./mailflare";

const ON = { MAILFLARE_URL: "https://mail.x.test", MAILFLARE_API_KEY: "<test-key>", MAILFLARE_MAILBOXES: "info@x.test=mbx_1,support@x.test=mbx_2" };
const config = mailflareConfig(ON)!;
const fetchMock = vi.fn();
const row = (over: Record<string, unknown> = {}) => ({
  id: "msg_1", userId: "usr_1", mailboxId: "mbx_1", direction: "inbound", fromAddr: "Maya <maya@x.test>", toAddr: "info@x.test",
  subject: "Hello", snippet: "Hi", textBody: "Hi there", htmlBody: "<p>Hi there</p>", rawR2Key: "inbound/1.eml", status: "received",
  read: false, threadId: "t1", providerMessageId: "<a@x.test>", references: null, spamVerdict: "inbox", spamSignals: "[]", trashedAt: null,
  createdAt: "2026-12-08T10:00:00.000Z", ...over,
});

beforeEach(() => { vi.stubGlobal("fetch", fetchMock); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe("mailflareConfig: off unless all three settings are set and well formed", () => {
  it("reads the origin, the key and each club address with its mailbox id, the first being the default", () => {
    expect(config).toEqual({ url: "https://mail.x.test", key: "<test-key>", mailboxes: [{ address: "info@x.test", id: "mbx_1" }, { address: "support@x.test", id: "mbx_2" }] });
    expect(mailflareOn(ON)).toBe(true);
    expect(mailflarePartial(ON)).toBe(false);
    expect(mailflareConfig({ ...ON, MAILFLARE_MAILBOXES: " Info@X.test = mbx_1 " })?.mailboxes).toEqual([{ address: "info@x.test", id: "mbx_1" }]);
  });

  it("is off with nothing set, and partial (for the start-up warning) with some", () => {
    expect(mailflareConfig({})).toBeNull();
    expect(mailflarePartial({})).toBe(false);
    for (const name of Object.keys(ON) as (keyof typeof ON)[]) {
      const env = { ...ON, [name]: "" };
      expect(mailflareConfig(env), name).toBeNull();
      expect(mailflarePartial(env), name).toBe(true);
    }
  });

  it.each([
    ["an http origin", { MAILFLARE_URL: "http://mail.x.test" }],
    ["a path after the origin", { MAILFLARE_URL: "https://mail.x.test/api" }],
    ["credentials in the address", { MAILFLARE_URL: "https://u:p@mail.x.test" }],
    ["no URL at all", { MAILFLARE_URL: "mail.x.test" }],
    ["a key with a space", { MAILFLARE_API_KEY: "<a test key>" }],
    ["a short key", { MAILFLARE_API_KEY: "<short>" }],
    ["a pair without an id", { MAILFLARE_MAILBOXES: "info@x.test" }],
    ["an address that isn't one", { MAILFLARE_MAILBOXES: "info=mbx_1" }],
    ["an id with odd characters", { MAILFLARE_MAILBOXES: "info@x.test=mbx/1" }],
    ["one address twice", { MAILFLARE_MAILBOXES: "info@x.test=mbx_1,INFO@x.test=mbx_2" }],
    ["one id twice", { MAILFLARE_MAILBOXES: "info@x.test=mbx_1,support@x.test=mbx_1" }],
  ])("is off for %s", (_, over) => {
    expect(mailflareConfig({ ...ON, ...over })).toBeNull();
  });

  it("allows http only for a local Mailflare outside production", () => {
    expect(mailflareConfig({ ...ON, MAILFLARE_URL: "http://localhost:3000" })?.url).toBe("http://localhost:3000");
    expect(mailflareConfig({ ...ON, MAILFLARE_URL: "http://localhost:3000", NODE_ENV: "production" })).toBeNull();
  });
});

describe("the calls", () => {
  it("lists a mailbox's messages with the key in the Authorization header only, never following a redirect", async () => {
    fetchMock.mockResolvedValue(Response.json({ messages: [row()] }));
    const rows = await listMessages(config, "mbx_1", { q: "from:maya", limit: 100 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://mail.x.test/api/v1/messages?mailboxId=mbx_1&limit=100&q=from%3Amaya");
    expect(init).toMatchObject({ method: "GET", redirect: "error", headers: { Authorization: "Bearer <test-key>", Accept: "application/json" } });
    expect(init.body).toBeUndefined();
    expect(url).not.toContain("<test-key>");
    // Only the fields the site reads: never the HTML body, the raw key or the spam signals.
    expect(rows).toEqual([{
      id: "msg_1", userId: "usr_1", mailboxId: "mbx_1", direction: "inbound", fromAddr: "Maya <maya@x.test>", toAddr: "info@x.test", subject: "Hello",
      snippet: "Hi", textBody: "Hi there", status: "received", read: false, threadId: "t1", providerMessageId: "<a@x.test>", references: null,
      spamVerdict: "inbox", trashedAt: null, createdAt: "2026-12-08T10:00:00.000Z",
    }]);
  });

  it("sends one message as JSON and returns its id", async () => {
    fetchMock.mockResolvedValue(Response.json({ messageId: "msg_9" }));
    const message = { mailboxId: "mbx_1", from: "info@x.test", to: "maya@x.test", subject: "Re: Hello", text: "Thanks", inReplyTo: "<a@x.test>", references: ["<a@x.test>"], threadId: "t1" };
    expect(await sendMessage(config, message)).toEqual({ messageId: "msg_9" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://mail.x.test/api/v1/send");
    expect(init).toMatchObject({ method: "POST", redirect: "error", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(init.body as string)).toEqual(message);
  });

  it("marks a message read through JMAP's Email/set in the key's own account", async () => {
    fetchMock.mockResolvedValue(Response.json({ methodResponses: [] }));
    await markRead(config, "usr_1", "msg_1");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://mail.x.test/jmap/api");
    expect(JSON.parse(init.body as string).methodCalls).toEqual([["Email/set", { accountId: "usr_1", update: { msg_1: { "keywords/$seen": true } } }, "read"]]);
  });

  it("gives up after MAILFLARE_TIMEOUT_MS", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockRejectedValue(new DOMException("aborted", "TimeoutError"));
    await expect(listMessages(config, "mbx_1", { limit: 1 })).rejects.toMatchObject({ status: 502, code: "MAIL_UNAVAILABLE" });
    expect(timeout).toHaveBeenCalledWith(MAILFLARE_TIMEOUT_MS);
  });

  it("leaves out a message of another shape (an outside sender's overlong Reply-To) and keeps the rest of the list", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockResolvedValue(Response.json({ messages: [row({ id: "odd", replyTo: `${"x".repeat(3000)}@maya.test` }), row({ id: "msg_2" })] }));
    expect((await listMessages(config, "mbx_1", { limit: 100 })).map((r) => r.id)).toEqual(["msg_2"]);
    expect(log.mock.calls).toEqual([["[mailflare] 1 message(s) of another shape left out of the list"]]);
  });
});

describe("failures reach the browser as fixed refusals, and the journal as one line without the key or Mailflare's words", () => {
  const cases: [string, () => void, { status: number; code: string }][] = [
    ["a refused key (401)", () => fetchMock.mockResolvedValue(Response.json({ error: "Unauthorized <test-key>" }, { status: 401 })), { status: 502, code: "MAIL_KEY_REFUSED" }],
    ["a wrong sender or mailbox (403)", () => fetchMock.mockResolvedValue(Response.json({ error: "Sender address does not match" }, { status: 403 })), { status: 502, code: "MAIL_REFUSED" }],
    ["a mailbox the key can't reach (404)", () => fetchMock.mockResolvedValue(Response.json({ error: "Mailbox not found" }, { status: 404 })), { status: 502, code: "MAIL_REFUSED" }],
    ["a suppressed recipient (422)", () => fetchMock.mockResolvedValue(Response.json({ error: "SUPPRESSED_RECIPIENT maya@x.test" }, { status: 422 })), { status: 422, code: "SUPPRESSED" }],
    ["a server error", () => fetchMock.mockResolvedValue(new Response("boom maya@x.test", { status: 500 })), { status: 502, code: "MAIL_UNAVAILABLE" }],
    ["no answer", () => fetchMock.mockRejectedValue(new TypeError("fetch failed")), { status: 502, code: "MAIL_UNAVAILABLE" }],
    ["an answer that isn't JSON", () => fetchMock.mockResolvedValue(new Response("<html>maya@x.test</html>", { status: 200 })), { status: 502, code: "MAIL_UNAVAILABLE" }],
    ["an answer of another shape", () => fetchMock.mockResolvedValue(Response.json({ messages: { id: 1, subject: "maya@x.test" } })), { status: 502, code: "MAIL_UNAVAILABLE" }],
  ];
  it.each(cases)("%s", async (_, answer, refusal) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    answer();
    const error = await listMessages(config, "mbx_1", { limit: 1 }).then(() => { throw new Error("no refusal"); }, (e: unknown) => e as Error & { status: number; code: string });
    expect(error).toMatchObject(refusal);
    expect(error.message).not.toMatch(/maya|Unauthorized|Sender|SUPPRESSED_RECIPIENT|boom|test-key/);
    expect(log).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0]![0])).toMatch(/^\[mailflare\] request failed \(status (\d+|none), code [\w.-]+\)$/);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/maya|test-key/);
  });
});
