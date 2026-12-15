import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { runOutbox } from "@/server/outbox";
import { approvalEmail, decisionMails } from "./admin.server";

const fetchMock = vi.fn();
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-00000000000b";
let db: DB;
const as = (id: string) => ({ db, actor: { id, email: "x@x.test" } });
const addApp = (status: string) =>
  (db.prepare("insert into applications (email, full_name, status) values ('rosa@x.test', 'Rosa Diaz', ?) returning id").get(status) as { id: string }).id;

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("CF_EMAIL_ACCOUNT_ID", "acct-123");
  vi.stubEnv("CF_EMAIL_API_TOKEN", "cf-secret-token");
  vi.stubEnv("APP_URL", "https://thewomenscollective.club/");
  vi.stubEnv("NODE_ENV", "production");
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const id of [ADMIN, MEMBER]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchMock.mockReset();
});

describe("approvalEmail", () => {
  it("refuses a caller who isn't an admin, before reading or queueing anything", async () => {
    await expect(approvalEmail(as(MEMBER), addApp("approved"))).rejects.toThrow(/admins only/i);
    expect(() => decisionMails(as(MEMBER))).toThrow(/admins only/i);
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("refuses an application that isn't approved, or doesn't exist", async () => {
    expect(await approvalEmail(as(ADMIN), addApp("declined"))).toEqual({ queued: false, reason: "not-approved" });
    expect(await approvalEmail(as(ADMIN), "missing")).toEqual({ queued: false, reason: "not-approved" });
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("without the Cloudflare settings the welcome waits, retried, until it fails for good; the admin reads failed", async () => {
    vi.stubEnv("CF_EMAIL_API_TOKEN", "");
    const id = addApp("approved");
    expect(await approvalEmail(as(ADMIN), id)).toEqual({ queued: true });
    await runOutbox(db, { now: () => Date.now() + 1000, production: true });
    expect(decisionMails(as(ADMIN))[`welcome:${id}`]!.state).toBe("waiting");
    db.prepare("update outbox set attempts = 5, next_at = 0").run();
    await runOutbox(db, { now: () => Date.now() + 1000, production: true });
    expect(decisionMails(as(ADMIN))[`welcome:${id}`]!.state).toBe("failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a welcome Cloudflare refuses for its address (10205) fails at once; the admin reads refused, and Send it again queues it anew", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, errors: [{ code: 10205 }] }), { status: 400 }));
    const id = addApp("approved");
    expect(await approvalEmail(as(ADMIN), id)).toEqual({ queued: true });
    await runOutbox(db, { now: () => Date.now() + 1000, production: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decisionMails(as(ADMIN))[`welcome:${id}`]!.state).toBe("refused");
    expect(await approvalEmail(as(ADMIN), id)).toEqual({ queued: true });
    expect(decisionMails(as(ADMIN))[`welcome:${id}`]!.state).toBe("waiting");
  });

  it("sends one plain-text welcome email linking to Create account at APP_URL/auth, with no address in it", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true, result: {} })));
    const id = addApp("approved");
    expect(await approvalEmail(as(ADMIN), id)).toEqual({ queued: true });
    expect(fetchMock).not.toHaveBeenCalled();
    await runOutbox(db, { now: () => Date.now() + 1000, production: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decisionMails(as(ADMIN))[`welcome:${id}`]!.state).toBe("sent");
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.to).toEqual(["rosa@x.test"]);
    expect(body.subject).toBe("Welcome to The Women’s Collective");
    expect(body.text).toContain("Dear Rosa Diaz,");
    // The wording stays; only the link opens Create account, since most approved applicants have no account yet.
    expect(body.text).toContain("Sign in (or create your account with this email address) to set up your member card, see upcoming events and meet other members:\nhttps://thewomenscollective.club/auth?mode=signup\n");
    expect(body.text).toContain("Your account page opens with your welcome: five short prompts for your member card (under five minutes in total), up to two upcoming public events, if any, and how to show your card to other members when you’re ready.\n");
    expect(body.text).not.toMatch(/rosa%40|rosa@x\.test|email=/);
  });
});
