// Admin Mail's GET routes (design TWCN-17 §2, §6): Connect Gmail's callback (one-time state, the starting admin only,
// the club's account only, the one scope only, the token kept encrypted) and an attachment of a club message only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appUrl } from "@/server/config";
import { openDb, type DB } from "@/server/db";
import { openToken, sealToken } from "@/server/gmail";
import { FakeGmail, GMAIL_ENV, type FakeMessage } from "@/test/fake-gmail";
import { connectGmail } from "./mail.server";
import { CONNECT_MS, gmailAttachmentRequest, gmailCallbackRequest } from "./routes.server";
import { gmailState, syncGmail } from "./sync.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const KEY = Buffer.from(GMAIL_ENV.GMAIL_TOKEN_KEY, "base64");
let db: DB;
let gmail: FakeGmail;
const actor = (id: string) => ({ id, email: `${id}@x.test` });

beforeEach(() => {
  db = openDb(":memory:");
  for (const id of [ADMIN, OTHER, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`).run(id, `${id}@x.test`, AT, AT);
  for (const id of [ADMIN, OTHER]) db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
  for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
  gmail = new FakeGmail().install();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const start = (by = ADMIN, now?: number) => new URL(connectGmail({ db, actor: actor(by) }, now).url).searchParams.get("state")!;
const back = (state: string, extra = "code=4%2Fcode-from-google") => new Request(`https://club.test/api/gmail/callback?state=${encodeURIComponent(state)}&${extra}`);
const outcome = (r: Response) => r.headers.get("location");
const revoked = () => gmail.calls.filter((c) => c.url.pathname === "/revoke").map((c) => (c.body as { token: string }).token);

describe("Connect Gmail's callback", () => {
  it("keeps the token encrypted for the starting admin and the club's account, records it, and says so", async () => {
    const state = start();
    const r = await gmailCallbackRequest(db, back(state), actor(ADMIN));
    expect(r.status).toBe(303);
    expect(outcome(r)).toBe("/admin/mail#gmail-connected");
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    const row = gmailState(db)!;
    expect(row).toMatchObject({ account: GMAIL_ENV.GMAIL_ACCOUNT, connected_by: ADMIN, history_id: null, sync_error: null });
    expect(row.token).not.toContain("refresh-from-google");
    expect(openToken(row.token, KEY)).toBe("1//refresh-from-google");
    expect(JSON.stringify(db.prepare("select * from gmail_state").all())).not.toContain("refresh-from-google");
    // The code was swapped with its PKCE verifier and the registered redirect.
    const swap = gmail.calls.find((c) => c.url.pathname === "/token")!.body as Record<string, string>;
    expect(swap).toMatchObject({ grant_type: "authorization_code", code: "4/code-from-google", redirect_uri: `${appUrl()}/api/gmail/callback` });
    expect(swap.code_verifier).toMatch(/^[\w-]{43,128}$/);
    expect(db.prepare("select kind, actor_id from audit_log where kind like 'gmail.%'").all().map((r) => ({ ...r }))).toEqual([{ kind: "gmail.connected", actor_id: ADMIN }]);
  });

  it("refuses a state used once already, and a state it never made, without asking Google", async () => {
    const state = start();
    expect(outcome(await gmailCallbackRequest(db, back(state), actor(ADMIN)))).toBe("/admin/mail#gmail-connected");
    const asked = gmail.calls.length;
    expect(outcome(await gmailCallbackRequest(db, back(state), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    expect(outcome(await gmailCallbackRequest(db, back("x".repeat(43)), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    expect(outcome(await gmailCallbackRequest(db, back("not a state!"), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    expect(outcome(await gmailCallbackRequest(db, new Request("https://club.test/api/gmail/callback?code=x"), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    expect(gmail.calls.length).toBe(asked);
  });

  it("refuses a state older than ten minutes", async () => {
    const state = start(ADMIN, Date.now() - CONNECT_MS - 1000);
    expect(outcome(await gmailCallbackRequest(db, back(state), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    expect(gmailState(db)).toBeUndefined();
  });

  it("refuses another admin's session, a member, a visitor, and burns the state so it can't be tried again", async () => {
    for (const who of [actor(OTHER), actor(MEMBER), null, { ...actor(ADMIN), unprovenAdmin: "second-factor" as const }]) {
      const state = start();
      expect(outcome(await gmailCallbackRequest(db, back(state), who))).toBe("/admin/mail#gmail-mismatch");
      expect(outcome(await gmailCallbackRequest(db, back(state), actor(ADMIN)))).toBe("/admin/mail#gmail-expired");
    }
    expect(gmail.calls).toEqual([]);
    expect(gmailState(db)).toBeUndefined();
  });

  it("says cancelled when she didn't allow it", async () => {
    expect(outcome(await gmailCallbackRequest(db, back(start(), "error=access_denied"), actor(ADMIN)))).toBe("/admin/mail#gmail-cancelled");
    expect(gmail.calls).toEqual([]);
  });

  it("revokes and refuses a grant from any account but the club's, or without the one scope", async () => {
    gmail.account = "someone.else@gmail.test";
    expect(outcome(await gmailCallbackRequest(db, back(start()), actor(ADMIN)))).toBe("/admin/mail#gmail-wrong-account");
    gmail.account = GMAIL_ENV.GMAIL_ACCOUNT;
    gmail.scope = "https://www.googleapis.com/auth/userinfo.email";
    expect(outcome(await gmailCallbackRequest(db, back(start()), actor(ADMIN)))).toBe("/admin/mail#gmail-scope");
    expect(revoked()).toEqual(["1//refresh-from-google", "1//refresh-from-google"]);
    expect(gmailState(db)).toBeUndefined();
  });

  it("says failed when Google refuses the code", async () => {
    gmail.tokenError = "invalid_grant";
    expect(outcome(await gmailCallbackRequest(db, back(start()), actor(ADMIN)))).toBe("/admin/mail#gmail-failed");
    expect(gmailState(db)).toBeUndefined();
  });

  it("is a 404 while the settings are off", async () => {
    vi.stubEnv("GMAIL_CLIENT_SECRET", "");
    expect((await gmailCallbackRequest(db, back("x".repeat(43)), actor(ADMIN))).status).toBe(404);
  });
});

describe("attachments", () => {
  const withFile = (id: string, to: string): FakeMessage => ({
    id, labels: ["INBOX"], headers: { From: "maya@x.test", To: to, Subject: "CV", "Content-Type": "multipart/mixed; boundary=x" },
    body: { mimeType: "multipart/mixed", parts: [{ mimeType: "text/plain", text: "attached" }, { mimeType: "application/pdf", filename: "cv \"final\".pdf", attachment: "%PDF-1.7 bytes" }] },
  });

  beforeEach(async () => {
    db.prepare("insert into gmail_state (id, account, token, connected_at) values (1, ?, ?, ?)").run(GMAIL_ENV.GMAIL_ACCOUNT, sealToken("1//stored", KEY), AT);
    gmail.add(withFile("club", "info@thewomenscollective.club"), withFile("personal", "club.owner@gmail.test"));
    await syncGmail(db);
  });

  it("hands an admin one attachment of a club message as a download, never to be sniffed or cached, and records it", async () => {
    const r = await gmailAttachmentRequest(db, actor(ADMIN), "club", "1");
    expect(r.status).toBe(200);
    expect(await r.text()).toBe("%PDF-1.7 bytes");
    expect(r.headers.get("content-type")).toBe("application/octet-stream");
    expect(r.headers.get("content-disposition")).toBe(`attachment; filename="cv _final_.pdf"; filename*=UTF-8''cv%20_final_.pdf`);
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(db.prepare("select kind, subject_id from audit_log where kind like 'mail.%'").all().map((x) => ({ ...x }))).toEqual([{ kind: "mail.attachment_downloaded", subject_id: "club" }]);
  });

  it("never hands over a personal message's attachment, a part that isn't one, or one to a member", async () => {
    const asked = gmail.calls.length;
    expect((await gmailAttachmentRequest(db, actor(ADMIN), "personal", "1")).status).toBe(404);
    expect(gmail.calls.length).toBe(asked);
    expect((await gmailAttachmentRequest(db, actor(ADMIN), "club", "0")).status).toBe(404);
    expect((await gmailAttachmentRequest(db, actor(ADMIN), "club", "../1")).status).toBe(404);
    expect((await gmailAttachmentRequest(db, actor(MEMBER), "club", "1")).status).toBe(403);
    expect((await gmailAttachmentRequest(db, null, "club", "1")).status).toBe(401);
  });

  it("still hands over an attachment from Trash, where it can be moved back from, but never one from Spam", async () => {
    db.prepare("update gmail_messages set trash = 1, inbox = 0 where id = 'club'").run();
    expect((await gmailAttachmentRequest(db, actor(ADMIN), "club", "1")).status).toBe(200);
    db.prepare("update gmail_messages set trash = 0, spam = 1 where id = 'club'").run();
    expect((await gmailAttachmentRequest(db, actor(ADMIN), "club", "1")).status).toBe(404);
  });
});
