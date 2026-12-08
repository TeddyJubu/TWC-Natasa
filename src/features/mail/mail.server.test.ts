// Club mail for /admin (design TWCN-17 §4): admins only, off without the settings, the browser chooses only the words
// of a reply, and each reply is one audit_log row of ids. Mailflare is a fake fetch here; no test reaches a real one.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { adminInbox } from "@/features/admin/admin.server";
import { LIST_SIZE, mailOverview, openMail, quoted, replyMail, replyToInbox } from "./mail.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const ON = { MAILFLARE_URL: "https://mail.x.test", MAILFLARE_API_KEY: "<test-key>", MAILFLARE_MAILBOXES: "info@x.test=mbx_1,support@x.test=mbx_2" };
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });
const fetchMock = vi.fn();
const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, userId: "usr_1", mailboxId: "mbx_1", direction: "inbound", fromAddr: "Maya Chen <maya@x.test>", toAddr: "info@x.test", ccAddr: null,
  replyTo: null, subject: "Joining", snippet: "How do I join?", textBody: "How do I join?\nMaya", htmlBody: "<p>How do I join?</p>",
  status: "received", read: false, threadId: "t1", providerMessageId: "<p1@x.test>", references: "<p0@x.test>", spamVerdict: "inbox",
  trashedAt: null, createdAt: "2026-12-08T10:00:00.000Z", ...over,
});
/** Answers Mailflare's list with `rows` and any send with an id; records what was asked. */
function mailflare(rows: unknown[]) {
  fetchMock.mockImplementation(async (url: string) => (url.includes("/api/v1/send") ? Response.json({ messageId: "msg_new" })
    : url.includes("/jmap/api") ? Response.json({ methodResponses: [] }) : Response.json({ messages: rows })));
}
const asked = () => fetchMock.mock.calls.map(([url, init]) => ({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined }));
const sent = () => asked().filter((c) => c.url.endsWith("/api/v1/send")).map((c) => c.body);
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind in ('mail.replied', 'inbox.replied')").all().map((r) => ({ ...r }));

beforeEach(() => {
  db = openDb(":memory:");
  for (const id of [ADMIN, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, id === ADMIN ? "Nat Admin" : "Mia", `${id}@x.test`, AT, AT);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  for (const [name, value] of Object.entries(ON)) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
});

describe("off and refusals", () => {
  it("is a 404 while the settings are off, and asks Mailflare nothing", async () => {
    vi.stubEnv("MAILFLARE_URL", "");
    for (const run of [() => mailOverview(as(ADMIN), {}), () => openMail(as(ADMIN), { id: "a" }), () => replyMail(as(ADMIN), { id: "a", text: "Hi" }), () => replyToInbox(as(ADMIN), { id: "a", text: "Hi" })]) {
      await expect(run()).rejects.toMatchObject({ status: 404 });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a member before Mailflare is asked", async () => {
    await expect(mailOverview(as(MEMBER), {})).rejects.toThrow(/only/i);
    await expect(replyMail(as(MEMBER), { id: "a", text: "Hi" })).rejects.toThrow(/only/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a mailbox that isn't one of the club's, an empty reply and a search past 200 characters", async () => {
    mailflare([row("a")]);
    await expect(mailOverview(as(ADMIN), { mailbox: "someone@else.test" })).rejects.toMatchObject({ status: 400 });
    await expect(replyMail(as(ADMIN), { id: "a", text: "   " })).rejects.toMatchObject({ status: 400 });
    await expect(replyMail(as(ADMIN), { id: "a", text: "x".repeat(10_001) })).rejects.toMatchObject({ status: 400 });
    await expect(mailOverview(as(ADMIN), { q: "x".repeat(201) })).rejects.toMatchObject({ status: 400 });
    expect(sent()).toEqual([]);
  });
});

describe("mailOverview", () => {
  it("lists the default mailbox's newest messages, without drafts, Trash or (unless asked) spam, and only the fields it shows", async () => {
    const clock = { trashedAt: "2026-12-08T11:00:00.000Z" };
    mailflare([row("a"), row("draft", { status: "draft" }), row("bin", { status: "trash", ...clock }), row("junk", { status: "spam", spamVerdict: "spam", ...clock }), row("out", { direction: "outbound", status: "failed", read: true })]);
    const view = await mailOverview(as(ADMIN), {});
    expect(asked()[0]!.url).toBe("https://mail.x.test/api/v1/messages?mailboxId=mbx_1&limit=100");
    expect(view.mailboxes).toEqual(["info@x.test", "support@x.test"]);
    expect(view.mailbox).toBe("info@x.test");
    expect(view.messages.map((m) => m.id)).toEqual(["a", "out"]);
    expect(view.messages[0]).toEqual({
      id: "a", direction: "inbound", from: "Maya Chen <maya@x.test>", to: "info@x.test", subject: "Joining", snippet: "How do I join?",
      at: "2026-12-08T10:00:00.000Z", read: false, spam: false, failed: false,
    });
    expect(view.messages[1]).toMatchObject({ failed: true, direction: "outbound" });
    expect(JSON.stringify(view)).not.toContain("<p>");
    const spam = await mailOverview(as(ADMIN), { mailbox: "SUPPORT@x.test", q: "join", spam: true });
    expect(asked()[1]!.url).toBe("https://mail.x.test/api/v1/messages?mailboxId=mbx_2&limit=100&q=join");
    expect(spam.messages.map((m) => m.id)).toEqual(["a", "junk", "out"]);
  });

  it(`shows at most ${LIST_SIZE}`, async () => {
    mailflare(Array.from({ length: 80 }, (_, i) => row(`m${i}`)));
    expect((await mailOverview(as(ADMIN), {})).messages).toHaveLength(LIST_SIZE);
  });

  it("says there is more in Mailflare when what it hides filled the hundred it looked at", async () => {
    vi.stubEnv("EMAIL_FROM", "site@x.test");
    mailflare([...Array.from({ length: 99 }, (_, i) => row(`alert${i}`, { fromAddr: "site@x.test" })), row("a")]);
    expect(await mailOverview(as(ADMIN), {})).toMatchObject({ messages: [{ id: "a" }], more: true });
    mailflare([row("a")]);
    expect((await mailOverview(as(ADMIN), {})).more).toBe(false);
  });

  it("passes Mailflare's outage on as its fixed refusal", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(mailOverview(as(ADMIN), {})).rejects.toMatchObject({ status: 502, code: "MAIL_UNAVAILABLE" });
  });

  it("never shows the site's own mail to a club address (a reset link would hand any admin that account)", async () => {
    vi.stubEnv("EMAIL_FROM", "The Women's Collective <Site@x.test>");
    mailflare([row("reset", { fromAddr: "site@x.test", subject: "Reset your password" }), row("a"), row("mine", { direction: "outbound", fromAddr: "site@x.test" })]);
    expect((await mailOverview(as(ADMIN), {})).messages.map((m) => m.id)).toEqual(["a", "mine"]);
    await expect(openMail(as(ADMIN), { id: "reset" })).rejects.toMatchObject({ status: 404 });
    await expect(replyMail(as(ADMIN), { id: "reset", text: "Hi" })).rejects.toMatchObject({ status: 404 });
  });

  it("shows a message moved out of Spam as mail, whatever the classifier first said", async () => {
    mailflare([row("back", { status: "received", spamVerdict: "spam" })]);
    expect((await mailOverview(as(ADMIN), {})).messages).toMatchObject([{ id: "back", spam: false }]);
  });
});

describe("openMail", () => {
  it("opens one message of the list as plain text with its link, and marks it read in Mailflare", async () => {
    mailflare([row("a")]);
    const detail = await openMail(as(ADMIN), { id: "a" });
    expect(detail).toMatchObject({ id: "a", text: "How do I join?\nMaya", cc: null, read: true, link: "https://mail.x.test/inbox/a" });
    expect(asked().find((c) => c.url.endsWith("/jmap/api"))?.body).toMatchObject({ methodCalls: [["Email/set", { accountId: "usr_1", update: { a: { "keywords/$seen": true } } }, "read"]] });
  });

  it("still opens it when marking it read fails, says when there is no plain text, and is a 404 for one not in the list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(async (url: string) => (url.includes("/jmap/") ? new Response("no", { status: 500 }) : Response.json({ messages: [row("h", { textBody: null }), row("s", { direction: "outbound", read: true })] })));
    expect(await openMail(as(ADMIN), { id: "h" })).toMatchObject({ text: null });
    expect((await openMail(as(ADMIN), { id: "s" })).link).toBe("https://mail.x.test/sent/s");
    await expect(openMail(as(ADMIN), { id: "gone" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("replyMail", () => {
  it("still finds a message opened from an is:unread search, which opening marked read", async () => {
    fetchMock.mockImplementation(async (url: string) => (url.includes("/api/v1/send") ? Response.json({ messageId: "msg_new" })
      : Response.json({ messages: new URL(url).searchParams.get("q")?.includes("is:unread") ? [] : [row("a", { read: true })] })));
    await replyMail(as(ADMIN), { id: "a", text: "Welcome!", q: "is:unread from:maya" });
    expect(asked().map((c) => new URL(c.url).searchParams.get("q"))).toEqual(["is:unread from:maya", "from:maya", null]);
    expect(sent()).toHaveLength(1);
  });

  it("tells the composer where the reply goes: her Reply-To when she gave one", async () => {
    mailflare([row("a", { replyTo: "other@elsewhere.test" })]);
    expect(await openMail(as(ADMIN), { id: "a" })).toMatchObject({ from: "Maya Chen <maya@x.test>", replyTo: "other@elsewhere.test" });
  });

  it("answers from the mailbox, to the Reply-To or the sender, threading it, whatever else the browser sends", async () => {
    mailflare([row("a", { replyTo: "maya.reply@x.test", subject: "Joining" })]);
    await replyMail(as(ADMIN), { id: "a", text: "Welcome!", to: "attacker@evil.test", subject: "Free money", from: "ceo@x.test" });
    expect(sent()).toEqual([{
      mailboxId: "mbx_1", from: "info@x.test", to: "maya.reply@x.test", subject: "Re: Joining", text: "Welcome!",
      inReplyTo: "<p1@x.test>", references: ["<p0@x.test>", "<p1@x.test>"], threadId: "t1",
    }]);
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "mail.replied", subject_type: "mail", subject_id: "a", detail: JSON.stringify({ mailbox: "mbx_1" }) }]);
  });

  it("keeps one Re:, answers the sender when there is no Reply-To, and its recipients when the club sent it", async () => {
    mailflare([row("a", { subject: "RE: Joining" }), row("b", { direction: "outbound", toAddr: "rosa@x.test", fromAddr: "info@x.test" })]);
    await replyMail(as(ADMIN), { id: "a", text: "One" });
    await replyMail(as(ADMIN), { id: "b", text: "Two" });
    expect(sent().map((m) => [m!.to, m!.subject])).toEqual([["Maya Chen <maya@x.test>", "RE: Joining"], ["rosa@x.test", "Re: Joining"]]);
  });

  it("writes no audit row when Mailflare refuses the send", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockImplementation(async (url: string) => (url.includes("/api/v1/send") ? Response.json({ error: "x" }, { status: 422 }) : Response.json({ messages: [row("a")] })));
    await expect(replyMail(as(ADMIN), { id: "a", text: "Hi" })).rejects.toMatchObject({ status: 422, code: "SUPPRESSED" });
    expect(audit()).toEqual([]);
  });
});

describe("replyToInbox", () => {
  const inbox = (kind: "contact" | "partnership") => (db.prepare(kind === "contact"
    ? "insert into inbox_messages (kind, name, email, topic, message) values ('contact', 'Rosa Diaz', 'rosa@x.test', 'Press', 'Line one\nLine two') returning id"
    : "insert into inbox_messages (kind, name, email, collaboration_type, message) values ('partnership', 'Ana', 'ana@x.test', 'host', 'We host') returning id").get() as { id: string }).id;

  it("sends from the chosen club mailbox to the address she gave, her message quoted, and the Inbox row says who replied", async () => {
    mailflare([]);
    const id = inbox("contact");
    await replyToInbox(as(ADMIN), { id, text: "Hi Rosa,\n\nThanks!", mailbox: "support@x.test", to: "attacker@evil.test" });
    const [message] = sent();
    expect(message).toMatchObject({ mailboxId: "mbx_2", from: "support@x.test", to: "rosa@x.test", subject: "Re: Your message to The Women's Collective" });
    expect(message!.text).toMatch(/^Hi Rosa,\n\nThanks!\n\nOn \d{4}-\d{2}-\d{2}, Rosa Diaz wrote through our contact form:\n> Line one\n> Line two$/);
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "inbox.replied", subject_type: "inbox_message", subject_id: id, detail: JSON.stringify({ kind: "contact", mailbox: "mbx_2" }) }]);
    expect(adminInbox(as(ADMIN)).find((m) => m.id === id)).toMatchObject({ replied_by: "Nat Admin", replied_at: expect.stringMatching(/^\d{4}-/) });
    expect(JSON.stringify(db.prepare("select * from audit_log").all())).not.toMatch(/rosa@|Thanks|Line one/);
  });

  it("uses the default mailbox and the partnership subject, and is a 404 for a message that is gone", async () => {
    mailflare([]);
    const id = inbox("partnership");
    await replyToInbox(as(ADMIN), { id, text: "Yes" });
    expect(sent()[0]).toMatchObject({ from: "info@x.test", to: "ana@x.test", subject: "Re: Your partnership inquiry" });
    await expect(replyToInbox(as(ADMIN), { id: "missing", text: "Yes" })).rejects.toMatchObject({ status: 404 });
    expect(adminInbox(as(ADMIN)).find((m) => m.id === id)?.status).toBe("new");
  });

  it("quotes every line of her message under a line naming the form", () => {
    expect(quoted({ kind: "partnership", name: "Ana\nB", message: "a\r\nb", created_at: "2026-12-01T09:00:00.000Z" }))
      .toBe("On 2026-12-01, Ana B wrote through our partnerships form:\n> a\n> b");
  });
});
