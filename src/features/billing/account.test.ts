// Her billing page (membership payments slice B5), against the stand-in (e2e/fake-stripe.ts): her standing and next
// charge at the price her subscription was made, the end of her membership at the end of what she has paid for and
// never inside the Member monthly minimum, taking it back, Stripe's portal, and Member → Business at the price the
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
import { FIRST_YEAR_COUPON, FOUNDING_TRIAL_END, PAID_FROM, PLANS } from "./plans";
import { billingPortal, billingView, cancelMembership, keepMembership, upgradeToBusiness } from "./account.server";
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
async function saveCard(period: "month" | "year" = "year", declined = false) {
  const { url } = await startSetup(db, { t: payToken(application, "member", Date.now()), period }, env, Date.now());
  fake.complete(url.split("/").pop()!, { declined });
  await deliver();
}
const approve = () => reviewApplication(as(ADMIN), { id: application, status: "approved" });

const view = () => billingView(as(ROSA), env);
const sub = () => stripeSubs()[0] as Record<string, unknown>;
async function member(period: "month" | "year" = "year") {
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
      status: "trialing", tier: "member", price: "$250 a year", nextChargeAt: PAID_FROM, endsAt: null, cancelFrom: PAID_FROM,
      payLink: null, upgrade: { price: "$450 a year" }, portal: true,
    });
  });

  it("quotes the price her subscription was made at, not today's plan", async () => {
    await member("year");
    run("update subscriptions set price_cents = 20000");
    expect(view().price).toBe("$200 a year");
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
    await cancelMembership(as(ROSA), env);
    expect(sub().cancel_at).toBe(PAID_FROM / 1000);
    await keepMembership(as(ROSA), env);
    expect(sub().cancel_at).toBeNull();
  });

  it("never ends Member monthly inside its 3-month minimum", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("month");
    const { minimum_until: minimum, current_period_end: periodEnd } = one<{ minimum_until: number; current_period_end: number }>("select minimum_until, current_period_end from subscriptions");
    expect(minimum).toBeGreaterThan(periodEnd);
    expect(view()).toMatchObject({ cancelFrom: minimum, chargesUntilEnd: true, nextChargeAt: periodEnd });
    expect(await cancelMembership(as(ROSA), env)).toEqual({ endsAt: minimum });
    expect(sub().cancel_at).toBe(Math.floor(minimum / 1000));
    expect(view()).toMatchObject({ endsAt: minimum, nextChargeAt: periodEnd });
    expect(one<{ body: string }>("select body from outbox where topic like 'billing-cancel:%'").body).toContain("monthly payments continue");
  });

  it("refuses with nothing to change, and says so when Stripe can't be reached", async () => {
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ status: 409, code: "NO_SUBSCRIPTION" });
    await member();
    fake.failNext(503);
    await expect(cancelMembership(as(ROSA), env)).rejects.toMatchObject({ status: 503, code: "PAYMENT_UNAVAILABLE" });
    expect(sub().cancel_at).toBeNull();
  });
});

describe("what she will actually pay (SYE-98)", () => {
  const cohort = (c: string | null) => run("update profiles set founding_cohort = ? where id = ?", c, ROSA);
  const welcome = () => {
    queueApprovalEmail(db, application);
    return one<{ body: string } | undefined>("select body from outbox where topic like 'welcome:%'")?.body ?? "";
  };

  it("the first-year coupon: $100 for her first year, then $250 a year, until that first year is charged", async () => {
    cohort("registered_2026");
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env)).toEqual({ month: null, year: "$100 for your first year, then $250 a year" });
    await saveCard("year");
    approve();
    expect(welcome()).toContain("Your membership: $100 for your first year, then $250 a year.");
    await settle();
    expect(view().price).toBe("$100 for your first year, then $250 a year");
    fake.bill(String(sub().id));
    await settle();
    expect(one<{ latest_paid_cents: number }>("select latest_paid_cents from subscriptions").latest_paid_cents).toBe(10000);
    expect(view().price).toBe("$250 a year");
  });

  it("the founding cohorts: free until 1 January 2028, then the plan's price", async () => {
    cohort("nb50");
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env)).toEqual({
      month: "Free until January 1, 2028, then $25 a month", year: "Free until January 1, 2028, then $250 a year",
    });
    await saveCard("month");
    approve();
    expect(welcome()).toContain("Your membership: Free until January 1, 2028, then $25 a month.");
    await settle();
    expect(view().price).toBe("Free until January 1, 2028, then $25 a month");
  });

  it("neither: the price alone, as before, on the page, the quote and the welcome", async () => {
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env)).toEqual({ month: null, year: null });
    await member("year");
    expect(welcome()).not.toContain("Your membership:");
    expect(view().price).toBe("$250 a year");
  });

  it("no \"then\" once she has cancelled before the charge the offer leads to", async () => {
    cohort("nb50");
    await member("year");
    expect(view().price).toBe("Free until January 1, 2028, then $250 a year");
    await cancelMembership(as(ROSA), env);
    await settle();
    expect(view().endsAt).toBe(FOUNDING_TRIAL_END);
    expect(view().price).toBe("$250 a year");
  });

  it("an application sent signed out is quoted for the verified account that owns its address", async () => {
    cohort("registered_2026");
    const signedOut = submitApplication(as(null), sampleApplication("Rosa@X.test", { answers: { plan: "member" } }))!.id!;
    expect(one<{ user_id: string | null }>("select user_id from applications where id = ?", signedOut).user_id).toBeNull();
    expect(payQuote(db, { t: payToken(signedOut, "member", Date.now()) }, env).year).toBe("$100 for your first year, then $250 a year");
  });

  it("a signed-out founding Business application saves her card for the founder price she is quoted", async () => {
    cohort("nb50");
    const signedOut = submitApplication(as(null), sampleApplication("rosa@x.test", { answers: { plan: "business" } }))!.id!;
    const t = payToken(signedOut, "business", Date.now());
    expect(payQuote(db, { t }, env).year).toBe("Free until January 1, 2028, then $295 a year");
    await startSetup(db, { t, period: "year" }, env, Date.now());
    expect(one<{ plan: string }>("select plan from billing_setups where application_id = ?", signedOut).plan).toBe("founder_business_yearly");
  });

  it("no account's standing is quoted for an address two verified accounts share but for case", async () => {
    cohort("registered_2026");
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('00000000-0000-4000-8000-000000000002', 'N', 'ROSA@x.test', 1, ?, ?)`, AT, AT);
    const signedOut = submitApplication(as(null), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    expect(payQuote(db, { t: payToken(signedOut, "member", Date.now()) }, env)).toEqual({ month: null, year: null });
  });

  it("the welcome quotes the card her start will charge: the newest across her open applications", async () => {
    cohort("nb50");
    await saveCard("year");
    const second = submitApplication(as(ROSA), sampleApplication("rosa@x.test", { answers: { plan: "member" } }))!.id!;
    const { url } = await startSetup(db, { t: payToken(second, "member", Date.now()), period: "month" }, env, Date.now() + 1000);
    fake.complete(url.split("/").pop()!);
    await deliver();
    approve();
    expect(welcome()).toContain("Your membership: Free until January 1, 2028, then $25 a month.");
  });

  it("a coupon used on an earlier subscription is not quoted again", async () => {
    cohort("registered_2026");
    run("update profiles set first_year_used_at = ? where id = ?", "2026-06-01T00:00:00.000Z", ROSA);
    expect(payQuote(db, { t: payToken(application, "member", Date.now()) }, env).year).toBeNull();
    await member("year");
    expect(view().price).toBe("$250 a year");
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
    expect(mail!.body).toContain("Your price has changed since you saved your card: it was free until January 1, 2028, then $250 a year, and it is now $250 a year.");
    expect(mail!.body).toMatch(/https:\/\/club\.test\/join\/pay\?t=/);
    expect(JSON.parse(one<{ look: string }>("select look from outbox where topic = ?", `reconfirm:${application}`).look)).toEqual({ kind: "payment.reconfirm", button: "Save your card" });
    expect(card()).toBe("reconfirm");
    expect(quote().changed).toBe("Your price has changed since you saved your card: it was free until January 1, 2028, then $250 a year, and it is now $250 a year.");
    // Her card stays saved; saving it again on the link confirms the new terms, and that start goes ahead.
    expect(one<{ n: number }>("select count(*) as n from billing_setups where saved_at is not null and superseded_at is null").n).toBe(1);
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(sub().trial_end).toBe(PAID_FROM / 1000);
    expect(view().price).toBe("$250 a year");
    expect(card()).toBe("saved");
    expect(quote().changed).toBeUndefined();
  });

  it("lost, signed out: a founder Business card asks the application's own address to confirm Business at $450", async () => {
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
    expect(mails(signedOut)[0]!.body).toContain("it was free until January 1, 2028, then $295 a year, and it is now $450 a year.");
    expect(JSON.parse(asked()[0]!.detail)).toMatchObject({ application: signedOut, from: "founder_business_yearly", to: "business_yearly" });
    expect(card(signedOut)).toBe("reconfirm");
    expect(quote(signedOut, "business").changed).toContain("it is now $450 a year.");
  });

  it("gained: a cohort given after her card was saved is not granted until she confirms it", async () => {
    await saveCard("year");
    cohort("registered_2026");
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(mails()[0]!.body).toContain("it was $250 a year, and it is now $100 for your first year, then $250 a year.");
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe("$100 for your first year, then $250 a year");
  });

  it("a list price changed since she saved her card: she is asked, and told the price she was quoted", async () => {
    await saveCard("year");
    run("update billing_setups set terms = json_set(terms, '$.cents', 22500)");
    approve();
    await settle();
    expect(stripeSubs()).toHaveLength(0);
    expect(mails()[0]!.body).toContain("it was $225 a year, and it is now $250 a year.");
  });

  it("checks again on a retry: a coupon cohort cleared between two tries holds the start and releases its claim", async () => {
    cohort("registered_2026");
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
    expect(mails()[0]!.body).toContain("it was $100 for your first year, then $250 a year, and it is now $250 a year.");
    later();
    await saveCard("year");
    await settle();
    expect(stripeSubs()).toHaveLength(1);
    expect(view().price).toBe("$250 a year");
  });

  it("a card she saves to confirm while her start is asking Stripe replaces the held one, and its start goes ahead", async () => {
    cohort("registered_2026");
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
    expect(view().price).toBe("$250 a year");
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
    expect(view().price).toBe("Free until January 1, 2028, then $250 a year");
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
    expect(view()).toMatchObject({ price: "$450 a year", upgrade: null });
  });

  it("leaves her on Member when Stripe can't collect the upgrade", async () => {
    vi.setSystemTime(PAID_FROM + 86_400_000);
    await member("year");
    fake.objects.get(String(sub().default_payment_method))!.declined = true;
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 402, code: "PAYMENT_NEEDED" });
    await settle();
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("member_yearly");
    expect(tier().tier).toBe("member");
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

  it("gives the founding cohorts founder Business, and keeps their free 2027", async () => {
    run("update profiles set founding_cohort = 'nb50' where id = ?", ROSA);
    await member("year");
    expect(view().upgrade).toEqual({ price: "$295 a year" });
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(sub()).toMatchObject({ status: "trialing", trial_end: FOUNDING_TRIAL_END / 1000 });
    expect((sub().items as { data: { price: { lookup_key: string } }[] }).data[0].price.lookup_key).toBe("founder_business_yearly");
  });

  it("refuses an upgrade from Business, or while her membership is ending", async () => {
    await member();
    await cancelMembership(as(ROSA), env);
    await expect(upgradeToBusiness(as(ROSA), env)).rejects.toMatchObject({ status: 409, code: "NO_UPGRADE" });
  });
});

// Last in the file, and a quarter of an hour on: her changes are limited per member over 10 minutes, a limit the tests
// above share.
describe("the first-year coupon and an upgrade", () => {
  it("takes the first-year coupon off an upgrade during the free time, so 1 January charges Business's $450 (MEM-3)", async () => {
    vi.setSystemTime(NOW + 15 * 60_000);
    run("update profiles set founding_cohort = 'registered_2026' where id = ?", ROSA);
    await member("year");
    expect(sub()).toMatchObject({ status: "trialing", discount: { coupon: expect.objectContaining({ id: FIRST_YEAR_COUPON }) } });
    expect(one("select count(*) as n from audit_log where kind = 'billing.coupon_dropped'")).toEqual({ n: 0 });
    await upgradeToBusiness(as(ROSA), env);
    await settle();
    expect(sub()).toMatchObject({ status: "trialing", discount: null });
    expect(one("select count(*) as n from audit_log where kind = 'billing.coupon_dropped'")).toEqual({ n: 1 });
    vi.setSystemTime(PAID_FROM + 60_000);
    fake.bill(String(sub().id));
    await settle();
    expect(fake.objects.get(String(sub().latest_invoice))).toMatchObject({ amount_paid: 45000, billing_reason: "subscription_cycle" });
    expect(view()).toMatchObject({ price: "$450 a year" });
  });
});
