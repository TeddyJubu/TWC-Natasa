// Her billing page (membership payments slice B5), against the stand-in (e2e/fake-stripe.ts): her standing and next
// charge at the price her subscription was made, the end of her membership at the end of what she has paid for,
// taking it back, Stripe's portal, and Member → Business at the price the
// server picks.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { adminApplications, reviewApplication } from "@/features/admin/admin.server";
import { queueApprovalEmail } from "@/features/admin/approval-email.server";
import { submitApplication } from "@/features/applications/applications.server";
import { sampleApplication } from "@/features/applications/fixtures";
import { runBillingJobs } from "./jobs.server";
import { payToken, readPayToken } from "./pay-link.server";
import { FOUNDING_TRIAL_END, PAID_FROM, PLANS } from "./plans";
import { PRICE } from "@/features/membership/plans";
import { billingPortal, billingView, cancelMembership, choosePlan, keepMembership, upgradeToBusiness } from "./account.server";
import { forgetClubPortal } from "@/server/stripe.server";
import { payQuote, startSetup } from "./setup.server";
import { startIfOwed } from "./start.server";
import { replayHeldEvents, stripeWebhook } from "./webhook.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const AUTH = ["BETTER", "AUTH", "SECRET"].join("_");
const ADMIN = "00000000-0000-4000-8000-00000000000a";
const ROSA = "00000000-0000-4000-8000-000000000001";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T12:00:00Z");
/** The list prices as quoted: Member and Business, yearly only (owner's decision, 2026-12-15). */
const M = `$${PRICE.member.year} a year`;
const B = `$${PRICE.business.year} a year`;
const FREE = (price: string) => `Free until January 1, 2028, then ${price}`;

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let application: string;
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const tier = () => one<{ tier: string; tier_source: string }>("select tier, tier_source from profiles where id = ?", ROSA);
const stripeSubs = () => [...fake.objects.values()].filter((o) => o.object === "subscription");

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  fake = await startFakeStripe({ now: () => Date.now() });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries({ ...env, [AUTH]: "x".repeat(40) })) vi.stubEnv(name, value);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  db = openDb(":memory:");
  for (const [id, email] of [[ADMIN, "admin@x.test"], [ROSA, "rosa@x.test"]]) {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`, id, email, AT, AT);
  }
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
  application = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await fake.stop();
});

async function deliver(to = env) {
  for (const event of fake.events.splice(0)) {
    const body = JSON.stringify(event);
    const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body, headers: { "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(Date.now() / 1000)) },
    }), to, Date.now());
    expect(res.status).toBe(200);
  }
}
/** The worker until nothing is due: jobs, then Stripe's events, then the syncs they queue. */
async function settle() {
  for (let i = 0; i < 4; i++) {
    await runBillingJobs(db);
    await deliver();
  }
}
async function saveCard(period: "year" = "year", declined = false) {
  const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period }, env, Date.now());
  fake.complete(url.split("/").pop()!, { declined });
  await deliver();
}
const approve = () => reviewApplication(as(ADMIN), { id: application, status: "approved" });

const view = () => billingView(as(ROSA), env);
const sub = () => stripeSubs()[0] as Record<string, unknown>;
async function member(period: "year" = "year") {
  await saveCard(period);
  approve();
  await settle();
}

describe("her billing page", () => {
  it("says nothing about billing while payments are off, and every change is refused", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "false");
    expect(billingView(as(ROSA), { ...env, PAYMENTS_ENABLED: "false" })).toMatchObject({ enabled: false, payLink: null, upgrade: null, portal: false });
    await expect(cancelMembership(as(ROSA), { ...env, PAYMENTS_ENABLED: "false" })).rejects.toMatchObject({ status: 404 });
  });

  it("is hers alone: signed out, every read and change is refused", async () => {
    expect(() => billingView(as(null), env)).toThrow(/sign in/i);
    await expect(cancelMembership(as(null), env)).rejects.toMatchObject({ status: 401 });
    await expect(billingPortal(as(null), env)).rejects.toMatchObject({ status: 401 });
  });

  it("offers step 5's link while her plan waits on a card, then says the card is saved", async () => {
    const before = view();
    expect(before).toMatchObject({ enabled: true, status: "none", cardSaved: false });
    expect(before.payLink).toMatch(/^\/join\/pay\?t=/);
    await saveCard();
    expect(view()).toMatchObject({ status: "none", payLink: null, cardSaved: true, portal: true });
  });

  it("shows her standing, price and first charge as her subscription was made, and Business at the server's price", async () => {
    await member("year");
    expect(view()).toMatchObject({
      status: "trialing", tier: "member", price: M, nextChargeAt: PAID_FROM, endsAt: null, cancelFrom: PAID_FROM,
      payLink: null, upgrade: { price: B }, portal: true,
    });
  });

  it("quotes the price her subscription was made at, not today's plan", async () => {
    await member("year");
    run("update subscriptions set price_cents = 20000");
    expect(view().price).toBe("$200 a year");
  });
});

describe("choosing a plan (a member let in before plans existed)", () => {
  beforeEach(() => {
    vi.setSystemTime(PAID_FROM + 60_000);
    run("update applications set answers = json_remove(answers, '$.plan'), status = 'approved' where id = ?", application);
    run("update profiles set status = 'approved', tier = 'member', tier_source = 'admin' where id = ?", ROSA);
  });
  const pay = async (plan: string) => {
    const { url } = choosePlan(as(ROSA), { plan }, env);
    const { url: checkout } = await startSetup(db, { t: decodeURIComponent(url.split("t=")[1]), period: "year" }, env, Date.now());
    fake.complete(checkout.split("/").pop()!, {});
    await deliver();
    await settle();
  };

  it("offers both plans, and Business is charged at once and gives her Business", async () => {
    expect(view()).toMatchObject({ payLink: null, choices: [{ plan: "member", price: M }, { plan: "business", price: B }] });
    await pay("business");
    expect(stripeSubs()).toHaveLength(1);
    expect(sub()).toMatchObject({ status: "active", trial_end: null });
    expect(tier()).toEqual({ tier: "business", tier_source: "payment" });
    expect(view()).toMatchObject({ status: "active", tier: "business", choices: [] });
    expect(() => choosePlan(as(ROSA), { plan: "member" }, env)).toThrow(/already set up/);
  });

  it("keeps a tier an admin chose, unless she pays for more", async () => {
    run("insert into audit_log (at, actor_id, kind, subject_type, subject_id, detail) values (?, ?, 'member.tier', 'member', ?, ?)", AT, ADMIN, ROSA, JSON.stringify({ from_tier: "guest", tier: "member" }));
    await pay("member");
    expect(tier()).toEqual({ tier: "member", tier_source: "admin" });
  });

  it("says a founding member's plans as she would be charged for them", () => {
    run("update profiles set founding_cohort = 'nb50' where id = ?", ROSA);
    expect(view().choices).toEqual([
      { plan: "member", price: `Free until January 1, 2028, then ${M}` }, { plan: "business", price: `Free until January 1, 2028, then ${B}` },
    ]);
  });

  it("offers the other plan while the chosen one has no card", () => {
    choosePlan(as(ROSA), { plan: "member" }, env);
    expect(view()).toMatchObject({ choices: [{ plan: "business", price: B }] });
    expect(readPayToken(decodeURIComponent(view().payLink!.split("t=")[1]))).toMatchObject({ applicationId: application, plan: "member" });
  });

  it("refuses a visitor, an unknown plan, no application, a declined member and payments off", () => {
    expect(() => choosePlan(as(null), { plan: "member" }, env)).toThrow(/sign in/i);
    for (const bad of [{ plan: "guest" }, { plan: "x" }, null]) expect(() => choosePlan(as(ROSA), bad, env)).toThrow(/choose Member or Business/);
    expect(() => choosePlan(as(ROSA), { plan: "member" }, { ...env, PAYMENTS_ENABLED: "" })).toThrow(/open yet/);
    run("update profiles set status = 'declined' where id = ?", ROSA);
    expect(() => choosePlan(as(ROSA), { plan: "member" }, env)).toThrow(/apply first/);
    run("update profiles set status = 'approved' where id = ?", ROSA);
    run("delete from applications");
    expect(() => choosePlan(as(ROSA), { plan: "member" }, env)).toThrow(/apply first/);
  });
});

describe("ending and keeping her membership", () => {
  it("ends at the end of what she has paid for, keeps her tier until then, emails the date, and takes it back", async () => {
    await member("year");
    expect(await cancelMembership(as(ROSA), env)).toEqual({ endsAt: PAID_FROM });
    expect(sub().cancel_at).toBe(PAID_FROM / 1000);
    expect(view()).toMatchObject({ endsAt: PAID_FROM, nextChargeAt: null, cancelFrom: null, upgrade: null });
    expect(tier().tier).toBe("member");
    expect(one<{ subject: string; recipient: string }>("select subject, recipient from outbox where topic like 'billing-cancel:%'")).toEqual({ subject: "Your membership will end", recipient: "rosa@x.test" });
    expect(await cancelMembership(as(ROSA), env)).toEqual({ endsAt: PAID_FROM });
    await keepMembership(as(ROSA), env);
    expect(sub().cancel_at).toBeNull();
    expect(view()).toMatchObject({ endsAt: null, nextChargeAt: PAID_FROM, cancelFrom: PAID_FROM });
    // With a payment that failed, the mail says it is still due, never that nothing more is charged.
    db.prepare("update subscriptions set status = 'past_due'").run();
    await cancelMembership(as(ROSA), env);
    const mail = one<{ body: string }>("select body from outbox where topic like 'billing-cancel:%' order by id desc limit 1").body;
    expect(mail).toContain("Your last payment didn’t go through and is still due");
    expect(mail).toContain("If it never goes through, your membership ends sooner.");
    expect(mail).not.toContain("nothing more is charged");
    await keepMembership(as(ROSA), env);
    db.prepare("update subscriptions set status = 'past_due'").run(); // the sync above read Stripe's again
    // The late payment is the next one: no charge a year away is named.
    expect(view()).toMatchObject({ status: "past_due", nextChargeAt: null });
    await cancelMembership(as(ROSA), env);
    expect(sub().cancel_at).toBe(PAID_FROM / 1000);
    await keepMembership(as(ROSA), env);
    expect(sub().cancel_at).toBeNull();
  });

  it("refuses with nothing to change, and says so when Stripe can't be reached", async () => {
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ status: 409, code: "NO_SUBSCRIPTION" });
    await member();
    fake.failNext(503);
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ status: 503, code: "PAYMENT_UNAVAILABLE" });
    expect(sub().cancel_at).toBeNull();
  });

  it("a later try is a new request, since Stripe answers a kept 5xx again for a day; a double press is one", async () => {
    vi.setSystemTime(NOW + 2 * 86_400_000);
    await member();
    const real = globalThis.fetch;
    const kept = new Set<string>();
    let down = true;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const key = (init?.headers as Record<string, string> | undefined)?.["idempotency-key"];
      if (init?.method !== "POST" || !key || (!down && !kept.has(key))) return real(input, init);
      kept.add(key);
      return new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500, headers: { "content-type": "application/json" } });
    });
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ code: "PAYMENT_UNAVAILABLE" });
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ code: "PAYMENT_UNAVAILABLE" });
    expect(kept.size).toBe(1);
    down = false;
    vi.setSystemTime(Date.now() + 60_000);
    await cancelMembership(as(ROSA), env);
    expect(sub().cancel_at).not.toBeNull();
  });
});

describe("why her payment hasn't started (BillingView.why)", () => {
  it("asks her to confirm a changed price, with the link that does it", async () => {
    run("update profiles set founding_cohort = 'nb50' where id = ?", ROSA);
    await saveCard();
    run("update profiles set founding_cohort = null where id = ?", ROSA);
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(view()).toMatchObject({ status: "none", why: "terms", payLink: expect.stringContaining("/join/pay?t=") });
  });

  it("says her membership is being set up while its start waits, and gives the link once the start gave up", async () => {
    await saveCard();
    expect(view().why).toBeUndefined();
    approve();
    expect(view()).toMatchObject({ why: "setup", payLink: null });
    run("update billing_jobs set status = 'failed' where kind = 'start_subscription'");
    run("delete from subscriptions");
    expect(view()).toMatchObject({ why: "failed", payLink: expect.stringContaining("/join/pay?t=") });
  });

  it("never says payments ended for a membership whose first payment was never taken", async () => {
    await member();
    const id = String(sub().id);
    fake.setStatus(id, "incomplete_expired");
    await settle();
    expect(view().why).toBeUndefined();
  });

  it("says her membership has ended after one that did", async () => {
    await member();
    const id = String(sub().id);
    fake.setStatus(id, "canceled");
    await settle();
    expect(view()).toMatchObject({ status: "none", why: "ended", payLink: expect.stringContaining("/join/pay?t=") });
  });
});

describe("what she will actually pay (SYE-98)", () => {
  const cohort = (c: string | null) => run("update profiles set founding_cohort = ? where id = ?", c, ROSA);
  const welcome = () => {
    queueApprovalEmail(db, application);
    return one<{ body: string } | undefined>("select body from outbox where topic like 'welcome:%'")?.body ?? "";
  };

  it("the founding cohorts: free until 1 January 2028, then the plan's price", async () => {
    cohort("nb50");
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env)).toEqual({ month: null, year: FREE(M) });
    await saveCard("year");
    approve();
    expect(welcome()).toContain(`Your membership: ${FREE(M)}.`);
    await settle();
    expect(view().price).toBe(FREE(M));
  });

  it("neither: the price alone, as before, on the page, the quote and the welcome", async () => {
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env)).toEqual({ month: null, year: null });
    await member("year");
    expect(welcome()).not.toContain("Your membership:");
    expect(view().price).toBe(M);
  });

  it("no \"then\" once she has cancelled before the charge the offer leads to", async () => {
    cohort("nb50");
    await member("year");
    expect(view().price).toBe(FREE(M));
    await cancelMembership(as(ROSA), env);
    await settle();
    expect(view().endsAt).toBe(FOUNDING_TRIAL_END);
    expect(view().price).toBe(M);
  });

  it("a founder's saved card says when she first pays, to her and to the admin who approves her; another's says nothing", async () => {
    const card = () => adminApplications(as(ADMIN)).find((a) => a.id === application)!;
    await saveCard("year");
    expect(view()).toMatchObject({ cardSaved: true });
    expect(view().freeUntil).toBeUndefined();
    expect(card()).toMatchObject({ card: "saved" });
    expect(card().card_offer).toBeUndefined();
    cohort("nb50");
    await saveCard("year");
    expect(view()).toMatchObject({ cardSaved: true, freeUntil: FOUNDING_TRIAL_END });
    expect(card()).toMatchObject({ card: "saved", card_offer: FREE(M) });
  });

  it("an application sent signed out is quoted for the verified account that owns its address", async () => {
    cohort("nb50");
    const signedOut = submitApplication(as(null), sampleApplication("Rosa@X.test", { answers: { plan: "member" } }))!.id!;
    expect(one<{ user_id: string | null }>("select user_id from applications where id = ?", signedOut).user_id).toBeNull();
    expect(payQuote(db, { t: payToken(signedOut, "member", Date.now()) }, env).year).toBe(FREE(M));
  });

  it("a signed-out founding Business application saves her card for the Business price she is quoted", async () => {
    cohort("nb50");
    const signedOut = submitApplication(as(null), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    const t = payToken(signedOut, "business", Date.now());
    expect(payQuote(db, { t }, env).year).toBe(FREE(B));
    await startSetup(db, { t, period: "year" }, env, Date.now());
    expect(one<{ plan: string }>("select plan from billing_setups where application_id = ?", signedOut).plan).toBe("business_yearly");
  });

  it("no account's standing is quoted for an address two verified accounts share but for case", async () => {
    cohort("nb50");
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('00000000-0000-4000-8000-000000000002', 'N', 'ROSA@x.test', 1, ?, ?)`, AT, AT);
    const signedOut = submitApplication(as(null), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    expect(payQuote(db, { t: payToken(signedOut, "member", Date.now()) }, env)).toEqual({ month: null, year: null });
  });

  it("the welcome quotes the card her start will charge: the newest across her open applications", async () => {
    // The first card is saved at the list price, the second (newer) after her founding cohort was given.
    await saveCard("year");
    cohort("nb50");
    const second = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const { url } = await startSetup(db, { t: payToken(second, "member", Date.now()), period: "year" }, env, Date.now() + 1000);
    fake.complete(url.split("/").pop()!);
    await deliver();
    approve();
    expect(welcome()).toContain(`Your membership: ${FREE(M)}.`);
  });

});

describe("a start never charges a price she did not confirm (the re-confirm ruling)", () => {
  const cohort = (c: string | null) => run("update profiles set founding_cohort = ? where id = ?", c, ROSA);
  const asked = () => db.prepare("select detail from audit_log where kind = 'billing.reconfirm_asked'").all() as { detail: string }[];
  const mails = (app = application) => db.prepare("select recipient, subject, body from outbox where topic = ?").all(`reconfirm:${app}`) as { recipient: string; subject: string; body: string }[];
  const card = (app = application) => adminApplications(as(ADMIN)).find((a) => a.id === app)?.card;
  const quote = (app = application, plan: "member" | "business" = "member") => payQuote(db, { t: payToken(app, plan, Date.now()) }, env);
  const later = () => vi.setSystemTime(Date.now() + 60_000);

  it("lost: a founding cohort cleared after her card was saved takes no payment and asks her to confirm the list price", async () => {
    cohort("nb50");
    await saveCard("year");
    cohort(null);
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(asked()).toHaveLength(1);
    const [mail] = mails();
    expect(mail).toMatchObject({ recipient: "rosa@x.test", subject: "Please confirm your membership price" });
    expect(mail!.body).toContain(`Your price has changed since you saved your card: it was free until January 1, 2028, then ${M}, and it is now ${M}.`);
    expect(mail!.body).toMatch(/https:\/\/club\.test\/join\/pay\?t=/);
    expect(JSON.parse(one<{ look: string }>("select look from outbox where topic = ?", `reconfirm:${application}`).look)).toEqual({ kind: "payment.reconfirm", button: "Save your card" });
    expect(card()).toBe("reconfirm");
    expect(quote().changed).toBe(`Your price has changed since you saved your card: it was free until January 1, 2028, then ${M}, and it is now ${M}.`);
    // Her card stays saved; saving it again on the link confirms the new terms, and that start goes ahead.
    expect(one<{ n: number }>("select count(*) as n from billing_setups where saved_at is not null and superseded_at is null").n).toBe(1);
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(sub().trial_end).toBe(PAID_FROM / 1000);
    expect(view().price).toBe(M);
    expect(card()).toBe("saved");
    expect(quote().changed).toBeUndefined();
  });

  it("lost, signed out: a founding Business card asks the application's own address to confirm Business at the list price", async () => {
    cohort("nb50");
    const signedOut = submitApplication(as(null), sampleApplication("Rosa@X.test", { answers: { plan: "business" } }))!.id!;
    const { url } = await startSetup(db, { t: payToken(signedOut, "business", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    await deliver();
    cohort(null);
    reviewApplication(as(ADMIN), { id: signedOut, status: "approved" });
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(mails(signedOut)).toHaveLength(1);
    expect(mails(signedOut)[0]).toMatchObject({ recipient: "rosa@x.test" });
    expect(mails(signedOut)[0]!.body).toContain(`it was free until January 1, 2028, then ${B}, and it is now ${B}.`);
    expect(JSON.parse(asked()[0]!.detail)).toMatchObject({ application: signedOut, from: "business_yearly", to: "business_yearly" });
    expect(card(signedOut)).toBe("reconfirm");
    expect(quote(signedOut, "business").changed).toContain(`it is now ${B}.`);
  });

  it("gained: a cohort given after her card was saved is not granted until she confirms it", async () => {
    await saveCard("year");
    cohort("nb50");
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(mails()[0]!.body).toContain(`it was ${M}, and it is now free until January 1, 2028, then ${M}.`);
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe(FREE(M));
  });

  it("a list price changed since she saved her card: she is asked, and told the price she was quoted", async () => {
    await saveCard("year");
    run("update billing_setups set terms = json_set(terms, '$.cents', 22500)");
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(mails()[0]!.body).toContain(`it was $225 a year, and it is now ${M}.`);
  });

  it("checks again on a retry: a founding cohort cleared between two tries holds the start and releases its claim", async () => {
    cohort("nb50");
    await saveCard("year");
    approve();
    fake.failNext(503);
    await runBillingJobs(db);
    expect(one("select count(*) as n from subscriptions where status = 'starting'")).toEqual({ n: 1 });
    cohort(null);
    later();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(one("select status from subscriptions")).toEqual({ status: "start_failed" });
    expect(mails()[0]!.body).toContain(`it was free until January 1, 2028, then ${M}, and it is now ${M}.`);
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe(M);
  });

  it("a card she saves to confirm while her start is asking Stripe replaces the held one, and its start goes ahead", async () => {
    cohort("nb50");
    await saveCard("year");
    approve();
    const real = globalThis.fetch;
    let saved = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (!saved && String(input instanceof Request ? input.url : input).includes("/v1/prices")) {
        saved = true;
        cohort(null);
        later();
        await saveCard("year");
      }
      return real(input, init);
    });
    await settle();
    expect(saved).toBe(true);
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe(M);
    expect(mails()).toHaveLength(0);
  });

  it("refuses a Stripe price whose amount is not the one she was quoted, and tells the admins", async () => {
    fake.objects.get("price_member_yearly")!.unit_amount = 27500;
    await member("year");
    expect(stripeSubs()).toHaveLength(0);
    expect(one<{ detail: string }>("select detail from audit_log where kind = 'billing.start_failed'").detail).toContain("price-mismatch");
  });

  it("checks again when the start runs: a cohort cleared after the approval queued it holds the start", async () => {
    cohort("nb50");
    await saveCard("year");
    approve();
    cohort(null);
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(asked()).toHaveLength(1);
    expect(mails()).toHaveLength(1);
  });

  it("dates the link of a card saved while payments were off from when it is read again, not from the card", async () => {
    cohort("nb50");
    approve();
    await settle();
    const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period: "year" }, env, Date.now());
    fake.complete(url.split("/").pop()!);
    const made = [...fake.events];
    await deliver({ ...env, PAYMENTS_ENABLED: "" });
    fake.events.push(...made);
    expect(one<{ n: number }>("select count(*) as n from billing_events where held_at is not null").n).toBeGreaterThan(0);
    cohort(null);
    vi.setSystemTime(Date.now() + 20 * 86_400_000);
    expect(await replayHeldEvents(db, { env })).toBe(true);
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    const [mail] = mails();
    const token = decodeURIComponent(mail!.body.match(/\/join\/pay\?t=([^\s)]+)/)![1]!);
    expect(readPayToken(token, Date.now() + 29 * 86_400_000)).toEqual({ applicationId: application, plan: "member" });
  });

  it("asks once for the same card and terms, however often a start is looked for", async () => {
    cohort("nb50");
    await saveCard("year");
    cohort(null);
    approve();
    await settle();
    expect(startIfOwed(db, ROSA, "card-saved", env)).toBe(false);
    expect(startIfOwed(db, ROSA, "card-saved", env)).toBe(false);
    await settle();
    expect(asked()).toHaveLength(1);
    expect(mails()).toHaveLength(1);
  });

  it("unchanged: the terms she confirmed start as before, with nothing asked", async () => {
    cohort("nb50");
    await member("year");
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe(FREE(M));
    expect(asked()).toHaveLength(0);
    expect(mails()).toHaveLength(0);
    expect(card()).toBe("saved");
  });
});

describe("the portal and Business", () => {
  it("opens Stripe's portal for her customer, returning to her billing page", async () => {
    await member();
    forgetClubPortal();
    const { url } = await billingPortal(as(ROSA), env);
    const session = fake.objects.get(url.split("/").pop()!)!;
    // The club's own configuration, never the account's default, which another business may share (TWCN-18).
    expect(session).toMatchObject({ return_url: "https://club.test/account/billing", configuration: "bpc_club" });
    fake.objects.get("bpc_club")!.active = false;
    forgetClubPortal();
    await expect(billingPortal(as(ROSA), env)).rejects.toMatchObject({ status: 503 });
    forgetClubPortal();
  });

  it("moves Member to Business on the same subscription, and her tier follows Stripe's answer", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("business_yearly");
    expect(tier().tier).toBe("business");
    expect(view()).toMatchObject({ price: B, upgrade: null });
    // What a membership that ends later starts again as.
    expect(one("select json_extract(answers, '$.plan') as plan from applications where id = ?", application)).toEqual({ plan: "business" });
  });

  it("gives her Business when she pays for it, though an admin had set her tier", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    run("update profiles set tier = 'member', tier_source = 'admin' where id = ?", ROSA);
    run("insert into audit_log (at, actor_id, kind, subject_type, subject_id, detail) values (?, ?, 'member.tier-source', 'member', ?, '{}')", AT, ADMIN, ROSA);
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(tier()).toEqual({ tier: "business", tier_source: "payment" });
  });

  it("ends a Business trial month when she pays for Business during it, whatever an admin chose before", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    run("update profiles set tier = 'business', tier_source = 'admin', business_trial_until = '2027-12-01T00:00:00.000Z', business_trial_return = 'member' where id = ?", ROSA);
    run("insert into audit_log (at, actor_id, kind, subject_type, subject_id, detail) values (?, ?, 'member.tier-source', 'member', ?, '{}')", AT, ADMIN, ROSA);
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(tier()).toEqual({ tier: "business", tier_source: "payment" });
    expect(one("select business_trial_until as t from profiles where id = ?", ROSA)).toEqual({ t: null });
  });

  it("an upgrade whose answer was lost is recorded on the next try, and charged once", async () => {
    vi.setSystemTime(PAID_FROM + 5 * 86_400_000);
    await member("year");
    const real = globalThis.fetch;
    let lost = false;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const answer = await real(input, init);
      if (lost || init?.method !== "POST" || !/\/v1\/subscriptions\/sub_/.test(String(input))) return answer;
      lost = true;
      return new Response(JSON.stringify({ error: { type: "api_error" } }), { status: 500, headers: { "content-type": "application/json" } });
    });
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ code: "PAYMENT_UNAVAILABLE" });
    fake.events.splice(0);
    const invoices = () => [...fake.objects.values()].filter((o) => o.object === "invoice").length;
    const made = invoices();
    expect(await upgradeToBusiness(as(ROSA), env)).toEqual({ upgraded: true });
    expect(invoices()).toBe(made);
    expect(one("select count(*) as n from audit_log where kind = 'billing.upgraded'")).toEqual({ n: 1 });
    await settle();
    expect(tier().tier).toBe("business");
  });

  it("a move to Business paid later on Stripe's page is logged once, from its event", async () => {
    vi.setSystemTime(PAID_FROM + 5 * 86_400_000);
    await member("year");
    // Stripe changed the plan after the invoice was paid there: nothing on the site was pressed.
    const business = [...fake.objects.values()].find((o) => o.object === "price" && o.lookup_key === "business_yearly")!;
    (sub().items as { data: { price: unknown }[] }).data[0]!.price = business;
    const event = (id: string) => fake.events.push({ id, type: "customer.subscription.updated", created: Math.floor(Date.now() / 1000), data: { object: structuredClone(sub()) } } as never);
    event("evt_later_1");
    await settle();
    event("evt_later_2");
    await settle();
    expect(tier().tier).toBe("business");
    expect(one("select count(*) as n from audit_log where kind = 'billing.upgraded'")).toEqual({ n: 1 });
    expect(one("select json_extract(answers, '$.plan') as plan from applications where id = ?", application)).toEqual({ plan: "business" });
  });

  it("leaves her on Member when Stripe can't collect the upgrade", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    fake.objects.get(String(sub().default_payment_method))!.declined = true;
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 402, code: "PAYMENT_NEEDED" });
    await settle();
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("member_yearly");
    expect(tier().tier).toBe("member");
    // Her membership is paid: the mail is about the move, and promises no other try.
    const { subject, body } = one<{ subject: string; body: string }>("select subject, body from outbox where topic like 'payment:%' order by id desc limit 1");
    expect(subject).toBe("Your move to Business didn’t go through");
    expect(body).toContain("Your membership goes on as it is.");
    expect(body).not.toMatch(/try again/);
  });

  it("says a free month of Business runs, and until when", async () => {
    await member("year");
    run("update profiles set tier = 'business', tier_source = 'admin', business_trial_until = '2027-02-01T00:00:00.000Z', business_trial_return = 'payment' where id = ?", ROSA);
    expect(view()).toMatchObject({ tier: "business", trialUntil: Date.parse("2027-02-01T00:00:00Z") });
  });

  it("tries again with a new request once her card is fixed, voiding the failed try's invoice so it's paid once", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    const card = fake.objects.get(String(sub().default_payment_method))!;
    card.declined = true;
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 402, code: "PAYMENT_NEEDED" });
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 402, code: "PAYMENT_NEEDED" });
    card.declined = false;
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    const upgrades = [...fake.objects.values()].filter((o) => o.object === "invoice" && o.amount_due === PLANS.business_yearly.cents - PLANS.member_yearly.cents);
    expect(upgrades.map((i) => i.status)).toEqual(["void", "void", "paid"]);
    const topics = upgrades.map((i) => `payment:${String(i.id)}`);
    expect(db.prepare(`select topic from outbox where topic in (${topics.map(() => "?").join(", ")})`).all(...topics)).toEqual([]);
    for (const e of fake.events.filter((e) => e.type === "invoice.payment_failed" && topics.includes(`payment:${String(e.data.object.id)}`))) {
      run("delete from billing_events where stripe_event_id = ?", e.id);
      await fake.resend(e.id);
    }
    await settle();
    expect(db.prepare(`select topic from outbox where topic in (${topics.map(() => "?").join(", ")})`).all(...topics)).toEqual([]);
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("business_yearly");
    expect(sub().pending_update).toBeUndefined();
    expect(tier().tier).toBe("business");
  });

  it("opens the portal for her subscription's customer", async () => {
    await member();
    const customer = one<{ stripe_customer_id: string }>("select stripe_customer_id from subscriptions").stripe_customer_id;
    run("update billing_customers set user_id = null");
    const { url } = await billingPortal(as(ROSA), env);
    expect(fake.objects.get(url.split("/").pop()!)).toMatchObject({ customer });
  });

  it("gives the founding cohorts Business at its list price, and keeps their free 2027", async () => {
    run("update profiles set founding_cohort = 'nb50' where id = ?", ROSA);
    await member("year");
    expect(view().upgrade).toEqual({ price: B });
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(sub()).toMatchObject({ status: "trialing", trial_end: FOUNDING_TRIAL_END / 1000 });
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("business_yearly");
  });

  it("pressed again in a tab left open since she moved, says it is done, with nothing asked of Stripe", async () => {
    vi.setSystemTime(PAID_FROM + 9 * 86_400_000);
    await member("year");
    run("update subscriptions set plan = 'business_yearly' where user_id = ?", ROSA);
    const asked = vi.spyOn(globalThis, "fetch");
    expect(await upgradeToBusiness(as(ROSA), env)).toEqual({ upgraded: true });
    expect(asked).not.toHaveBeenCalled();
  });

  it("refuses an upgrade while her membership is ending", async () => {
    await member();
    await cancelMembership(as(ROSA), env);
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 409, code: "NO_UPGRADE" });
  });
});
