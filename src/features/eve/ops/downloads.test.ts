// Files Eve hands back to the admin: a download card with the file's facts, read through the page's own function, and
// nothing of the file itself in what Eve is told or what is logged. Mail is a stand-in Gmail; the calendar a stand-in Cal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { forgetAccess, sealToken } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
import { clearCalCache } from "@/features/cal/cal.server";
import { DEMO_FORMS } from "@/features/forms/fixtures";
import { saveForm } from "@/features/forms/store";
import { gmailAttachmentRequest } from "@/features/mail/routes.server";
import { stopGmailSync, syncGmail } from "@/features/mail/sync.server";
import { eveCatalog, grantEve, listProposals, resetEveGrants, resetWriteLimits, signEveToken, TOOL_AUDIENCE, toolRequest } from "../eve.server";
import { DOWNLOAD_LIMIT, dismissDownload, listDownloads, OFFER_MS, resetDownloads } from "./downloads.server";

const SECRET = "s".repeat(40);
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-00000000000c";
/** Words only the file holds: none may reach Eve, a log line or the card's list. */
const ROW_SECRET = "PLANTED-ROW-7731";
const FILE_BYTES = "%PDF-1.7 attachment-bytes-5524";
const KEY = Buffer.from(GMAIL_ENV.GMAIL_TOKEN_KEY, "base64");

let db: DB;
let rsvps: Record<string, unknown>[];
let logged: string[];
const as = (id: string): Ctx => ({ db, actor: { id, email: `${id}@x.test` } });
/** Eve's own call, through /api/eve-tools, exactly as the service makes it. */
const offer = async (input: Record<string, unknown>, who = ADMIN) => {
  const text = JSON.stringify({ action: "read", operation: "offer_download", input });
  const response = await toolRequest(db, new Request("http://app.test/api/eve-tools", {
    method: "POST", body: text,
    headers: { authorization: `Bearer ${signEveToken(who, TOOL_AUDIENCE, SECRET)}`, "content-type": "application/json", "content-length": String(Buffer.byteLength(text)) },
  }));
  const raw = await response.text();
  return { status: response.status, raw, body: JSON.parse(raw) as { data?: Record<string, unknown>; error?: string } };
};
const session = (id: string) => {
  const now = new Date().toISOString();
  db.prepare("insert or replace into session (id, expiresAt, token, createdAt, updatedAt, userId, secondFactor) values (?, '2099-01-01T00:00:00.000Z', ?, ?, ?, ?, 1)").run(`s-${id}`, `t-${id}`, now, now, id);
  grantEve(id, `s-${id}`);
};

beforeEach(() => {
  vi.stubEnv("EVE_SHARED_SECRET", SECRET);
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const id of [ADMIN, OTHER, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
  for (const id of [ADMIN, OTHER]) db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
  db.prepare("insert into applications (id, email, full_name, answers, status) values ('00000000-0000-4000-8000-0000000000a1', 'pia@x.test', ?, ?, 'pending')")
    .run(`Pia ${ROW_SECRET}`, JSON.stringify({ about: ROW_SECRET }));
  for (const form of DEMO_FORMS) saveForm(db, form);
  db.prepare("insert into custom_form_responses (form_id, form_version, answers, email) values ('demo0001', 1, ?, null)").run(JSON.stringify({ name: ROW_SECRET }));
  resetEveGrants();
  resetWriteLimits();
  resetDownloads();
  clearCalCache();
  for (const id of [ADMIN, OTHER, MEMBER]) session(id);
  rsvps = [
    { uid: "r1", name: `Rosa ${ROW_SECRET}`, email: "rosa@x.test", status: "GOING", plusOnes: 1, note: ROW_SECRET, updatedAt: now },
    { uid: "r2", name: "Mo", email: "mo@x.test", status: "MAYBE", plusOnes: 0, note: "", updatedAt: now },
  ];
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL) => {
    const url = new URL(String(input));
    const ok = (data: unknown) => Response.json({ status: "success", data });
    if (url.pathname.endsWith("/e1/rsvps")) return ok(rsvps);
    if (url.pathname.endsWith("/e1")) {
      return ok({ uid: "e1", slug: "supper-club", title: "Supper club", description: null, category: "Supper", coverImageUrl: null, startTime: "2099-03-05T23:00:00.000Z", endTime: "2099-03-06T01:00:00.000Z",
        timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 1, maybeCount: 1, spotsLeft: 8, attendees: [], hidden: false });
    }
    return new Response("not found", { status: 404 });
  }));
  logged = [];
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")); });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a download card for a CSV the admin pages offer", () => {
  it("tells Eve the applications CSV's name, rows and columns, and none of its rows", async () => {
    const { status, raw, body } = await offer({ file: "applications" });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ ready: true, label: "The applications", name: expect.stringMatching(/^twc-applications-\d{4}-\d{2}-\d{2}\.csv$/), rows: 1, columns: 10 });
    expect(raw).not.toContain(ROW_SECRET);
    expect(raw).not.toContain("pia@x.test");
    // Her chat lists the card from the server, with what her browser asks the page's own function for.
    const [card] = listDownloads(as(ADMIN));
    expect(card).toMatchObject({ label: "The applications", rows: 1, columns: 10, request: { kind: "applications" } });
    expect(JSON.stringify(listDownloads(as(ADMIN)))).not.toContain(ROW_SECRET);
    expect(logged.join("\n")).not.toContain(ROW_SECRET);
  });

  it("counts the members CSV's rows, and a form's answers by the form's own name", async () => {
    expect((await offer({ file: "members" })).body.data).toMatchObject({ label: "The members", rows: 3, columns: 9 });
    const form = await offer({ file: "form_answers", form: "demo0001" });
    expect(form.body.data).toMatchObject({ label: expect.stringMatching(/^The answers to “.+”$/), name: expect.stringMatching(/^salon-rsvp-responses-/), rows: 1, columns: 7 });
    expect(form.raw).not.toContain(ROW_SECRET);
    expect(listDownloads(as(ADMIN)).map((d) => d.request)).toEqual([{ kind: "members" }, { kind: "form_answers", id: "demo0001" }]);
    expect((await offer({ file: "form_answers", form: "nope0000" })).status).toBe(400);
  });

  it("keeps the RSVP page's Show filter, and names the file as the page does", async () => {
    const all = await offer({ file: "rsvps", uid: "e1" });
    expect(all.body.data).toMatchObject({ label: "The RSVPs for “Supper club”", name: "supper-club-rsvps.csv", rows: 2, columns: 6 });
    const going = await offer({ file: "rsvps", uid: "e1", status: "MAYBE" });
    expect(going.body.data).toMatchObject({ label: "The RSVPs for “Supper club”, Maybe only", rows: 1 });
    for (const { raw } of [all, going]) {
      expect(raw).not.toContain(ROW_SECRET);
      expect(raw).not.toContain("rosa@x.test");
    }
    expect(listDownloads(as(ADMIN))[1]!.request).toEqual({ kind: "rsvps", uid: "e1", slug: "supper-club", status: "MAYBE" });
    // As the page's Download is off with nothing shown, no card is made for nothing.
    rsvps = [];
    clearCalCache();
    expect(await offer({ file: "rsvps", uid: "e1" })).toMatchObject({ status: 404, body: { error: "Supper club has no RSVPs to download." } });
    expect((await offer({ file: "rsvps", uid: "e1", status: "maybe" })).status).toBe(400);
  });
});

describe("a download card for a mail attachment", () => {
  let gmail: FakeGmail;
  const withFile = (id: string, to: string): FakeMessage => ({
    id, labels: ["INBOX"], headers: { From: "maya@x.test", To: to, Subject: "CV", "Content-Type": "multipart/mixed; boundary=x" },
    body: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", text: "attached" }, { mimeType: "application/pdf", filename: "cv.pdf", attachment: FILE_BYTES }] },
  });
  beforeEach(async () => {
    for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
    forgetAccess();
    gmail = new FakeGmail().install();
    db.prepare("insert into gmail_state (id, account, token, connected_at) values (1, ?, ?, ?)").run(GMAIL_ENV.GMAIL_ACCOUNT, sealToken("1//stored", KEY), new Date().toISOString());
    gmail.add(withFile("club", "info@thewomenscollective.club"), withFile("personal", "club.owner@gmail.test"));
    await syncGmail(db);
  });
  afterEach(() => stopGmailSync());

  it("tells Eve its name and size, never its bytes or a link that opens it, and records nothing until she downloads it", async () => {
    const before = gmail.calls.length;
    const { status, raw, body } = await offer({ file: "mail_attachment", message: "club", part: "1" });
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ ready: true, label: "The attachment “cv.pdf”", name: "cv.pdf", size: FILE_BYTES.length });
    expect(raw).not.toContain(FILE_BYTES);
    expect(raw).not.toContain("/api/gmail/attachment");
    // The message's list of attachments was read; the attachment itself never was.
    expect(gmail.calls.slice(before).some((c) => c.url.pathname.includes("/attachments/"))).toBe(false);
    expect(db.prepare("select count(*) as n from audit_log where kind = 'mail.attachment_downloaded'").get()).toEqual({ n: 0 });
    expect(listDownloads(as(ADMIN))[0]!.request).toEqual({ kind: "mail_attachment", message: "club", part: "1" });
    // Her Download is the Mail page's own route, which records it as the page's download does.
    expect((await gmailAttachmentRequest(db, as(ADMIN).actor, "club", "1")).status).toBe(200);
    expect(db.prepare("select count(*) as n from audit_log where kind = 'mail.attachment_downloaded'").get()).toEqual({ n: 1 });
    expect(logged.join("\n")).not.toContain(FILE_BYTES);
  });

  it("refuses what the route refuses: Spam, a part that isn't there, a personal message", async () => {
    expect((await offer({ file: "mail_attachment", message: "club", part: "7" })).status).toBe(404);
    expect((await offer({ file: "mail_attachment", message: "personal", part: "1" })).status).toBe(404);
    db.prepare("update gmail_messages set spam = 1 where id = 'club'").run();
    expect((await offer({ file: "mail_attachment", message: "club", part: "1" })).status).toBe(404);
    expect(listDownloads(as(ADMIN))).toEqual([]);
  });
});

describe("the download cards themselves", () => {
  it("are a read: listed even with writes off, and never a confirm card", async () => {
    expect(eveCatalog().find((op) => op.name === "offer_download")).toMatchObject({ kind: "read" });
    await offer({ file: "members" });
    expect(await listProposals(as(ADMIN))).toEqual([]);
  });

  it("are refused to a member, and each admin sees only her own", async () => {
    expect((await offer({ file: "members" }, MEMBER)).status).toBe(403);
    expect(() => listDownloads(as(MEMBER))).toThrow();
    await offer({ file: "members" });
    expect(listDownloads(as(OTHER))).toEqual([]);
    const [mine] = listDownloads(as(ADMIN));
    expect(() => dismissDownload(as(OTHER), mine!.id)).toThrow(/isn’t here/);
    expect(dismissDownload(as(ADMIN), mine!.id)).toEqual({ ok: true });
    expect(listDownloads(as(ADMIN))).toEqual([]);
    expect(() => dismissDownload(as(ADMIN), mine!.id)).toThrow(/isn’t here/);
  });

  it("go after an hour", async () => {
    await offer({ file: "members" });
    expect(listDownloads(as(ADMIN), Date.now() + OFFER_MS - 1_000)).toHaveLength(1);
    expect(listDownloads(as(ADMIN), Date.now() + OFFER_MS + 1_000)).toEqual([]);
  });

  it(`stop at ${DOWNLOAD_LIMIT} in ten minutes for one admin, saying when they open again`, async () => {
    for (let n = 0; n < DOWNLOAD_LIMIT; n++) expect((await offer({ file: "members" })).status).toBe(200);
    const over = await offer({ file: "members" });
    expect(over.status).toBe(429);
    expect(over.body.error).toMatch(new RegExp(`^That’s ${DOWNLOAD_LIMIT} downloads prepared in ten minutes, Eve’s limit\\. It opens again in about \\d+ minutes?\\.$`));
    // Another admin's own count is untouched; the cards she keeps are the newest ten.
    expect((await offer({ file: "members" }, OTHER)).status).toBe(200);
    expect(listDownloads(as(ADMIN))).toHaveLength(10);
  });
});
