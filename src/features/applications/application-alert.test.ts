// The admin alert for a new membership application: queued with the application by POST /api/applications, to every
// admin, and never able to fail the request; the outbox sends it after the answer (task M-7a). No answer dump (OPS-384 retired).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import type { Email, EmailResult } from "@/server/email";

const sent = vi.hoisted(() => ({ mails: [] as Email[], result: (_to: string): EmailResult | Promise<EmailResult> => ({ sent: true }) }));
vi.mock("@/server/email", async (orig) => ({
  ...(await orig<typeof import("@/server/email")>()),
  sendEmail: async (mail: Email) => {
    sent.mails.push(mail);
    return sent.result(mail.to);
  },
}));

import { adminApplications, adminCsv } from "@/features/admin/admin.server";
import { runOutbox } from "@/server/outbox";
import { submitApplicationRequest } from "./applications.server";
import { sampleApplication } from "./fixtures";
import { AREAS, NOT_FROM_THE_FORM, areaById, type ApplicationAnswers } from "./schema";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADMIN, ADMIN2] = [id("a"), id("d")];
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const addUser = (who: string, email: string) =>
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, ?, ?)`).run(who, email, "2026-01-01", "2026-01-01");
/** Posts, then runs the outbox worker once: the mails are outbox rows (task M-7a), sent through the mocked sendEmail. */
const post = async (body: unknown, ip = "203.0.113.9", { deliver = true, who = null as string | null } = {}) => {
  const text = JSON.stringify(body);
  const res = await submitApplicationRequest(as(who), new Request("https://new.example/api/applications", {
    method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": ip },
  }));
  if (deliver) await runOutbox(db);
  return res;
};
const apply = ({ email = "bea@x.test", ...extra }: { email?: string; fullName?: string; answers?: Partial<ApplicationAnswers> } = {}) =>
  sampleApplication(email, { fullName: "Bea Lopez", answers: { story: "private notes" }, ...extra });

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://new.example/");
  sent.mails = [];
  sent.result = () => ({ sent: true });
  db = openDb(":memory:");
  addUser(ADMIN, "admin@x.test");
  addUser(ADMIN2, "admin2@x.test");
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN2);
});
afterAll(() => vi.unstubAllEnvs());

describe("application-received alert", () => {
  it("emails every admin once with the facts at a glance, her constellation's colour and where to read the rest", async () => {
    expect((await post(apply({ answers: { story: "private notes", plan: "member", business: "Lima Bakery", role: "Baker" } }))).status).toBe(204);
    const admins = sent.mails.filter((m) => m.to.endsWith("@x.test") && m.to.startsWith("admin"));
    expect(admins.map((m) => m.to).sort()).toEqual(["admin2@x.test", "admin@x.test"]);
    const [mail] = admins;
    expect(mail!.subject).toBe("New application: Bea Lopez");
    expect(mail!.text).toContain([
      "Bea Lopez has sent a membership application.", "", "Email: bea@x.test", "Constellation: North Brooklyn", "Neighborhood: Williamsburg",
      "Plan: Member", "Role: Baker", "Business: Lima Bakery", "Industry: Food and hospitality", "",
    ].join("\n"));
    expect(mail!.text).toContain("https://new.example/admin/applications");
    expect(mail!.look).toEqual({ kind: "admin.application", constellation: "nb" });
    expect(mail!.text).not.toContain("private notes");
    expect(mail!.text).not.toContain("I bake bread for the block.");
    const appId = (db.prepare("select id from applications where email = 'bea@x.test'").get() as { id: string }).id;
    const topics = db.prepare("select recipient, topic from outbox where recipient like 'admin%' order by recipient").all() as { recipient: string; topic: string | null }[];
    expect(topics.map((r) => ({ ...r }))).toEqual([
      { recipient: "admin2@x.test", topic: `application-alert:${appId}` },
      { recipient: "admin@x.test", topic: `application-alert:${appId}` },
    ]);
  });

  it("names the constellation she applied through and colours the mail for it", async () => {
    const body = sampleApplication("q@x.test", { fullName: "Quinn Queens", neighborhood: "Astoria", answers: { area: "Queens" } });
    expect((await post(body, "203.0.113.8")).status).toBe(204);
    const mail = sent.mails.find((m) => m.subject === "New application: Quinn Queens")!;
    expect(mail.text).toContain("Constellation: Western Queens");
    expect(mail.text).toContain("Neighborhood: Astoria");
    expect(mail.look).toEqual({ kind: "admin.application", constellation: "wq" });
  });

  it("is not sent for a malformed or invalid body", async () => {
    const bad = new Request("https://new.example/api/applications", {
      method: "POST", body: "{not json", headers: { "content-type": "application/json", "content-length": "9", "cf-connecting-ip": "203.0.113.20" },
    });
    expect((await submitApplicationRequest(as(null), bad)).status).toBe(400);
    expect((await post({ email: "bea@x.test", fullName: "Bea", answers: "not-an-object" })).status).toBe(400);
    expect(sent.mails).toEqual([]);
  });

  it("the server decides the honeypot: a bot is thanked with 204, and nothing is stored or sent", async () => {
    expect((await post({ ...apply(), honeypot: "555-0199" }, "203.0.113.21")).status).toBe(204);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 0 });
    expect(sent.mails).toEqual([]);
  });

  it("a honeypot of only spaces is still filled", async () => {
    expect((await post({ ...apply(), honeypot: " " }, "203.0.113.24")).status).toBe(204);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 0 });
    expect(sent.mails).toEqual([]);
  });

  it("refuses what the form can't send: a nested key, a choice it doesn't offer, an answer past its limit", async () => {
    const base = apply();
    const forged = [
      { ...base, answers: { ...base.answers, partner: { choice: "no", status: "approved" } } },
      { ...base, answers: { ...base.answers, newsletter: { subscribe: false, list: "all" } } },
      { ...base, answers: { ...base.answers, industry: ["Arms dealing"] } },
      { ...base, answers: { ...base.answers, coffee: "Every day" } },
    ];
    for (const [i, body] of forged.entries()) {
      const res = await post(body, `203.0.113.${30 + i}`);
      expect([res.status, (await res.json()).error]).toEqual([400, NOT_FROM_THE_FORM]);
    }
    const long = await post({ ...base, answers: { ...base.answers, website: `https://x.test/${"x".repeat(2000)}` } }, "203.0.113.40");
    expect([long.status, (await long.json()).error]).toEqual([400, "Please keep “Business website” under 2000 characters."]);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 0 });
  });

  it("refuses a forged application: a key the form never sends, or an answer it requires left out", async () => {
    const forged = await post({ ...apply(), status: "approved" }, "203.0.113.22");
    expect([forged.status, (await forged.json()).error]).toEqual([400, NOT_FROM_THE_FORM]);
    const { signature: _s, ...unsigned } = apply().answers;
    const missing = await post({ ...apply(), answers: unsigned }, "203.0.113.23");
    expect([missing.status, (await missing.json()).error]).toEqual([400, "Please answer “Electronic signature”."]);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 0 });
    expect(sent.mails).toEqual([]);
  });

  it("a failing or unconfigured mailer still answers 204 with the application stored", async () => {
    sent.result = () => ({ sent: false, reason: "send-failed" });
    expect((await post(apply({ email: "a@x.test" }), "203.0.113.10")).status).toBe(204);
    sent.result = () => { throw new Error("mail down"); };
    expect((await post(apply({ email: "b@x.test" }), "203.0.113.11")).status).toBe(204);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 2 });
  });

  it("answers before any mail is sent (audit A-06): the alerts and confirmation wait in the outbox, stored with the application", async () => {
    sent.result = () => new Promise(() => undefined);
    expect((await post(apply(), "203.0.113.13", { deliver: false })).status).toBe(204);
    expect(sent.mails).toEqual([]);
    expect(db.prepare("select recipient, status from outbox order by recipient").all().map((r) => ({ ...r }))).toEqual([
      { recipient: "admin2@x.test", status: "pending" }, { recipient: "admin@x.test", status: "pending" }, { recipient: "bea@x.test", status: "pending" },
    ]);
  });

  it("a refused application leaves no mail behind", async () => {
    expect((await post({ ...apply(), status: "approved" }, "203.0.113.14", { deliver: false })).status).toBe(400);
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("strips line breaks from the applicant's name so it can't inject a header", async () => {
    await post(apply({ fullName: "Bea\r\nBcc: x@evil.test" }), "203.0.113.12");
    const admin = sent.mails.find((m) => m.subject.startsWith("New application:"));
    expect(admin!.subject).toBe("New application: Bea Bcc: x@evil.test");
  });
});

describe("application confirmation to the applicant", () => {
  it("emails the applicant a short thank-you with no admin link", async () => {
    expect((await post(apply())).status).toBe(204);
    const confirm = sent.mails.find((m) => m.to === "bea@x.test");
    expect(confirm).toBeTruthy();
    expect(confirm!.subject).toBe("We got your application");
    expect(confirm!.text).toContain("Hi Bea,");
    expect(confirm!.text).toContain("We've received your application");
    expect(confirm!.text).toContain("membership application");
    expect(confirm!.text).not.toContain("/admin");
    expect(confirm!.look).toEqual({ kind: "application.received", button: "Create your login" });
    expect(confirm!.text).not.toContain("private notes");
  });

  it("says what happens next, true facts only, and links Create account at APP_URL, with no address in it", async () => {
    await post(apply(), "203.0.113.15");
    const { text } = sent.mails.find((m) => m.to === "bea@x.test")!;
    expect(text).toContain([
      "What happens next:",
      "1. The collective reads every application and replies by email.",
      "2. Once you're approved, we send a welcome email, and your member card, events and the members' directory open to you.",
      "3. You can create your login now, with this email address:",
      "https://new.example/auth?mode=signup\n",
    ].join("\n"));
    expect(text).not.toMatch(/bea%40|bea@x\.test|email=/);
    // Nothing undecided: no review time, price or payment.
    expect(text).not.toMatch(/\bdays?\b|\bweeks?\b|\$|\bpa(y|id)|\bfees?\b|\bprices?\b/i);
  });

  it("sent from her account, points to that account and never to a second sign-up", async () => {
    const VERA = id("7");
    addUser(VERA, "vera@x.test");
    await post(apply({ email: "studio@x.test" }), "203.0.113.16", { who: VERA });
    const mail = sent.mails.find((m) => m.to === "studio@x.test")!;
    expect(mail.text).toContain("3. This application is linked to the account you sent it from. You can see where it stands there:\nhttps://new.example/account\n");
    expect(mail.text).not.toContain("mode=signup");
    expect(mail.look).toEqual({ kind: "application.received", button: "Open your account" });
  });

  it("uses 'there' when the name is not a plain greeting", async () => {
    await post(apply({ fullName: "https://evil.test" }), "203.0.113.13");
    const confirm = sent.mails.find((m) => m.to === "bea@x.test");
    expect(confirm!.text).toContain("Hi there,");
  });

  it("a failing confirmation still answers 204 with the application stored", async () => {
    sent.result = (to) => (to === "bea@x.test" ? { sent: false, reason: "send-failed" } : { sent: true });
    expect((await post(apply(), "203.0.113.14")).status).toBe(204);
    expect(db.prepare("select count(*) as n from applications").get()).toEqual({ n: 1 });
  });
});

describe("one application per send (audit A-26)", () => {
  const KEY = "3b2f1c9e-6a4d-4f0e-9c1b-2d7e8f9a0b1c";
  // Each send from its own address, clear of the per-IP limit (5 per 10 minutes) the other sends here share.
  let host = 0;
  const keyed = async (body: unknown, key: string, ip = `198.51.100.${++host}`) => {
    const text = JSON.stringify(body);
    const res = await submitApplicationRequest(as(null), new Request("https://new.example/api/applications", {
      method: "POST", body: text,
      headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": ip, "idempotency-key": key },
    }));
    await runOutbox(db);
    return res;
  };
  const count = () => (db.prepare("select count(*) as n from applications").get() as { n: number }).n;

  it("a repeat of a stored send is answered as the first was, and stores and sends nothing more", async () => {
    expect((await keyed(apply(), KEY)).status).toBe(204);
    const mails = sent.mails.length;
    expect(mails).toBeGreaterThan(0);
    expect((await keyed(apply(), KEY)).status).toBe(204);
    // A retry that re-read an edited form is still the same send: the first answers stand.
    expect((await keyed(apply({ fullName: "Bea Changed" }), KEY)).status).toBe(204);
    expect(count()).toBe(1);
    expect(db.prepare("select full_name, idempotency_key from applications").get()).toEqual({ full_name: "Bea Lopez", idempotency_key: KEY });
    expect(sent.mails.length).toBe(mails);
  });

  it("two attempts in flight at once store one row", async () => {
    const [a, b] = await Promise.all([keyed(apply(), KEY), keyed(apply(), KEY)]);
    expect([a.status, b.status]).toEqual([204, 204]);
    expect(count()).toBe(1);
    // One send's mail: each admin alerted once, and one confirmation.
    expect(sent.mails.map((m) => m.to).sort()).toEqual(["admin2@x.test", "admin@x.test", "bea@x.test"]);
  });

  it("a replay is answered even after the form has closed, since its send was stored while it was open", async () => {
    expect((await keyed(apply(), KEY)).status).toBe(204);
    db.prepare("update forms_state set open = 0 where kind = 'application'").run();
    expect((await keyed(apply(), KEY)).status).toBe(204);
    expect((await keyed(apply(), "4c3a2d1f-7b5e-4a1f-8d2c-3e8f9a0b1c2d")).status).toBe(410);
    expect(count()).toBe(1);
  });

  it("a replay is answered before the per-IP limit counts it, so a stored send never comes back as a 429", async () => {
    const ip = "198.51.100.210";
    expect((await keyed(apply(), KEY, ip)).status).toBe(204);
    for (let i = 0; i < 4; i++) expect((await post(apply({ email: `n${i}@x.test` }), ip)).status).toBe(204);
    expect((await keyed(apply(), KEY, ip)).status).toBe(204);
    expect((await keyed(apply(), "4c3a2d1f-7b5e-4a1f-8d2c-3e8f9a0b1c2d", ip)).status).toBe(429);
    expect(count()).toBe(5);
  });

  it("another key, or no key at all (a page from before the key), is another application", async () => {
    expect((await keyed(apply(), KEY)).status).toBe(204);
    expect((await keyed(apply(), "4c3a2d1f-7b5e-4a1f-8d2c-3e8f9a0b1c2d")).status).toBe(204);
    expect((await post(apply(), "198.51.100.201")).status).toBe(204);
    expect((await post(apply(), "198.51.100.202")).status).toBe(204);
    expect(count()).toBe(4);
    expect(db.prepare("select count(*) as n from applications where idempotency_key is null").get()).toEqual({ n: 2 });
  });

  it("refuses a key the form never mints, storing nothing", async () => {
    for (const key of ["", "short", "x".repeat(65), "3b2f1c9e 6a4d 4f0e 9c1b", "<script>alert(1)</script>"]) {
      const res = await keyed(apply(), key);
      expect([key, res.status]).toEqual([key, 400]);
    }
    expect(count()).toBe(0);
    expect(sent.mails).toEqual([]);
  });

  it("the key never reaches the admin's list", async () => {
    expect((await keyed(apply(), KEY)).status).toBe(204);
    const [row] = adminApplications(as(ADMIN));
    expect(row!.full_name).toBe("Bea Lopez");
    expect(row).not.toHaveProperty("idempotency_key");
  });

  it("a honeypot send stores no key, so it can't stand in for a real one", async () => {
    expect((await keyed({ ...apply(), honeypot: "x" }, KEY)).status).toBe(204);
    expect((await keyed(apply(), KEY)).status).toBe(204);
    expect(count()).toBe(1);
  });
});

describe("the five areas", () => {
  it("stores an application from each forming constellation's link with its area, and the admin's list shows it", async () => {
    const opened = [["brownstone-brooklyn", "Park Slope"], ["uptown-manhattan", "Upper West Side"], ["downtown-manhattan", "Tribeca"]] as const;
    expect(AREAS.map((a) => a.id)).toEqual(["north-brooklyn", "queens", ...opened.map(([id]) => id)]);
    for (const [i, [id, hood]] of opened.entries()) {
      const area = areaById(id)!;
      const body = sampleApplication(`area${i}@x.test`, { fullName: `Applicant ${area.name}`, neighborhood: hood, answers: { area: area.name } });
      expect((await post(body, `203.0.113.${40 + i}`)).status).toBe(204);
    }
    const rows = adminApplications(as(ADMIN));
    expect(rows.map((r) => [r.full_name, r.answers.area, r.neighborhood]).sort()).toEqual([
      ["Applicant Brownstone Brooklyn", "Brownstone Brooklyn", "Park Slope"],
      ["Applicant Downtown Manhattan", "Downtown Manhattan", "Tribeca"],
      ["Applicant Uptown Manhattan", "Uptown Manhattan", "Upper West Side"],
    ]);
  });

  it("refuses an area that is not one of the five", async () => {
    expect((await post(sampleApplication("mars@x.test", { answers: { area: "Mars" } }))).status).toBe(400);
  });
});

describe("the plan (Tiers spec §7 step 2)", () => {
  it("stores the plan she chose, and the admin's list and CSV show it", async () => {
    const body = sampleApplication("plan@x.test", { fullName: "Pia Plan", answers: { plan: "business" } });
    expect((await post(body, "203.0.113.60")).status).toBe(204);
    expect(adminApplications(as(ADMIN))[0]!.answers.plan).toBe("business");
    const { csv } = adminCsv(as(ADMIN), { kind: "applications" });
    const [head, row] = csv.trim().split("\r\n");
    expect(head).toContain('"Business","Plan","Status"');
    expect(row).toContain('"Business","pending"');
  });

  it("refuses a plan that takes no application (Guest) or none of the plans", async () => {
    expect((await post(sampleApplication("guest@x.test", { answers: { plan: "guest" as never } }), "203.0.113.61")).status).toBe(400);
    expect((await post(sampleApplication("np@x.test", { answers: { plan: "nonprofit" as never } }), "203.0.113.62")).status).toBe(400);
  });
});
