// Admin Mail on Nataša's Gmail (design TWCN-17): admins only, off without the settings, only club mail ever comes back
// (list, search, open, actions, replies), the browser chooses only a reply's words, a reply goes out through the site's
// sender with a copy in Gmail's Sent, and each read or action is one audit_log row of ids. Google is a fake fetch here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { adminInbox } from "@/features/admin/admin.server";
import { sealToken } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
import { changeMail, connectGmail, disconnectGmail, LIST_SIZE, mailOverview, openMail, quoted, replyMail, replyToInbox } from "./mail.server";
import { syncGmail } from "./sync.server";

const email = vi.hoisted(() => ({ send: vi.fn<(m: unknown) => Promise<{ sent: true } | { sent: false; reason: "not-configured" | "send-failed" }>>() }));
vi.mock("@/server/email", async (orig) => ({ ...(await orig<object>()), sendEmail: email.send, siteFrom: () => "The Women's Collective <info@thewomenscollective.club>" }));

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const KEY = Buffer.from(GMAIL_ENV.GMAIL_TOKEN_KEY, "base64");
let db: DB;
let gmail: FakeGmail;
const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } });

const CLUB = "info@thewomenscollective.club";
const inbound = (id: string, over: Partial<FakeMessage> = {}, headers: Record<string, string> = {}): FakeMessage => ({
  id, threadId: `t-${id}`, labels: ["INBOX", "UNREAD"], date: 1_765_000_000_000 + id.length,
  headers: { From: "Maya Chen <maya@x.test>", To: CLUB, Subject: `About ${id}`, "Message-ID": `<${id}@x.test>`, ...headers },
  body: { mimeType: "text/plain", text: `Hello from ${id}` }, ...over,
});
/** Personal mail in the same Gmail: to her own address only, one of them even naming the club in its subject and text. */
const PERSONAL = [
  inbound("personal", {}, { To: "club.owner@gmail.test", Subject: "Dinner on Friday" }),
  inbound("sneaky", { body: { mimeType: "text/plain", text: `write to ${CLUB}` } }, { To: "club.owner@gmail.test", Subject: `about ${CLUB}` }),
];

function connect(): void {
  db.prepare("insert into gmail_state (id, account, token, connected_by, connected_at) values (1, ?, ?, ?, ?)")
    .run(GMAIL_ENV.GMAIL_ACCOUNT, sealToken("1//stored-refresh", KEY), ADMIN, AT);
}
const audit = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log where kind like 'mail.%' or kind like 'gmail.%' or kind = 'inbox.replied' order by id").all().map((r) => ({ ...r }));
const ids = (list: { id: string }[]) => list.map((m) => m.id);

beforeEach(() => {
  db = openDb(":memory:");
  for (const id of [ADMIN, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, id === ADMIN ? "Nat Admin" : "Mia", `${id}@x.test`, AT, AT);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
  gmail = new FakeGmail().install();
  email.send.mockReset().mockResolvedValue({ sent: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("off and refusals", () => {
  it("is a 404 while the settings are off, and asks Google nothing", async () => {
    vi.stubEnv("GMAIL_TOKEN_KEY", "");
    for (const run of [() => mailOverview(as(ADMIN), {}), () => openMail(as(ADMIN), { id: "a" }), () => changeMail(as(ADMIN), { id: "a", action: "archive" }),
      () => replyMail(as(ADMIN), { id: "a", text: "Hi" }), () => replyToInbox(as(ADMIN), { id: "a", text: "Hi" }), async () => connectGmail(as(ADMIN)), () => disconnectGmail(as(ADMIN))]) {
      await expect(run()).rejects.toMatchObject({ status: 404 });
    }
    expect(gmail.calls).toEqual([]);
  });

  it("says Connect Gmail until it is connected, and asks Google nothing", async () => {
    expect(await mailOverview(as(ADMIN), {})).toEqual({ account: GMAIL_ENV.GMAIL_ACCOUNT, connected: false, syncedAt: null, error: null, messages: [], more: false, fetching: null });
    expect(gmail.calls).toEqual([]);
  });
});

describe("only club mail", () => {
  beforeEach(async () => {
    connect();
    gmail.add(...PERSONAL, inbound("club"), inbound("cc", {}, { To: "rosa@x.test", Cc: "Support <SUPPORT@thewomenscollective.club>" }),
      inbound("fwd", {}, { To: "undisclosed-recipients:;", "X-Forwarded-To": "hello@thewomenscollective.club" }),
      inbound("ours", { labels: ["SENT"] }, { From: `The Women's Collective <${CLUB}>`, To: "maya@x.test" }));
    await syncGmail(db);
  });

  it("keeps only club mail's headers, never a body or a snippet", async () => {
    expect(ids(db.prepare("select id from gmail_messages order by id").all() as { id: string }[])).toEqual(["cc", "club", "fwd", "ours"]);
    expect(JSON.stringify(db.prepare("select * from gmail_messages").all())).not.toMatch(/Hello from|Dinner|personal|sneaky/);
    // The backfill asked with the server's club clause, and read headers only.
    const list = gmail.calls.find((c) => c.url.pathname.endsWith("/messages") && c.method === "GET")!;
    expect(list.url.searchParams.get("q")).toBe(`{${["info", "support", "hello"].flatMap((a) => [`to:${a}@thewomenscollective.club`, `cc:${a}@thewomenscollective.club`, `from:${a}@thewomenscollective.club`, `deliveredto:${a}@thewomenscollective.club`]).join(" ")}} newer_than:180d`);
    expect(gmail.calls.filter((c) => /\/messages\/[^/]+$/.test(c.url.pathname)).every((c) => c.url.searchParams.get("format") === "metadata")).toBe(true);
  });

  it("never returns a personal message from the list, a search, an open, an action or a reply", async () => {
    expect(ids((await mailOverview(as(ADMIN), { view: "all" })).messages)).toEqual(["ours", "club", "fwd", "cc"]);
    // Gmail's fake search answers with every message, personal ones too: the site keeps only what the cache holds.
    expect(ids((await mailOverview(as(ADMIN), { view: "all", q: "dinner" })).messages)).not.toContain("personal");
    expect(ids((await mailOverview(as(ADMIN), { view: "all", q: "club" })).messages)).not.toContain("sneaky");
    const asked = gmail.calls.length;
    for (const id of ["personal", "sneaky"]) {
      await expect(openMail(as(ADMIN), { id })).rejects.toMatchObject({ status: 404 });
      await expect(changeMail(as(ADMIN), { id, action: "archive" })).rejects.toMatchObject({ status: 404 });
      await expect(replyMail(as(ADMIN), { id, text: "Hi" })).rejects.toMatchObject({ status: 404 });
    }
    expect(gmail.calls.length).toBe(asked);
    expect(email.send).not.toHaveBeenCalled();
  });

  it("refuses a cached message whose headers in Gmail no longer make it club mail, and forgets it", async () => {
    gmail.messages.get("club")!.headers.To = "club.owner@gmail.test";
    await expect(openMail(as(ADMIN), { id: "club" })).rejects.toMatchObject({ status: 404 });
    expect(db.prepare("select 1 from gmail_messages where id = 'club'").get()).toBeUndefined();
  });

  it("passes an admin's search to Gmail as quoted words only, inside the club clause", async () => {
    await mailOverview(as(ADMIN), { q: "maya) OR (in:anywhere {x}" });
    const q = gmail.calls.at(-1)!.url.searchParams.get("q")!;
    expect(q.endsWith(` "maya" "OR" "in:anywhere" "x"`)).toBe(true);
    expect(q.startsWith("{to:info@thewomenscollective.club")).toBe(true);
  });

  it("asks Gmail within the view, so the hundred hits are the view's", async () => {
    const asked = async (view: string) => {
      await mailOverview(as(ADMIN), { view, q: "membership" });
      return gmail.calls.at(-1)!.url.searchParams.get("q")!.split("} ")[1];
    };
    expect(await asked("inbox")).toBe(`in:inbox "membership"`);
    expect(await asked("archived")).toBe(`-in:inbox "membership"`);
    expect(await asked("all")).toBe(`"membership"`);
  });
});

describe("lists from the cache", () => {
  beforeEach(async () => {
    connect();
    gmail.add(inbound("new"), inbound("filed", { labels: [] }), inbound("junk", { labels: ["SPAM"] }), inbound("bin", { labels: ["TRASH"] }));
    await syncGmail(db);
    gmail.calls = [];
  });

  it("shows the inbox by default, archived and all on asking, never spam or trash, without asking Google", async () => {
    const view = await mailOverview(as(ADMIN), {});
    expect(view).toMatchObject({ connected: true, error: null, more: false });
    expect(view.syncedAt).toMatch(/^\d{4}-/);
    expect(view.messages).toEqual([{ id: "new", from: "Maya Chen <maya@x.test>", to: CLUB, subject: "About new", at: new Date(1_765_000_000_003).toISOString(), unread: true, inbox: true, sent: false, attachments: false }]);
    expect(ids((await mailOverview(as(ADMIN), { view: "archived" })).messages)).toEqual(["filed"]);
    expect(ids((await mailOverview(as(ADMIN), { view: "all" })).messages).sort()).toEqual(["filed", "new"]);
    expect(gmail.calls).toEqual([]);
    await expect(mailOverview(as(ADMIN), { view: "spam" })).rejects.toMatchObject({ status: 400 });
  });

  it(`shows at most ${LIST_SIZE} and says there is more`, async () => {
    const insert = db.prepare("insert into gmail_messages (id, thread_id, internal_date, unread, inbox, sent, spam, trash, attachments) values (?, 't', ?, 0, 1, 0, 0, 0, 0)");
    for (let i = 0; i < 60; i++) insert.run(`m${i}`, i);
    const view = await mailOverview(as(ADMIN), {});
    expect(view.messages).toHaveLength(LIST_SIZE);
    expect(view.more).toBe(true);
  });
});

describe("open and actions, in Gmail at once", () => {
  beforeEach(async () => {
    connect();
    gmail.add(
      inbound("a", { body: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", text: "Hi there\nMaya" }, { mimeType: "application/pdf", filename: "cv.pdf", attachment: "%PDF-1" }] } }, { "Reply-To": "Maya <maya.reply@x.test>", "Content-Type": "multipart/mixed; boundary=x" }),
      inbound("h", { body: { mimeType: "text/html", text: "<p>Hi <b>you</b><img src=\"https://tracker.example/p.gif\"></p><script>alert(1)</script>&amp; bye" } }),
    );
    await syncGmail(db);
    gmail.calls = [];
  });

  it("opens one as text with its attachments and its place in Gmail, marks it read there, and records the read", async () => {
    const d = await openMail(as(ADMIN), { id: "a" });
    expect(d).toMatchObject({ id: "a", text: "Hi there\nMaya", unread: false, replyTo: "maya.reply@x.test", attachments: true, files: [{ part: "1", name: "cv.pdf", size: 6, type: "application/pdf" }] });
    expect(d.link).toBe(`https://mail.google.com/mail/?authuser=${encodeURIComponent(GMAIL_ENV.GMAIL_ACCOUNT)}#all/t-a`);
    expect(gmail.api()).toEqual(["GET /messages/a", "POST /messages/a/modify"]);
    expect(gmail.calls[1]!.body).toEqual({ removeLabelIds: ["UNREAD"] });
    expect(gmail.messages.get("a")!.labels).toEqual(["INBOX"]);
    expect((await mailOverview(as(ADMIN), {})).messages.find((m) => m.id === "a")!.unread).toBe(false);
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "mail.opened", subject_type: "gmail_message", subject_id: "a", detail: "{}" }]);
  });

  it("shows HTML mail as text: no tag, no image, no script", async () => {
    const { text } = await openMail(as(ADMIN), { id: "h" });
    expect(text).toBe("Hi you\n& bye");
    expect(text).not.toMatch(/<|tracker|alert/);
  });

  it("archives, moves back, marks unread and read with the same label change in Gmail, each one recorded", async () => {
    await changeMail(as(ADMIN), { id: "a", action: "archive" });
    expect(gmail.messages.get("a")!.labels).not.toContain("INBOX");
    expect(ids((await mailOverview(as(ADMIN), {})).messages)).toEqual(["h"]);
    await changeMail(as(ADMIN), { id: "a", action: "inbox" });
    await changeMail(as(ADMIN), { id: "a", action: "read" });
    await changeMail(as(ADMIN), { id: "a", action: "unread" });
    expect(gmail.messages.get("a")!.labels.sort()).toEqual(["INBOX", "UNREAD"]);
    expect(audit().map((r) => r.kind)).toEqual(["mail.archived", "mail.unarchived", "mail.marked_read", "mail.marked_unread"]);
    await expect(changeMail(as(ADMIN), { id: "a", action: "delete" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("replies", () => {
  beforeEach(async () => {
    connect();
    gmail.add(inbound("a", {}, { "Reply-To": "Maya <maya.reply@x.test>", Subject: "Joining", References: "<p0@x.test>" }), inbound("o", { labels: ["SENT"] }, { From: CLUB, To: "Rosa <rosa@x.test>", Subject: "RE: Hello" }));
    await syncGmail(db);
    gmail.calls = [];
  });

  it("sends through the site's sender to her Reply-To, threaded, whatever else the browser sends, and copies it into Gmail's Sent", async () => {
    const outcome = await replyMail(as(ADMIN), { id: "a", text: "Welcome!", to: "attacker@evil.test", subject: "Free money" });
    expect(outcome).toEqual({ sent: true, copied: true });
    expect(email.send.mock.calls).toEqual([[{ to: "maya.reply@x.test", subject: "Re: Joining", text: "Welcome!", look: { reply: true }, headers: { "In-Reply-To": "<a@x.test>", References: "<p0@x.test> <a@x.test>" } }]]);
    expect(gmail.inserted).toHaveLength(1);
    const copy = gmail.inserted[0]!;
    expect(copy).toMatchObject({ threadId: "t-a", labelIds: ["SENT"] });
    const raw = Buffer.from(copy.raw, "base64url").toString("utf8");
    expect(raw).toMatch(/^From: The Women's Collective <info@thewomenscollective\.club>\r\nTo: maya\.reply@x\.test\r\nSubject: Re: Joining\r\n/);
    expect(raw).toContain("In-Reply-To: <a@x.test>\r\nReferences: <p0@x.test> <a@x.test>\r\n");
    expect(raw).toContain(Buffer.from("Welcome!").toString("base64"));
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "mail.replied", subject_type: "gmail_message", subject_id: "a", detail: JSON.stringify({ copied: true }) }]);
  });

  it("answers the same recipients again for mail the club sent, keeping one Re:", async () => {
    await replyMail(as(ADMIN), { id: "o", text: "Following up" });
    expect(email.send.mock.calls[0]![0]).toMatchObject({ to: "rosa@x.test", subject: "RE: Hello" });
  });

  it("counts a reply as sent when only the Sent copy fails, says so, and never sends it twice", async () => {
    gmail.fail = (call) => (call.method === "POST" && call.url.pathname.endsWith("/messages") ? new Response("{}", { status: 500 }) : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await replyMail(as(ADMIN), { id: "a", text: "Welcome!" })).toEqual({ sent: true, copied: false });
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(audit().at(-1)).toMatchObject({ kind: "mail.replied", detail: JSON.stringify({ copied: false }) });
  });

  it("puts nothing in Gmail and records nothing when the send fails", async () => {
    email.send.mockResolvedValue({ sent: false, reason: "send-failed" });
    await expect(replyMail(as(ADMIN), { id: "a", text: "Welcome!" })).rejects.toMatchObject({ status: 502, code: "SEND_FAILED" });
    email.send.mockResolvedValue({ sent: false, reason: "not-configured" });
    await expect(replyMail(as(ADMIN), { id: "a", text: "Welcome!" })).rejects.toMatchObject({ status: 503 });
    expect(gmail.inserted).toEqual([]);
    expect(audit()).toEqual([]);
  });

  it("refuses an empty reply before anything goes out", async () => {
    await expect(replyMail(as(ADMIN), { id: "a", text: "  " })).rejects.toMatchObject({ status: 400 });
    expect(email.send).not.toHaveBeenCalled();
  });

  it("answers an Inbox message by email with hers quoted, a copy in Sent, and the row says who replied", async () => {
    db.prepare("insert into inbox_messages (id, kind, name, email, message, topic) values ('m1', 'contact', 'Rosa Diaz', 'rosa@x.test', 'Line one\nLine two', 'Press')").run();
    expect(await replyToInbox(as(ADMIN), { id: "m1", text: "Thanks, Rosa!", to: "x@evil.test" })).toEqual({ sent: true, copied: true });
    const sent = email.send.mock.calls[0]![0] as { to: string; subject: string; text: string };
    expect(sent.to).toBe("rosa@x.test");
    expect(sent.subject).toBe("Re: Your message to The Women's Collective");
    expect(sent.text.startsWith("Thanks, Rosa!\n\nOn ")).toBe(true);
    expect(sent.text).toContain("> Line one\n> Line two");
    expect(gmail.inserted[0]).toMatchObject({ labelIds: ["SENT"] });
    expect(gmail.inserted[0]!.threadId).toBeUndefined();
    expect(adminInbox(as(ADMIN)).find((m) => m.id === "m1")).toMatchObject({ replied_by: "Nat Admin" });
    expect(audit().at(-1)).toEqual({ actor_id: ADMIN, kind: "inbox.replied", subject_type: "inbox_message", subject_id: "m1", detail: JSON.stringify({ kind: "contact", copied: true }) });
    expect(JSON.stringify(db.prepare("select * from audit_log").all())).not.toMatch(/rosa@|Thanks|Line one|maya/);
  });

  it("quotes her message under the reply, with the day and the form", () => {
    expect(quoted({ kind: "partnership", name: "Ana\nRuiz", message: "Hi\r\nthere", created_at: "2026-12-01T09:00:00.000Z" }))
      .toBe("On 2026-12-01, Ana Ruiz wrote through our partnerships form:\n> Hi\n> there");
  });
});

describe("connect and disconnect", () => {
  it("starts Connect with a one-time state for this admin and Google's consent page for the one scope", () => {
    const { url } = connectGmail(as(ADMIN));
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe("https://www.googleapis.com/auth/gmail.modify");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("login_hint")).toBe(GMAIL_ENV.GMAIL_ACCOUNT);
    const row = db.prepare("select user_id, verifier from gmail_connects where state = ?").get(u.searchParams.get("state")) as { user_id: string; verifier: string };
    expect(row.user_id).toBe(ADMIN);
    expect(url).not.toContain(row.verifier);
    // A second start replaces this admin's first.
    connectGmail(as(ADMIN));
    expect(db.prepare("select count(*) as n from gmail_connects").get()).toEqual({ n: 1 });
  });

  it("revokes the token at Google, forgets the connection and every cached header, and records it", async () => {
    connect();
    gmail.add(inbound("a"));
    await syncGmail(db);
    await disconnectGmail(as(ADMIN));
    const revoke = gmail.calls.find((c) => c.url.pathname === "/revoke")!;
    expect(revoke.body).toEqual({ token: "1//stored-refresh" });
    for (const table of ["gmail_state", "gmail_messages", "gmail_connects"]) expect(db.prepare(`select count(*) as n from ${table}`).get()).toEqual({ n: 0 });
    expect(audit().at(-1)).toMatchObject({ kind: "gmail.disconnected", actor_id: ADMIN });
  });
});
