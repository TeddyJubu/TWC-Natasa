// What Eve's approve, status, decline and tier cards say a decision does beyond the status: her payment, her tier, the
// automations that start and the exact email. Each is compared with what confirming really leaves in the database.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { DECLINE_SUBJECT, declineText } from "@/features/admin/decline-email";
import { termsText } from "@/features/billing/price.server";
import { decideProposal, listProposals, propose, resetWriteLimits } from "../eve.server";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@/server/email", async (original) => ({ ...(await original<typeof import("@/server/email")>()), sendEmail: send }));

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const PIA = "00000000-0000-4000-8000-00000000000d";
const APP = "10000000-0000-4000-8000-000000000001";
const NOW = Date.parse("2026-12-20T15:00:00Z");

let db: DB;
const ctx = (): Ctx => ({ db, actor: { id: ADMIN, email: "admin@x.test" } });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const all = (sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as Record<string, unknown>[];
const stored = () => JSON.stringify((all("select name from sqlite_master where type = 'table' and name not like 'sqlite_%' and name <> 'eve_proposals' order by name") as { name: string }[])
  .map(({ name }) => [name, all(`select * from "${name}"`)]));
const cardFor = async (operation: string, input: unknown) => {
  const before = stored();
  await propose(ctx(), operation, input);
  expect(stored()).toBe(before);
  return (await listProposals(ctx())).at(-1)!;
};
const confirm = (card: { id: string; seen: string }) => decideProposal(ctx(), card.id, "confirm", card.seen);
const row = (card: { rows: { label: string }[] }, label: string) => card.rows.find((r) => r.label === label);
const payments = (on: boolean) => vi.stubEnv("PAYMENTS_ENABLED", on ? "true" : "");
const jobs = () => all("select kind, status from billing_jobs order by id");
const status = (value: string) => run("update profiles set status = ? where id = ?", value, PIA);

/** Pia's card, saved with her application for a plan at the terms step 5 quoted her. */
const saveCard = (terms: string | null = termsText("member_yearly", null)) => {
  run("insert into billing_customers (id, application_id, user_id, stripe_customer_id, created_at) values (1, ?, ?, 'cus_1', 1)", APP, PIA);
  run("insert into billing_setups (application_id, billing_customer_id, payment_method_id, plan, saved_at, created_at, terms) values (?, 1, 'pm_1', 'member_yearly', 1, 1, ?)", APP, terms);
};
const subscribe = () => run(`insert into subscriptions (user_id, stripe_subscription_id, stripe_customer_id, plan, status, price_cents, currency, created_at, updated_at)
  values (?, 'sub_1', 'cus_1', 'member_yearly', 'active', 8500, 'usd', 2, 2)`, PIA);
const automation = (id: string, name: string, on = true, trigger = "member.approved") => {
  const graph = JSON.stringify({
    nodes: [{ id: "t", kind: "trigger", x: 0, y: 0, config: { trigger } }, { id: "e1", kind: "email", x: 0, y: 0, config: { subject: "Hello", body: "Hi" } }],
    edges: [{ from: "t", port: "next", to: "e1" }],
  });
  run("insert into automations (id, name, status, trigger_kind, graph, version, switched_on_at, created_at, updated_at) values (?, ?, ?, ?, ?, 1, 0, 0, 0)", id, name, on ? "on" : "off", trigger, graph);
  run("insert into automation_versions (automation_id, version, graph, created_at) values (?, 1, ?, 0)", id, graph);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  send.mockReset().mockResolvedValue({ sent: true });
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-of-at-least-32-characters");
  payments(true);
  resetWriteLimits();
  db = openDb(":memory:");
  const now = new Date(NOW).toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [PIA, "pia@x.test"]] as const) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`, id, email, now, now);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  run("update profiles set full_name = 'Pia Pending' where id = ?", PIA);
  run(`insert into applications (id, user_id, email, full_name, answers, status) values (?, ?, 'pia.applies@x.test', 'Pia Applicant', '{"plan":"member"}', 'pending')`, APP, PIA);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const APPROVALS = [["review_application", { id: APP, status: "approved" }], ["set_member_status", { id: PIA, status: "approved" }]] as const;

describe("an approval's money", () => {
  it.each(APPROVALS)("%s names the subscription that starts, its price and its first charge, and her tier until then", async (operation, input) => {
    saveCard();
    const card = await cardFor(operation, input);
    expect(row(card, "Subscription")).toEqual({ label: "Subscription", before: "None", after: "Member yearly starts: $85 a year, first charged December 23, 2026" });
    expect(row(card, "Tier")).toEqual({ label: "Tier", before: "Member", after: "Guest, until her payment sets it" });
    expect(await confirm(card)).toMatchObject({ ok: true });
    expect(jobs()).toEqual([{ kind: "start_subscription", status: "queued" }]);
    expect(all("select tier, tier_source from profiles where id = ?", PIA)).toEqual([{ tier: "guest", tier_source: "payment" }]);
  });

  it("says a founding member's free year, and a charge at once after the first paid day", async () => {
    run("update profiles set founding_cohort = 'nb50' where id = ?", PIA);
    saveCard(termsText("member_yearly", { freeUntil: Date.parse("2028-01-01T05:00:00Z") }));
    expect(row(await cardFor("set_member_status", { id: PIA, status: "approved" }), "Subscription"))
      .toMatchObject({ after: "Member yearly starts: Free until January 1, 2028, then $85 a year, first charged January 1, 2028" });
    run("update profiles set founding_cohort = null where id = ?", PIA);
    run("update billing_setups set terms = ?", termsText("member_yearly", null));
    vi.setSystemTime(Date.parse("2027-02-01T15:00:00Z"));
    expect(row(await cardFor("set_member_status", { id: PIA, status: "approved" }), "Subscription")).toMatchObject({ after: "Member yearly starts: $85 a year, charged as soon as it starts" });
  });

  it("shows a price she must confirm first, and whom that email goes to, never its pay link", async () => {
    saveCard(JSON.stringify({ cents: 10000, currency: "usd", offer: null }));
    const card = await cardFor("review_application", { id: APP, status: "approved" });
    expect(row(card, "Price to confirm")).toEqual({ label: "Price to confirm", before: "$100 a year", after: "$85 a year. Nothing is charged until she confirms it" });
    expect(row(card, "Subscription")).toBeUndefined();
    expect(card.emails).toBe("Pia Applicant <pia.applies@x.test>: the welcome email, with a link to create her account; and pia.applies@x.test: a link to confirm her new price before anything is charged");
    expect(JSON.stringify(card)).not.toContain("/pay");
    vi.setSystemTime(NOW + 60_000); // the link made in the rehearsal is dated: the card isn't
    expect(await confirm(card)).toMatchObject({ ok: true });
    expect(jobs()).toEqual([]);
    expect(all("select kind from audit_log where kind = 'billing.reconfirm_asked'")).toHaveLength(1);
  });

  it("says when nothing starts: no card saved, or payments off", async () => {
    expect((await cardFor("set_member_status", { id: PIA, status: "approved" })).notes).toContain("She chose the Member plan but has no card to charge: no subscription starts until she saves one.");
    payments(false);
    const card = await cardFor("set_member_status", { id: PIA, status: "approved" });
    expect(card.notes).toContain("She chose the Member plan. Payments are off, so no subscription starts now.");
    expect(row(card, "Tier")).toBeUndefined();
  });

  it("says a waiting cancellation is called off when she is approved again", async () => {
    subscribe();
    status("approved");
    await confirm(await cardFor("set_member_status", { id: PIA, status: "declined" }));
    const card = await cardFor("set_member_status", { id: PIA, status: "approved" });
    expect(row(card, "Subscription")).toEqual({ label: "Subscription", before: "Member yearly, active, about to be cancelled", after: "Goes on: the waiting cancellation is called off" });
    await confirm(card);
    expect(jobs()).toEqual([{ kind: "cancel_now", status: "void" }]);
  });

  it("for an applicant with no account, says what starts once she has one", async () => {
    run("update applications set user_id = null where id = ?", APP);
    saveCard();
    automation("a1", "Welcome series");
    const card = await cardFor("review_application", { id: APP, status: "approved" });
    expect(row(card, "Subscription")).toMatchObject({ after: "Member yearly starts once she has her account: $85 a year, first charged December 23, 2026" });
    expect(row(card, "Automations that start once she has her account")).toMatchObject({ after: "“Welcome series”" });
    // An imported member's first sign-in starts no welcome.
    run("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'pia.applies@x.test', 'Pia Old')");
    expect(row(await cardFor("review_application", { id: APP, status: "approved" }), "Automations that start once she has her account")).toBeUndefined();
  });
});

describe("a decline's money", () => {
  it.each([["set_member_status", { id: PIA, status: "declined" }], ["decline_and_email", { kind: "member", id: PIA }]] as const)("%s cancels her subscription, with no refund", async (operation, input) => {
    subscribe();
    run("update profiles set status = 'approved', tier = 'member', tier_source = 'payment' where id = ?", PIA);
    const card = await cardFor(operation, input);
    expect(row(card, "Subscription")).toEqual({ label: "Subscription", before: "Member yearly, active", after: "Cancelled at Stripe now, with no refund" });
    expect(row(card, "Tier")).toEqual({ label: "Tier", before: "Member", after: "Guest, once Stripe has cancelled it" });
    expect(await confirm(card)).toMatchObject({ ok: true });
    expect(jobs()).toEqual([{ kind: "cancel_now", status: "queued" }]);
  });

  it("says an admin's tier stays, and that payments being off leaves her subscription as it is", async () => {
    subscribe();
    run("update profiles set status = 'approved', tier = 'business', tier_source = 'admin' where id = ?", PIA);
    expect(row(await cardFor("set_member_status", { id: PIA, status: "declined" }), "Tier")).toMatchObject({ after: "Business (set by an admin, so it stays)" });
    payments(false);
    const card = await cardFor("set_member_status", { id: PIA, status: "declined" });
    expect(row(card, "Subscription")).toMatchObject({ after: "Not cancelled, and not refunded: payments are off, so Stripe isn’t told and may go on charging her" });
    await confirm(card);
    expect(jobs()).toEqual([]);
  });

  it("calls off a start still waiting", async () => {
    saveCard();
    await confirm(await cardFor("set_member_status", { id: PIA, status: "approved" }));
    const card = await cardFor("set_member_status", { id: PIA, status: "declined" });
    expect(row(card, "Subscription")).toEqual({ label: "Subscription", before: "Waiting to start", after: "Called off: nothing is charged" });
    await confirm(card);
    expect(jobs()).toEqual([{ kind: "start_subscription", status: "void" }]);
  });
});

describe("the tier cards", () => {
  it("say a tier set by hand doesn't change what she is charged", async () => {
    const stays = { label: "Subscription", before: "Member yearly, active", after: "Stays as it is: this doesn’t change or end what she is charged ($85 a year)" };
    expect(row(await cardFor("set_member_tier", { id: PIA, tier: "guest" }), "Subscription")).toBeUndefined();
    subscribe();
    run("update profiles set tier_source = 'payment' where id = ?", PIA);
    expect((await cardFor("set_member_tier", { id: PIA, tier: "guest" })).rows).toContainEqual(stays);
    expect((await cardFor("set_tier_source", { id: PIA, source: "admin" })).rows).toContainEqual(stays);
    expect(row(await cardFor("set_member_tier", { id: PIA, ambassador: true }), "Subscription")).toBeUndefined();
  });
});

describe("the automations an approval starts", () => {
  it.each(APPROVALS)("%s names each one that is on, and only those that start", async (operation, input) => {
    automation("a1", "Welcome series");
    automation("a2", "Second hello");
    automation("a3", "A draft", false);
    automation("a4", "Event follow-up", true, "event.going");
    const card = await cardFor(operation, input);
    expect(row(card, "Automations that start for her")).toEqual({ label: "Automations that start for her", after: "“Welcome series”, “Second hello”" });
    await confirm(card);
    expect(all("select automation_id as id from automation_runs where user_id = ? order by automation_id", PIA)).toEqual([{ id: "a1" }, { id: "a2" }]);
    // Once per member and automation: approved again, she starts none, and a decline never does.
    const declined = await cardFor("set_member_status", { id: PIA, status: "declined" });
    expect(row(declined, "Automations that start for her")).toBeUndefined();
    await confirm(declined);
    expect(row(await cardFor("set_member_status", { id: PIA, status: "approved" }), "Automations that start for her")).toBeUndefined();
  });

  it("switching one on after the card was shown needs a new card", async () => {
    const card = await cardFor("set_member_status", { id: PIA, status: "approved" });
    automation("a1", "Welcome series");
    await expect(confirm(card)).rejects.toMatchObject({ status: 409 });
    expect(all("select status from profiles where id = ?", PIA)).toEqual([{ status: "pending" }]);
  });
});

describe("the decision emails on their cards", () => {
  const shown = (card: Parameters<typeof row>[0]) => ["Email to", "Email subject", "Email text"].map((label) => (row(card, label) as { after: string } | undefined)?.after);
  const queued = () => all("select recipient, subject, body from outbox order by id").map((m) => [m.recipient, m.subject, m.body]);

  it.each([["application", APP], ["member", PIA]] as const)("a decline of an %s shows the address, subject and text it sends", async (kind, id) => {
    const card = await cardFor("decline_and_email", { kind, id });
    expect(shown(card)).toEqual(["pia.applies@x.test", DECLINE_SUBJECT, declineText("Pia Applicant", "https://club.test/contact")]);
    await confirm(card);
    expect(queued()).toEqual([shown(card)]);
  });

  it.each(APPROVALS)("%s shows the welcome it sends", async (operation, input) => {
    const card = await cardFor(operation, input);
    await confirm(card);
    expect(queued()).toEqual([shown(card)]);
    // One still waiting isn't doubled, and the card says so.
    const again = await cardFor("send_approval_email", { applicationId: APP });
    expect(shown(again)).toEqual(queued()[0]);
    expect(again.notes).toEqual(["It is already waiting to be sent: confirming adds no second one."]);
    await confirm(again);
    expect(queued()).toHaveLength(1);
  });

  it("shows no email for a status change that sends none", async () => {
    expect(shown(await cardFor("set_member_status", { id: PIA, status: "declined" }))).toEqual([undefined, undefined, undefined]);
  });
});

describe("what the page refuses gets no card", () => {
  it("a decline of a closed duplicate, or of an application from someone who is already a member", async () => {
    run("update applications set closed_as = 'duplicate', closed_at = ? where id = ?", new Date(NOW).toISOString(), APP);
    await expect(propose(ctx(), "decline_and_email", { kind: "application", id: APP })).rejects.toMatchObject({ status: 409 });
    run("update applications set closed_as = null, closed_at = null where id = ?", APP);
    status("approved");
    await expect(propose(ctx(), "decline_and_email", { kind: "application", id: APP })).rejects.toMatchObject({ status: 409 });
    await expect(propose(ctx(), "decline_and_email", { kind: "application", id: "nope" })).rejects.toMatchObject({ status: 404 });
    expect(await listProposals(ctx())).toEqual([]);
  });

  it("pending, except to undo a decline", async () => {
    status("approved");
    await expect(propose(ctx(), "set_member_status", { id: PIA, status: "pending" })).rejects.toThrow("Only a declined application or member can go back to pending.");
    run("update applications set status = 'approved' where id = ?", APP);
    await expect(propose(ctx(), "review_application", { id: APP, status: "pending" })).rejects.toMatchObject({ status: 409 });
    status("declined");
    run("update applications set status = 'declined' where id = ?", APP);
    expect(await cardFor("set_member_status", { id: PIA, status: "pending" })).toMatchObject({ emails: "", notes: ["No email is sent by this change."] });
    expect(await cardFor("review_application", { id: APP, status: "pending" })).toMatchObject({ emails: "" });
  });
});
