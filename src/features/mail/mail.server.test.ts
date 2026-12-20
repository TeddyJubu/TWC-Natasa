// Admin Mail on Nataša's Gmail (design TWCN-17): admins only, off without the settings, only club mail ever comes back
// (list, search, open, actions, replies), the browser chooses only a reply's words, a reply goes out through the site's
// sender with a copy in Gmail's Sent, and each read or action is one audit_log row of ids. Google is a fake fetch here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { adminInbox } from "@/features/admin/admin.server";
import { DEFAULT_CLUB, sealToken } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
import {
  changeMail, composeMail, connectGmail, disconnectGmail, forwardMail, LIST_SIZE, MAIL_VIEWS, mailOverview, openMail, openThread, quoted, readMailAttachment, recipientsOf, replyMail,
  replyToInbox,
} from "./mail.server";
import { receiveMessage } from "@/features/contact/contact.server";
import { syncGmail } from "./sync.server";

const email = vi.hoisted(() => ({ send: vi.fn<(m: unknown) => Promise<{ sent: true; missed?: string[] } | { sent: false; reason: "not-configured" | "send-failed" }>>() }));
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
/** Reads the whole fake mailbox again after adding messages to an already-synced test. */
const resync = async () => {
  db.prepare("update gmail_state set history_id = null, club = null").run();
  await syncGmail(db);
};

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
    expect(await mailOverview(as(ADMIN), {})).toEqual({ account: GMAIL_ENV.GMAIL_ACCOUNT, club: DEFAULT_CLUB, senders: DEFAULT_CLUB, connected: false, syncedAt: null, error: null, messages: [], more: false, fetching: null,
      counts: Object.fromEntries(MAIL_VIEWS.map((v) => [v, { total: 0, unread: 0 }])) });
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

  it("asks Gmail within the view, so the hits are the view's", async () => {
    const asked = async (view: string) => {
      await mailOverview(as(ADMIN), { view, q: "membership" });
      return gmail.calls.at(-1)!.url.searchParams.get("q")!.split("} ")[1];
    };
    expect(await asked("inbox")).toBe(`in:inbox "membership"`);
    expect(await asked("archived")).toBe(`-in:inbox "membership"`);
    expect(await asked("all")).toBe(`"membership"`);
  });

  it("asks Gmail for every unread match, and up to 2,000 hits, so Unread and Oldest first order every match held", async () => {
    await mailOverview(as(ADMIN), { view: "inbox", q: "membership", unread: true, order: "oldest" });
    const list = gmail.calls.at(-1)!.url;
    expect(list.searchParams.get("q")!.split("} ")[1]).toBe(`in:inbox is:unread "membership"`);
    expect(list.searchParams.get("maxResults")).toBe("500");
  });
});

describe("lists from the cache", () => {
  beforeEach(async () => {
    connect();
    gmail.add(inbound("new"), inbound("filed", { labels: [] }), inbound("junk", { labels: ["SPAM"] }), inbound("bin", { labels: ["TRASH"] }));
    await syncGmail(db);
    gmail.calls = [];
  });

  it("shows the inbox by default, each mailbox on asking, Spam and Trash only in their own, without asking Google", async () => {
    const view = await mailOverview(as(ADMIN), {});
    expect(view).toMatchObject({ connected: true, error: null, more: false });
    expect(view.syncedAt).toMatch(/^\d{4}-/);
    expect(view.messages).toEqual([{
      id: "new", threadId: "t-new", threadCount: 1, from: "Maya Chen <maya@x.test>", to: CLUB, subject: "About new", at: new Date(1_765_000_000_003).toISOString(),
      unread: true, inbox: true, sent: false, starred: false, spam: false, trash: false, attachments: false,
    }]);
    expect(ids((await mailOverview(as(ADMIN), { view: "archived" })).messages)).toEqual(["filed"]);
    expect(ids((await mailOverview(as(ADMIN), { view: "all" })).messages).sort()).toEqual(["filed", "new"]);
    expect(ids((await mailOverview(as(ADMIN), { view: "spam" })).messages)).toEqual(["junk"]);
    expect(ids((await mailOverview(as(ADMIN), { view: "trash" })).messages)).toEqual(["bin"]);
    expect(view.counts).toEqual({ inbox: { total: 1, unread: 1 }, starred: { total: 0, unread: 0 }, sent: { total: 0, unread: 0 }, archived: { total: 1, unread: 0 }, all: { total: 2, unread: 1 }, spam: { total: 1, unread: 0 }, trash: { total: 1, unread: 0 } });
    expect(gmail.calls).toEqual([]);
    await expect(mailOverview(as(ADMIN), { view: "drafts" })).rejects.toMatchObject({ status: 400 });
    await expect(mailOverview(as(ADMIN), { order: "sideways" })).rejects.toMatchObject({ status: 400 });
    await expect(mailOverview(as(ADMIN), { unread: "yes" })).rejects.toMatchObject({ status: 400 });
  });

  it("lists one row per conversation with its size, unread only on asking, newest or oldest first", async () => {
    const insert = db.prepare("insert into gmail_messages (id, thread_id, internal_date, subject, unread, inbox, sent, spam, trash, attachments, starred) values (?, ?, ?, ?, ?, ?, 0, 0, ?, 0, ?)");
    insert.run("x1", "tx", 10, "First", 0, 1, 0, 0);
    insert.run("x2", "tx", 20, "Re: First", 1, 1, 0, 1);
    insert.run("x3", "tx", 30, "Re: First", 0, 1, 1, 0);
    insert.run("y1", "ty", 15, "Other", 0, 1, 0, 0);
    const list = async (f: object) => (await mailOverview(as(ADMIN), { threads: true, ...f })).messages.map((m) => `${m.id}:${m.threadCount}`);
    expect(await list({})).toEqual(["new:1", "x2:2", "y1:1"]);
    expect(await list({ order: "oldest" })).toEqual(["y1:1", "x2:2", "new:1"]);
    expect(await list({ unread: true })).toEqual(["new:1", "x2:2"]);
    expect(await list({ view: "starred" })).toEqual(["x2:2"]);
    expect(await list({ view: "trash" })).toEqual(["bin:1", "x3:1"]);
    expect((await mailOverview(as(ADMIN), { unread: true })).messages.map((m) => m.id)).toEqual(["new", "x2"]);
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
    expect(email.send.mock.calls).toEqual([[{ to: "maya.reply@x.test", subject: "Re: Joining", text: "Welcome!", look: { reply: true }, headers: { "In-Reply-To": "<a@x.test>", References: "<p0@x.test> <a@x.test>" }, from: { address: CLUB, name: "The Women's Collective" } }]]);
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

  it("answers an offer to host with its answers quoted, though she wrote nothing more, and files it as one", async () => {
    db.prepare(`insert into inbox_messages (id, kind, name, email, business, constellation, event_type, guests, message)
      values ('h1', 'event_host', 'Ana Ruiz', 'ana@x.test', 'Ruiz Bakery', 'North Brooklyn', 'Happy hour', '25', '')`).run();
    expect(await replyToInbox(as(ADMIN), { id: "h1", text: "We'd love to!" })).toEqual({ sent: true, copied: true });
    const sent = email.send.mock.calls[0]![0] as { to: string; subject: string; text: string };
    expect([sent.to, sent.subject]).toEqual(["ana@x.test", "Re: Your offer to host an event"]);
    expect(sent.text).toMatch(/Ana Ruiz wrote through our host an event form:\n> Constellation: North Brooklyn\n> Venue or business: Ruiz Bakery\n> How many guests fit: 25\n> Would like to host: Happy hour$/);
    expect(audit().at(-1)).toMatchObject({ kind: "inbox.replied", detail: JSON.stringify({ kind: "event_host", copied: true }) });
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

  it("answers a partner's inquiry as the form stored it, at the address she gave, quoting what she was interested in", async () => {
    receiveMessage({ db, actor: null }, "partnership", { name: "Ana Ruiz", email: "ana@x.test", business: "", interest: "Funding a membership", message: "One seat, please.", consent: true });
    const { id } = adminInbox(as(ADMIN)).find((m) => m.kind === "partnership")!;
    expect(await replyToInbox(as(ADMIN), { id, text: "Thanks, Ana!" })).toEqual({ sent: true, copied: true });
    const sent = email.send.mock.calls[0]![0] as { to: string; subject: string; text: string };
    expect([sent.to, sent.subject]).toEqual(["ana@x.test", "Re: Your partnership inquiry"]);
    expect(sent.text).toContain("wrote through our partnerships form:\n> Interested in: Funding a membership\n> \n> One seat, please.");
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

describe("conversations, Star, Trash and Spam", () => {
  beforeEach(async () => {
    connect();
    gmail.add(
      inbound("q1", { threadId: "tq", date: 1_765_000_000_100 }),
      { ...inbound("q2", { threadId: "tq", date: 1_765_000_000_200 }), headers: { From: "Club <info@thewomenscollective.club>", To: "maya@x.test", Subject: "Re: About q1", "Message-ID": "<q2@x.test>" } },
      inbound("qp", { threadId: "tq", date: 1_765_000_000_250 }, { To: "club.owner@gmail.test", Subject: "Fwd to me" }),
      inbound("q3", { threadId: "tq", date: 1_765_000_000_300, labels: ["INBOX", "UNREAD", "DRAFT"] }),
      inbound("q4", { threadId: "tq", date: 1_765_000_000_400 }, { Cc: "rosa@x.test, hello@thewomenscollective.club" }),
    );
    await syncGmail(db);
    gmail.calls = [];
  });

  it("opens a conversation's club messages oldest first, never a personal one or a draft, and marks them read", async () => {
    const thread = await openThread(as(ADMIN), { id: "q4" });
    expect(thread.messages.map((m) => m.id)).toEqual(["q1", "q2", "q4"]);
    expect(thread.messages.map((m) => m.text)).toEqual(["Hello from q1", "Hello from q2", "Hello from q4"]);
    expect(thread.messages.every((m) => !m.unread)).toBe(true);
    expect(gmail.messages.get("q1")!.labels).not.toContain("UNREAD");
    expect(gmail.messages.get("qp")!.labels).toContain("UNREAD");
    expect(thread.messages.at(-1)!.replyAllCc).toEqual(["rosa@x.test"]);
    // Only the messages the site holds are asked for: never the personal one or the draft in the same thread.
    expect(gmail.api().filter((c) => c.startsWith("GET"))).toEqual(["GET /messages/q1", "GET /messages/q2", "GET /messages/q4"]);
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "mail.opened", subject_type: "gmail_message", subject_id: "q4", detail: JSON.stringify({ thread: 3 }) }]);
    await expect(openThread(as(ADMIN), { id: "qp" })).rejects.toMatchObject({ status: 404 });
    await expect(openThread(as(MEMBER), { id: "q4" })).rejects.toMatchObject({ status: 403 });
  });

  it("never brings back a message of the conversation the site no longer holds (erased with an account)", async () => {
    db.prepare("delete from gmail_messages where id = 'q1'").run();
    const thread = await openThread(as(ADMIN), { id: "q4" });
    expect(thread.messages.map((m) => m.id)).toEqual(["q2", "q4"]);
    expect(db.prepare("select count(*) as n from gmail_messages where id = 'q1'").get()).toEqual({ n: 0 });
    expect(gmail.api()).not.toContain("GET /messages/q1");
  });

  it("leaves out, unread and unopened, a message of the conversation Gmail has moved to Spam since the last sync", async () => {
    gmail.messages.get("q1")!.labels = ["SPAM", "UNREAD"];
    const thread = await openThread(as(ADMIN), { id: "q4" });
    expect(thread.messages.map((m) => m.id)).toEqual(["q2", "q4"]);
    expect(gmail.messages.get("q1")!.labels).toContain("UNREAD");
    expect(db.prepare("select spam, unread from gmail_messages where id = 'q1'").get()).toEqual({ spam: 1, unread: 1 });
  });

  it("opens a conversation without marking it read or cutting its text when asked (Eve's read)", async () => {
    const long = "a\n\"bcdef\" ".repeat(11_000);
    gmail.add(inbound("ql", { threadId: "tq", date: 1_765_000_000_500, body: { mimeType: "text/plain", text: long } }));
    await resync();
    const thread = await openThread(as(ADMIN), { id: "q4" }, { markRead: false, wholeText: true });
    expect(thread.messages.every((m) => m.unread)).toBe(true);
    expect(gmail.messages.get("q1")!.labels).toContain("UNREAD");
    expect(gmail.api().some((c) => c.includes("/modify"))).toBe(false);
    expect(thread.messages.at(-1)!.text).toBe(long);
  });

  it("reads a message in Spam or Trash without marking it read when asked, and says which box it is in", async () => {
    gmail.add(inbound("qs", { labels: ["SPAM", "UNREAD"] }), inbound("qb", { labels: ["TRASH", "UNREAD"] }));
    await resync();
    const spam = await openMail(as(ADMIN), { id: "qs" }, { markRead: false, wholeText: true, allowBin: true });
    expect(spam).toMatchObject({ id: "qs", spam: true, trash: false, unread: true, text: "Hello from qs" });
    expect(gmail.messages.get("qs")!.labels).toEqual(["SPAM", "UNREAD"]);
    const trash = await openMail(as(ADMIN), { id: "qb" }, { markRead: false, wholeText: true, allowBin: true });
    expect(trash).toMatchObject({ id: "qb", spam: false, trash: true, unread: true });
    expect(gmail.api().some((c) => c.includes("/modify"))).toBe(false);
    // Without allowBin, as the Mail tab's own open, Spam and Trash are still out of reach.
    await expect(openMail(as(ADMIN), { id: "qs" })).rejects.toMatchObject({ status: 404 });
  });

  it("stars a conversation's row in the list when any of its messages is starred, as the reading pane does", async () => {
    await changeMail(as(ADMIN), { id: "q1", action: "star" });
    const row = (await mailOverview(as(ADMIN), { view: "all", threads: true })).messages.find((m) => m.threadId === "tq")!;
    expect([row.id, row.starred]).toEqual(["q4", true]);
  });

  it("stars, trashes, restores and reports spam in Gmail, for one message or the whole conversation, each recorded", async () => {
    await changeMail(as(ADMIN), { id: "q4", action: "star" });
    expect(gmail.messages.get("q4")!.labels).toContain("STARRED");
    expect((await mailOverview(as(ADMIN), { view: "starred" })).messages.map((m) => m.id)).toEqual(["q4"]);
    await changeMail(as(ADMIN), { id: "q4", action: "trash", thread: true });
    expect(["q1", "q2", "q4"].map((id) => gmail.messages.get(id)!.labels.includes("TRASH"))).toEqual([true, true, true]);
    expect(gmail.messages.get("qp")!.labels).not.toContain("TRASH");
    expect((await mailOverview(as(ADMIN), { view: "trash", threads: true })).messages.map((m) => [m.id, m.threadCount])).toEqual([["q4", 3]]);
    // In Trash, only moving it out (or reading) is offered; filing it in place is refused.
    await expect(changeMail(as(ADMIN), { id: "q4", action: "archive" })).rejects.toMatchObject({ status: 404 });
    await changeMail(as(ADMIN), { id: "q4", action: "untrash", thread: true });
    expect((await mailOverview(as(ADMIN), { view: "trash" })).messages).toEqual([]);
    await changeMail(as(ADMIN), { id: "q1", action: "spam" });
    expect(gmail.messages.get("q1")!.labels).toEqual(expect.arrayContaining(["SPAM"]));
    expect(gmail.messages.get("q1")!.labels).not.toContain("INBOX");
    await changeMail(as(ADMIN), { id: "q1", action: "notspam" });
    expect(gmail.messages.get("q1")!.labels).toEqual(expect.arrayContaining(["INBOX"]));
    expect(gmail.api().some((c) => c.includes("delete"))).toBe(false);
    expect(audit().map((r) => [r.kind, r.detail])).toEqual([
      ["mail.starred", "{}"], ["mail.trashed", JSON.stringify({ thread: 3 })], ["mail.untrashed", JSON.stringify({ thread: 3 })],
      ["mail.marked_spam", "{}"], ["mail.unmarked_spam", "{}"],
    ]);
    await expect(changeMail(as(ADMIN), { id: "q1", action: "delete" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("Reply all, a new message and a forward", () => {
  beforeEach(async () => {
    connect();
    gmail.add(inbound("a", {
      body: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", text: "See the plan" }, { mimeType: "application/pdf", filename: "plan.pdf", attachment: "%PDF-1" }] },
    }, { Cc: "rosa@x.test, Info@thewomenscollective.club, club.owner@gmail.test", "Content-Type": "multipart/mixed; boundary=x" }));
    await syncGmail(db);
  });

  it("Reply all copies everyone else it was between, never the club's own addresses", async () => {
    await replyMail(as(ADMIN), { id: "a", text: "Thanks all", all: true });
    expect(email.send).toHaveBeenCalledTimes(1);
    expect(email.send.mock.calls[0]![0]).toMatchObject({ to: "maya@x.test", cc: ["rosa@x.test"], subject: "Re: About a" });
    expect(Buffer.from(gmail.inserted[0]!.raw, "base64url").toString("utf8")).toContain("Cc: rosa@x.test\r\n");
    expect(audit().at(-1)).toMatchObject({ kind: "mail.replied", detail: JSON.stringify({ copied: true, all: true }) });
  });

  it("sends a new message as the club to the addresses typed, with a copy in Sent, and records only how many", async () => {
    expect(await composeMail(as(ADMIN), { to: "lena@x.test, <Mo@Y.test>; lena@x.test", cc: "kit@z.test", subject: "  Hello\nthere ", text: "Welcome" })).toEqual({ sent: true, copied: true });
    expect(email.send.mock.calls[0]![0]).toEqual({ to: "lena@x.test", moreTo: ["mo@y.test"], cc: ["kit@z.test"], subject: "Hello there", text: "Welcome", look: { reply: true }, from: { address: CLUB, name: "The Women's Collective" } });
    const raw = Buffer.from(gmail.inserted[0]!.raw, "base64url").toString("utf8");
    expect(raw).toMatch(/^From: The Women's Collective <info@thewomenscollective\.club>\r\nTo: lena@x\.test, mo@y\.test\r\nCc: kit@z\.test\r\nSubject: Hello there\r\n/);
    expect(gmail.inserted[0]!.threadId).toBeUndefined();
    expect(audit()).toEqual([{ actor_id: ADMIN, kind: "mail.composed", subject_type: null, subject_id: null, detail: JSON.stringify({ copied: true, recipients: 3 }) }]);
    await expect(composeMail(as(ADMIN), { to: "", subject: "x", text: "y" })).rejects.toMatchObject({ status: 400 });
    await expect(composeMail(as(ADMIN), { to: "not an address", subject: "x", text: "y" })).rejects.toMatchObject({ status: 400 });
    await expect(composeMail(as(ADMIN), { to: Array.from({ length: 51 }, (_, i) => `p${i}@x.test`).join(","), subject: "x", text: "y" })).rejects.toMatchObject({ status: 400 });
    await expect(composeMail(as(MEMBER), { to: "lena@x.test", subject: "x", text: "y" })).rejects.toMatchObject({ status: 403 });
    expect(email.send).toHaveBeenCalledTimes(1);
  });

  it("forwards a club message with the admin's words, the original and its attachment, in its thread, a copy in Sent", async () => {
    expect(await forwardMail(as(ADMIN), { id: "a", to: "lena@x.test", text: "FYI" })).toEqual({ sent: true, copied: true, attachments: 1 });
    const sent = email.send.mock.calls[0]![0] as { to: string; subject: string; text: string; attachments: { filename: string; type: string; content: string }[] };
    expect(sent).toMatchObject({ to: "lena@x.test", subject: "Fwd: About a" });
    expect(sent.text).toMatch(/^FYI\n\n---------- Forwarded message ---------\nFrom: Maya Chen <maya@x\.test>\n/);
    expect(sent.text).toContain("See the plan");
    expect(sent.attachments).toEqual([{ filename: "plan.pdf", type: "application/pdf", content: Buffer.from("%PDF-1").toString("base64") }]);
    const raw = Buffer.from(gmail.inserted[0]!.raw, "base64url").toString("utf8");
    expect(raw).toContain('Content-Disposition: attachment; filename="plan.pdf"');
    expect(gmail.inserted[0]!.threadId).toBe("t-a");
    expect(audit().at(-1)).toMatchObject({ kind: "mail.forwarded", subject_id: "a", detail: JSON.stringify({ copied: true, recipients: 1, attachments: 1 }) });
  });

  it("puts the forward's Sent copy in the original's conversation with its threading headers", async () => {
    await forwardMail(as(ADMIN), { id: "a", to: "lena@x.test" });
    const raw = Buffer.from(gmail.inserted[0]!.raw, "base64url").toString("utf8");
    expect(raw).toContain("In-Reply-To: <a@x.test>\r\nReferences: <a@x.test>\r\n");
    expect(email.send.mock.calls[0]![0]).toMatchObject({ headers: { "In-Reply-To": "<a@x.test>", References: "<a@x.test>" } });
  });

  it("says which addresses a send never reached, and refuses as unsent when it reached none, with no copy", async () => {
    email.send.mockResolvedValue({ sent: true, missed: ["rosa@x.test"] });
    expect(await composeMail(as(ADMIN), { to: "lena@x.test", cc: "Rosa@x.test", subject: "Hi", text: "Welcome" })).toEqual({ sent: true, copied: true, missed: ["rosa@x.test"] });
    expect(audit().at(-1)).toMatchObject({ kind: "mail.composed", detail: JSON.stringify({ copied: true, missed: 1, recipients: 2 }) });
    expect(gmail.inserted).toHaveLength(1);
    email.send.mockResolvedValue({ sent: true, missed: ["maya@x.test"] });
    await expect(replyMail(as(ADMIN), { id: "a", text: "Hi" })).rejects.toMatchObject({ status: 502, code: "UNDELIVERED" });
    email.send.mockResolvedValue({ sent: true, missed: ["lena@x.test"] });
    await expect(forwardMail(as(ADMIN), { id: "a", to: "LENA@x.test" })).rejects.toMatchObject({ status: 502, code: "UNDELIVERED" });
    expect(gmail.inserted).toHaveLength(1);
  });

  it("counts a new message or forward as sent when only the copy fails, and never sends it twice", async () => {
    gmail.fail = (call) => (call.method === "POST" && call.url.pathname.endsWith("/messages") ? new Response("{}", { status: 500 }) : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await composeMail(as(ADMIN), { to: "lena@x.test", subject: "Hi", text: "Welcome" })).toEqual({ sent: true, copied: false });
    expect(await forwardMail(as(ADMIN), { id: "a", to: "lena@x.test", text: "" })).toEqual({ sent: true, copied: false, attachments: 1 });
    expect(email.send).toHaveBeenCalledTimes(2);
  });

  it("refuses to forward more than it can carry, before anything goes out", async () => {
    gmail.messages.get("a")!.body = { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", text: "Big" }, { mimeType: "application/zip", filename: "big.zip", attachment: "x".repeat(11 * 1024 * 1024) }] };
    await expect(forwardMail(as(ADMIN), { id: "a", to: "lena@x.test", text: "" })).rejects.toMatchObject({ status: 413 });
    expect(email.send).not.toHaveBeenCalled();
  });

  it("reads typed addresses one way: commas, semicolons or spaces, angle brackets off, lower case, none twice", () => {
    expect(recipientsOf("A@x.test; b@y.test  <c@z.test>,a@x.test", "to")).toEqual(["a@x.test", "b@y.test", "c@z.test"]);
    expect(recipientsOf(undefined, "cc")).toEqual([]);
    expect(() => recipientsOf("Maya <maya@x.test>", "to")).toThrow(/isn’t an email address/);
  });
});

describe("reading an attachment's text", () => {
  const withFiles = (id: string): FakeMessage => ({
    id, labels: ["INBOX"], headers: { From: "maya@x.test", To: "info@thewomenscollective.club", Subject: "Files", "Content-Type": "multipart/mixed; boundary=x" },
    body: { mimeType: "multipart/mixed", parts: [
      { mimeType: "text/plain", text: "See attached" },
      { mimeType: "text/csv", filename: "list.csv", attachment: "name,age\nMaya,30\n" },
      { mimeType: "text/html", filename: "note.html", attachment: "<p>Hi <b>you</b></p><script>alert(1)</script>" },
      { mimeType: "application/json", filename: "facts.json", attachment: "{\"ok\":true}" },
      { mimeType: "text/calendar", filename: "invite.ics", attachment: "BEGIN:VCALENDAR\nEND:VCALENDAR" },
      { mimeType: "text/markdown", filename: "notes.md", attachment: "# Hello" },
      { mimeType: "application/pdf", filename: "plan.pdf", attachment: "%PDF-1.7" },
      { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", filename: "letter.docx", attachment: "PK-doc" },
    ] },
  });

  beforeEach(async () => {
    connect();
    gmail.add(withFiles("files"));
    await syncGmail(db);
  });

  it("gives plain-text types as text, HTML as text, with a same-origin download link", async () => {
    const csv = await readMailAttachment(as(ADMIN), { id: "files", part: "1" });
    expect(csv).toMatchObject({ id: "files", part: "1", name: "list.csv", text: "name,age\nMaya,30\n", link: "/api/gmail/attachment/files/1" });
    const html = await readMailAttachment(as(ADMIN), { id: "files", part: "2" });
    expect(html).toMatchObject({ name: "note.html", text: "Hi you", link: "/api/gmail/attachment/files/2" });
    expect(html.text).not.toMatch(/<|script|alert/);
    expect(await readMailAttachment(as(ADMIN), { id: "files", part: "3" })).toMatchObject({ text: "{\"ok\":true}" });
    expect(await readMailAttachment(as(ADMIN), { id: "files", part: "4" })).toMatchObject({ text: "BEGIN:VCALENDAR\nEND:VCALENDAR" });
    expect(await readMailAttachment(as(ADMIN), { id: "files", part: "5" })).toMatchObject({ text: "# Hello" });
    expect(audit().filter((r) => r.kind === "mail.attachment_downloaded")).toHaveLength(5);
  });

  it("returns a PDF or Office file's link and says its text can't be read, and refuses Spam", async () => {
    const pdf = await readMailAttachment(as(ADMIN), { id: "files", part: "6" });
    expect(pdf).toMatchObject({ name: "plan.pdf", text: null, link: "/api/gmail/attachment/files/6" });
    expect(pdf.note).toContain("can’t be read here");
    const docx = await readMailAttachment(as(ADMIN), { id: "files", part: "7" });
    expect(docx).toMatchObject({ name: "letter.docx", text: null });
    expect(docx.note).toContain("Office files");
    db.prepare("update gmail_messages set spam = 1 where id = 'files'").run();
    await expect(readMailAttachment(as(ADMIN), { id: "files", part: "1" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("the constellation addresses (TWCN-25)", () => {
  const NB = "northbrooklyn@thewomenscollective.club";
  const QUEENS = "queens@thewomenscollective.club";
  const NB_NAME = "The Women's Collective — North Brooklyn";
  const sentFrom = () => (email.send.mock.calls.at(-1)![0] as { from?: unknown }).from;
  const copyHead = () => Buffer.from(gmail.inserted.at(-1)!.raw, "base64url").toString("utf8").split("\r\n\r\n")[0]!;
  const metadataReads = (id: string) => gmail.calls.filter((c) => c.url.pathname.endsWith(`/messages/${id}`) && c.url.searchParams.get("format") === "metadata").length;

  beforeEach(async () => {
    vi.stubEnv("CLUB_ADDRESSES", `${CLUB},support@thewomenscollective.club,hello@thewomenscollective.club,${NB},${QUEENS}`);
    connect();
    gmail.add(
      inbound("nb", {}, { To: `North Brooklyn <${NB}>` }),
      inbound("qcc", {}, { To: "rosa@x.test", Cc: `Queens <${QUEENS.toUpperCase()}>` }),
      inbound("both", {}, { To: CLUB, Cc: NB }),
      inbound("bcc", {}, { To: "undisclosed-recipients:;", "Delivered-To": "club.owner@gmail.test", "X-Forwarded-To": QUEENS }),
      inbound("sentnb", { labels: ["SENT"] }, { From: `${NB_NAME} <${NB}>`, To: "Lena <lena@x.test>" }),
      inbound("plain"),
      inbound("spoof", {}, { From: `"${QUEENS}" <spoof@x.test>` }),
    );
    await syncGmail(db);
    gmail.calls = [];
  });

  it("replies From the club address the message came to, under that address's name, and never one the browser names", async () => {
    await replyMail(as(ADMIN), { id: "nb", text: "Welcome!", from: CLUB });
    expect(sentFrom()).toEqual({ address: NB, name: NB_NAME });
    expect(copyHead()).toMatch(new RegExp(`^From: =\\?UTF-8\\?B\\?${Buffer.from(NB_NAME).toString("base64").replace(/[+/=]/g, "\\$&")}\\?= <${NB}>\\r\\n`));
    expect(copyHead()).toMatch(/\r\nMessage-ID: <[\w-]+@thewomenscollective\.club>/);
    // A Cc'd club address counts as much as To, in any case; with two, To's comes first.
    await replyMail(as(ADMIN), { id: "qcc", text: "Hi" });
    expect(sentFrom()).toEqual({ address: QUEENS, name: "The Women's Collective — Western Queens" });
    await replyMail(as(ADMIN), { id: "both", text: "Hi" });
    expect(sentFrom()).toEqual({ address: CLUB, name: "The Women's Collective" });
    // Mail the club sent is answered from the address it went out from.
    await replyMail(as(ADMIN), { id: "sentnb", text: "Following up" });
    expect(email.send.mock.calls.at(-1)![0]).toMatchObject({ to: "lena@x.test", from: { address: NB, name: NB_NAME } });
    // None of those asked Gmail for headers: To, Cc and From are in the cache.
    expect(gmail.calls.filter((c) => c.url.searchParams.get("format") === "metadata")).toEqual([]);
  });

  it("reads the forwarding's headers from Gmail only when To and Cc name no club address, and falls back to EMAIL_FROM", async () => {
    await replyMail(as(ADMIN), { id: "bcc", text: "Hi" });
    expect(sentFrom()).toEqual({ address: QUEENS, name: "The Women's Collective — Western Queens" });
    expect(metadataReads("bcc")).toBe(1);
    // Gmail can't be asked: the reply still goes, from EMAIL_FROM.
    gmail.fail = (call) => (call.url.searchParams.get("format") === "metadata" ? new Response("{}", { status: 500 }) : null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await replyMail(as(ADMIN), { id: "bcc", text: "Hi again" })).toEqual({ sent: true, copied: true });
    expect(sentFrom()).toEqual({ address: CLUB, name: "The Women's Collective" });
  });

  it("sends a new message From the address chosen, EMAIL_FROM by default, and refuses any address outside the list", async () => {
    await composeMail(as(ADMIN), { from: NB.toUpperCase(), to: "lena@x.test", subject: "Hello", text: "Welcome" });
    expect(sentFrom()).toEqual({ address: NB, name: NB_NAME });
    expect(copyHead()).toContain(` <${NB}>\r\nTo: lena@x.test\r\n`);
    await composeMail(as(ADMIN), { to: "lena@x.test", subject: "Hello", text: "Welcome" });
    expect(sentFrom()).toEqual({ address: CLUB, name: "The Women's Collective" });
    const sent = email.send.mock.calls.length;
    for (const from of ["boss@evil.test", "uptown@thewomenscollective.club", `${CLUB}.evil.test`, `Club <${NB}>`, { address: NB }, ["x"]]) {
      await expect(composeMail(as(ADMIN), { from, to: "lena@x.test", subject: "Hello", text: "Welcome" })).rejects.toMatchObject({ status: 400 });
    }
    expect(email.send).toHaveBeenCalledTimes(sent);
    expect(gmail.inserted).toHaveLength(2);
  });

  it("the reader's reply and forward From is the address the send uses, the cache's before Gmail's whole headers", async () => {
    // The cache keeps 4,000 characters of To: North Brooklyn, at the end of a long one, is only in Gmail's copy.
    const many = Array.from({ length: 220 }, (_, n) => `person${n}@lists.test`).join(", ");
    gmail.add(inbound("group", {}, { To: `${many}, ${NB}`, Cc: QUEENS }));
    gmail.history = [{ messagesAdded: [{ message: { id: "group" } }] }];
    await syncGmail(db);
    const shown = await openMail(as(ADMIN), { id: "group" });
    expect(shown).toMatchObject({ club: NB, replyFrom: QUEENS });
    await forwardMail(as(ADMIN), { id: "group", to: "lena@x.test" });
    expect(sentFrom()).toMatchObject({ address: shown.replyFrom });
    await replyMail(as(ADMIN), { id: "group", text: "Hi" });
    expect(sentFrom()).toMatchObject({ address: shown.replyFrom });
  });

  it("forwards From the address the message came to", async () => {
    await forwardMail(as(ADMIN), { id: "nb", to: "lena@x.test", from: CLUB });
    expect(sentFrom()).toEqual({ address: NB, name: NB_NAME });
    await forwardMail(as(ADMIN), { id: "bcc", to: "lena@x.test" });
    expect(sentFrom()).toEqual({ address: QUEENS, name: "The Women's Collective — Western Queens" });
  });

  it("says in an opened message which club address it came to and what a reply goes out from", async () => {
    expect(await openMail(as(ADMIN), { id: "nb" })).toMatchObject({ club: NB, replyFrom: NB });
    expect(await openMail(as(ADMIN), { id: "bcc" })).toMatchObject({ club: QUEENS, replyFrom: QUEENS });
    expect(await openMail(as(ADMIN), { id: "sentnb" })).toMatchObject({ club: NB, replyFrom: NB });
    expect((await openThread(as(ADMIN), { id: "both" })).messages[0]).toMatchObject({ club: CLUB, replyFrom: CLUB });
  });

  it("narrows the list and its counts to one club address's mail, and refuses an address the club doesn't have", async () => {
    const all = await mailOverview(as(ADMIN), { view: "all" });
    expect(all.club).toEqual([CLUB, "support@thewomenscollective.club", "hello@thewomenscollective.club", NB, QUEENS]);
    expect(all.senders).toEqual(all.club);
    expect(ids(all.messages).sort()).toEqual(["bcc", "both", "nb", "plain", "qcc", "sentnb", "spoof"]);
    const nb = await mailOverview(as(ADMIN), { view: "all", address: NB });
    expect(ids(nb.messages).sort()).toEqual(["both", "nb", "sentnb"]);
    expect(nb.counts.all).toEqual({ total: 3, unread: 2 });
    expect(nb.counts.sent).toEqual({ total: 1, unread: 0 });
    expect(ids((await mailOverview(as(ADMIN), { view: "inbox", address: NB })).messages).sort()).toEqual(["both", "nb"]);
    expect(ids((await mailOverview(as(ADMIN), { view: "sent", address: NB })).messages)).toEqual(["sentnb"]);
    // Read as addresses, never as text: an address written as a display name doesn't count. The cache holds From, To
    // and Cc only, so mail naming the address only in a forwarding header ("bcc") shows under all addresses alone.
    expect(ids((await mailOverview(as(ADMIN), { view: "all", address: QUEENS })).messages)).toEqual(["qcc"]);
    // A search inside one address keeps both conditions.
    expect(ids((await mailOverview(as(ADMIN), { view: "all", address: NB, q: "about" })).messages).sort()).toEqual(["both", "nb", "sentnb"]);
    for (const address of ["uptown@thewomenscollective.club", "boss@evil.test", NB.toUpperCase(), 7]) {
      await expect(mailOverview(as(ADMIN), { view: "all", address })).rejects.toMatchObject({ status: 400 });
    }
  });
});
