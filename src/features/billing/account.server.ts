// Server-only: her own billing page, /account/billing (membership payments slice B5, SYE-57). What she reads is her
// subscription as last synced from Stripe and the price it was made at (`subscriptionPrice`, never PLANS for a
// subscription she has); what she can do is ask for the end of her membership at the end of what she has paid for (and
// never inside the Member monthly minimum), take that back, open Stripe's portal for her card and invoices, and move
// Member up to Business (the founder price when her cohort has it, chosen here). Nothing here takes a tier, a price, an
// amount or a plan from the browser, and her tier still follows only Stripe's answer, through `applySubscription`.
import { logAudit } from "@/server/audit-log";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { requireSession } from "@/server/guard";
import { notify } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { HttpError, rateLimit } from "@/server/request";
import { changePrice, clubPortalConfiguration, createPortalSession, forgetClubPortal, paymentsEnabled, pricesByLookupKey, retrieveSubscription, setCancelAt, voidInvoice, type StripeSubscription } from "@/server/stripe.server";
import { payPath, payToken } from "./pay-link.server";
import { isAppliedPlan, type AppliedPlan } from "@/features/membership/plans";
import { isObject } from "@/server/validate";
import { PLANS, POLICY, isPlanKey, planFor, type Cohort, type PlanKey, type Tier } from "./plans";
import { formatPrice, priceWording } from "./price";
import { changedTerms, planOffer, subscriptionOffer, subscriptionPrice } from "./price.server";
import { appliedPlan, decided, usableSetup } from "./start.server";
import type { BillingStatus, BillingView } from "./billing-view";
import { LIVE, applySubscription, upgradeLogged } from "./sync.server";

type Env = Record<string, string | undefined>;
const LIVE_SQL = `(${LIVE.map((s) => `'${s}'`).join(", ")})`;
/** The statuses in which she holds a subscription she can end, keep or upgrade. */
const STANDING = ["trialing", "active", "past_due"] as const;


type Sub = {
  id: number; stripe_subscription_id: string | null; stripe_customer_id: string; plan: PlanKey; status: string;
  current_period_end: number | null; trial_end: number | null; cancel_at: number | null; minimum_until: number | null;
};

const mine = (db: DB, userId: string) => db.prepare(`select id, stripe_subscription_id, stripe_customer_id, plan, status, current_period_end, trial_end,
  cancel_at, minimum_until from subscriptions where user_id = ? and status in ${LIVE_SQL} order by id desc limit 1`).get(userId) as Sub | undefined;

const standing = (db: DB, userId: string) => db.prepare("select status, tier, founding_cohort, nonprofit_verified_at, business_trial_until from profiles where id = ?").get(userId) as
  { status: string; tier: Tier; founding_cohort: Cohort | null; nonprofit_verified_at: string | null; business_trial_until: string | null } | undefined;

/** The end she can ask for now: the period's end (a trial's end while trialing), never inside the minimum. */
const earliestEnd = (sub: Sub) => {
  const periodEnd = sub.status === "trialing" ? sub.trial_end ?? sub.current_period_end : sub.current_period_end;
  return periodEnd === null ? null : Math.max(periodEnd, sub.minimum_until ?? 0);
};

/** Her next charge: a trial's end, else the period's end; none once her membership ends by then. */
const nextCharge = (sub: Sub) => {
  const at = sub.status === "trialing" ? sub.trial_end ?? sub.current_period_end : sub.current_period_end;
  return at !== null && (sub.cancel_at === null || sub.cancel_at > at) ? at : null;
};

/** Whether ending at `at` still leaves charges before then (the Member monthly minimum reaches past this period). */
const chargesBefore = (sub: Sub, at: number) => {
  const next = nextCharge({ ...sub, cancel_at: at });
  return next !== null && next < at;
};

/**
 * How many times this has happened to the subscription: a new generation for Stripe's idempotency key, so asking to
 * end again after keeping it is a new request, not the first one replayed.
 */
const times = (db: DB, kind: string, sub: number) =>
  (db.prepare("select count(*) as n from audit_log where kind = ? and json_extract(detail, '$.subscription') = ?").get(kind, sub) as { n: number }).n;

/** Business for her, at the period she pays now; null when she isn't on Member or has no such plan. */
function upgradePlan(db: DB, userId: string, sub: Sub | undefined): PlanKey | null {
  if (!sub?.stripe_subscription_id || !(STANDING as readonly string[]).includes(sub.status) || sub.cancel_at !== null) return null;
  if (!isPlanKey(sub.plan) || PLANS[sub.plan].tier !== "member") return null; // a retired plan (monthly, before 2026-12-15) has no upgrade here
  const p = standing(db, userId);
  return planFor("business", PLANS[sub.plan].period, { cohort: p?.founding_cohort ?? null, nonprofitVerified: !!p?.nonprofit_verified_at });
}

/** The application her start follows (appliedPlan's): her newest approved one, else her newest open one. */
const ownApplication = (db: DB, userId: string) => db.prepare(`select id, answers from applications where user_id = ? and closed_as is null and status <> 'declined'
  order by status = 'approved' desc, created_at desc, id desc limit 1`).get(userId) as { id: string; answers: string } | undefined;

const CHOICES: Record<AppliedPlan, PlanKey> = { member: "member_yearly", business: "business_yearly" };

/** What her page says beside "none" (`BillingView.why`). */
function whyNot(db: DB, userId: string, status: string, live: boolean, setup: ReturnType<typeof usableSetup>, now: number): BillingView["why"] {
  if (live) return undefined;
  if (!setup) return db.prepare("select 1 from subscriptions where user_id = ? and stripe_subscription_id is not null and status <> 'incomplete_expired'").get(userId) ? "ended" : undefined;
  if (status !== "approved") return undefined;
  // Made an admin while her application waits: nothing failed, it waits for its approval (`startIfOwed`).
  if (!decided(db, userId)) return undefined;
  if (changedTerms(db, userId, setup, now)) return "terms";
  return db.prepare("select 1 from billing_jobs where user_id = ? and kind = 'start_subscription' and status in ('queued', 'running')").get(userId) ? "setup" : "failed";
}

/** Her billing page, from what is stored: no call to Stripe. */
export function billingView({ db, actor }: Ctx, env: Env = process.env, now = Date.now()): BillingView {
  const me = requireSession(actor);
  const p = standing(db, me.id);
  const off: BillingView = { enabled: false, status: "none", tier: p?.tier ?? "guest", price: null, nextChargeAt: null, endsAt: null, cancelFrom: null, chargesUntilEnd: false, payLink: null, choices: [], cardSaved: false, upgrade: null, portal: false };
  if (!paymentsEnabled(env) || !p) return off;
  const sub = mine(db, me.id);
  const price = subscriptionPrice(db, me.id);
  const holding = !!sub?.stripe_subscription_id && (STANDING as readonly string[]).includes(sub.status);
  const applied = appliedPlan(db, me.id);
  const setup = !sub && p.status !== "declined" && applied ? usableSetup(db, me.id) : undefined;
  const card = !!setup;
  const offer = setup && isPlanKey(setup.plan) ? planOffer(p, setup.plan, now) : null;
  const free = offer && "freeUntil" in offer ? offer.freeUntil : undefined;
  const why = whyNot(db, me.id, p.status, !!sub, setup, now);
  let payLink: string | null = null;
  // A card that can't be charged as it is (new terms, a start that gave up) is saved again there.
  if (!sub && p.status !== "declined" && applied && (!card || why === "terms" || why === "failed")) {
    // The application her start would follow (appliedPlan's), with its own plan in the link.
    const app = ownApplication(db, me.id);
    const plan = app ? (JSON.parse(app.answers) as { plan?: unknown }).plan : undefined;
    if (app && plan === applied) payLink = payPath(payToken(app.id, applied, now));
  }
  const up = upgradePlan(db, me.id, sub);
  const cancelFrom = holding && sub!.cancel_at === null ? earliestEnd(sub!) : null;
  return {
    enabled: true,
    status: sub ? (sub.status as BillingStatus) : "none",
    tier: p.tier,
    ...(p.business_trial_until ? { trialUntil: Date.parse(p.business_trial_until) } : {}),
    price: price && sub && price.plan === sub.plan ? priceWording(price, subscriptionOffer(db, me.id)) : null,
    // While a payment is past due that one is next: Stripe is trying it again, on days it doesn't say.
    nextChargeAt: holding && sub!.status !== "past_due" ? nextCharge(sub!) : null,
    endsAt: holding ? sub!.cancel_at : null,
    cancelFrom,
    payLink,
    choices: !sub && !card && p.status !== "declined" && ownApplication(db, me.id) ? (Object.keys(CHOICES) as AppliedPlan[]).filter((plan) => plan !== applied)
      .map((plan) => ({ plan, price: priceWording({ cents: PLANS[CHOICES[plan]].cents, currency: "usd", period: "year" }, planOffer(p, CHOICES[plan], now)) })) : [],
    cardSaved: card,
    ...(free ? { freeUntil: free } : {}),
    ...(why ? { why } : {}),
    upgrade: up ? { price: formatPrice({ cents: PLANS[up].cents, currency: "usd", period: PLANS[up].period }) } : null,
    portal: !!(db.prepare("select 1 from subscriptions where user_id = ? and stripe_subscription_id is not null").get(me.id)
      ?? db.prepare("select 1 from billing_customers where user_id = ? and stripe_customer_id is not null").get(me.id)),
    chargesUntilEnd: cancelFrom !== null && chargesBefore(sub!, cancelFrom),
  };
}

const UNAVAILABLE = () => new HttpError("We couldn’t reach our payment provider just now. Please try again in a few minutes.", 503, "PAYMENT_UNAVAILABLE");
const NOTHING = () => new HttpError("There’s no membership payment to change here.", 409, "NO_SUBSCRIPTION");

/** 10 plan choices per member per 10 minutes: each writes, none calls Stripe. */
const allowChoice = rateLimit(10, 10 * 60 * 1000);

/** 10 billing changes or portal openings per member per 10 minutes: each one calls Stripe. */
const allow = rateLimit(10, 10 * 60 * 1000);

/**
 * The minute, in each change's key: a double press is one request, and a later try is a new one, since Stripe gives a
 * 5xx it kept under a key back for a day. Each change is safe to ask twice: an end date is set, not added, and a move to
 * Business reads the subscription first.
 */
const minute = () => Math.floor(Date.now() / 60_000);

/** Her live subscription she may act on, or a refusal: payments on, signed in, at Stripe, not already ending. */
function actOn(c: Ctx, env: Env): { userId: string; sub: Sub & { stripe_subscription_id: string } } {
  const me = requireSession(c.actor);
  if (!paymentsEnabled(env)) throw new HttpError("Payments aren’t open yet.", 404);
  if (!allow(me.id)) throw new HttpError("Too many changes in a short time. Please try again in a few minutes.", 429);
  const sub = mine(c.db, me.id);
  if (!sub?.stripe_subscription_id || !(STANDING as readonly string[]).includes(sub.status)) throw NOTHING();
  return { userId: me.id, sub: sub as Sub & { stripe_subscription_id: string } };
}

/**
 * She chooses a paid plan from her billing page (owner's decision, 2026-12-23: anyone may subscribe), as most members
 * joined before plans existed. It is written on the application her start follows and answers step 5's link, where she
 * saves her card; refused once she has a subscription or a card, which other actions change.
 */
export function choosePlan(c: Ctx, input: unknown, env: Env = process.env, now = Date.now()): { url: string } {
  const { db } = c;
  const me = requireSession(c.actor);
  if (!paymentsEnabled(env)) throw new HttpError("Payments aren’t open yet.", 404);
  if (!isObject(input) || !isAppliedPlan(input.plan)) throw new HttpError("Please choose Member or Business.", 400, "INVALID");
  if (!allowChoice(me.id)) throw new HttpError("Too many changes in a short time. Please try again in a few minutes.", 429);
  const plan = input.plan;
  return tx(db, () => {
    const app = ownApplication(db, me.id);
    if (!app || standing(db, me.id)?.status === "declined") throw new HttpError("Please apply first, then choose your plan.", 409, "NO_APPLICATION");
    if (mine(db, me.id) || usableSetup(db, me.id)) throw new HttpError("Your membership payment is already set up.", 409, "ALREADY_SET_UP");
    if ((JSON.parse(app.answers) as { plan?: unknown }).plan !== plan) {
      db.prepare("update applications set answers = json_set(answers, '$.plan', ?) where id = ?").run(plan, app.id);
      logAudit(db, { actor: me.id, kind: "billing.plan_chosen", subject: { type: "member", id: me.id }, detail: { application: app.id, plan } });
    }
    return { url: payPath(payToken(app.id, plan, now)) };
  });
}

const day = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

/** Stripe's answer, stored through the one function that sets a tier from payment, with her own record of the change. */
function record(db: DB, userId: string, sub: StripeSubscription, kind: string, detail: Record<string, string | number | null>, email?: { subject: string; text: string; topic: string }) {
  tx(db, () => {
    applySubscription(db, sub);
    // Her move to Business is one row, though Stripe's sync may have heard of it first (sync.server.ts).
    if (kind !== "billing.upgraded" || !upgradeLogged(db, Number(detail.subscription))) logAudit(db, { actor: userId, kind, subject: { type: "member", id: userId }, detail });
    if (email) {
      const to = (db.prepare(`select email from "user" where id = ?`).get(userId) as { email: string } | undefined)?.email;
      if (to) notify(db, { kind: "payment.cancel_confirmed", to, userId, ...email });
    }
  });
}

/**
 * "Cancel membership": Stripe's `cancel_at` at the end of what she has paid for, never inside the Member monthly
 * minimum. She keeps her tier until then; an email confirms the date. Returns that date.
 */
export async function cancelMembership(c: Ctx, env: Env = process.env): Promise<{ endsAt: number }> {
  const { userId, sub } = actOn(c, env);
  if (sub.cancel_at !== null) return { endsAt: sub.cancel_at };
  const at = earliestEnd(sub);
  if (at === null) throw NOTHING();
  const done = await setCancelAt(sub.stripe_subscription_id, at, `cancel-at:${sub.id}:${times(c.db, "billing.cancel_withdrawn", sub.id)}:${at}:${minute()}`, { env });
  if (!done.ok) throw UNAVAILABLE();
  record(c.db, userId, done.data, "billing.cancel_requested", { subscription: sub.id, at }, {
    topic: `billing-cancel:${sub.id}`,
    subject: "Your membership will end",
    text: [
      chargesBefore(sub, at)
        ? `You asked to end your membership. Your plan has a minimum term, so your monthly payments continue until it ends on ${day(at)}, and nothing is charged after that.`
        : sub.status === "past_due"
          ? `You asked to end your membership. It ends on ${day(at)}. Your last payment didn’t go through and is still due: Stripe will try it again. If it never goes through, your membership ends sooner. Nothing else is charged.`
          : `You asked to end your membership. It stays active until ${day(at)}, and nothing more is charged.`,
      "", `Changed your mind? Choose "Keep my membership" before then: ${appUrl(env)}/account/billing`,
      "", `Questions? Write to ${POLICY.cancelAddress}.`,
    ].join("\n"),
  });
  return { endsAt: at };
}

/** "Keep my membership": takes back her request to end, before the end comes. */
export async function keepMembership(c: Ctx, env: Env = process.env): Promise<{ kept: true }> {
  const { userId, sub } = actOn(c, env);
  if (sub.cancel_at === null) return { kept: true };
  const done = await setCancelAt(sub.stripe_subscription_id, null, `keep:${sub.id}:${times(c.db, "billing.cancel_requested", sub.id)}:${minute()}`, { env });
  if (!done.ok) throw UNAVAILABLE();
  record(c.db, userId, done.data, "billing.cancel_withdrawn", { subscription: sub.id });
  return { kept: true };
}

/** Stripe's customer portal for her card and invoices (cancellation is off there), returning to her billing page. */
export async function billingPortal(c: Ctx, env: Env = process.env, now = Date.now()): Promise<{ url: string }> {
  const me = requireSession(c.actor);
  if (!paymentsEnabled(env)) throw new HttpError("Payments aren’t open yet.", 404);
  if (!allow(me.id)) throw new HttpError("Too many changes in a short time. Please try again in a few minutes.", 429);
  // Her subscription's customer (its card and invoices), else her account's.
  const customer = (c.db.prepare(`select stripe_customer_id from subscriptions where user_id = ? and stripe_subscription_id is not null
    order by status in ${LIVE_SQL} desc, id desc limit 1`).get(me.id)
    ?? c.db.prepare("select stripe_customer_id from billing_customers where user_id = ? and stripe_customer_id is not null").get(me.id)) as { stripe_customer_id: string } | undefined;
  if (!customer) throw NOTHING();
  // The club's own portal configuration, never the account's default (TWCN-18): with none, the portal stays shut.
  const configuration = await clubPortalConfiguration({ env });
  if (!configuration.ok) throw UNAVAILABLE();
  if (!configuration.data) {
    console.warn("[stripe] no club portal configuration: run scripts/stripe-setup.ts");
    throw new HttpError("Card and invoices aren’t available just now. Please try again later.", 503);
  }
  const made = await createPortalSession({ customer: customer.stripe_customer_id, returnUrl: `${appUrl(env)}/account/billing`, configuration: configuration.data },
    `portal:${me.id}:${Math.floor(now / 60_000)}`, { env });
  if (!made.ok) {
    if (made.code === "invalid-request") forgetClubPortal();
    throw UNAVAILABLE();
  }
  return { url: made.data.url };
}

/**
 * Member → Business: the same subscription moves to Business at the period she pays now (founder Business for the
 * founding cohorts, chosen here), prorated and charged now; a trial keeps its end, so 2027 stays free for the founding
 * cohorts. Her tier follows Stripe's answer. Each try after one whose card failed is a new request to Stripe (its key
 * counts the failures, so a retry isn't the failure replayed), and voids the failed try's open invoice first, so the
 * move is never paid for twice; an invoice paid meanwhile has already moved her.
 */
export async function upgradeToBusiness(c: Ctx, env: Env = process.env): Promise<{ upgraded: true }> {
  const { userId, sub } = actOn(c, env);
  // Pressed in a tab left open since she moved: it is done already.
  if (isPlanKey(sub.plan) && PLANS[sub.plan].tier === "business") return { upgraded: true };
  const plan = upgradePlan(c.db, userId, sub);
  if (!plan) throw new HttpError("Your membership can’t move to Business from here. Write to us and we’ll help.", 409, "NO_UPGRADE");
  const current = await retrieveSubscription(sub.stripe_subscription_id, { env });
  if (!current.ok) throw UNAVAILABLE();
  const item = current.data.items.data[0];
  // An earlier try that landed without an answer: she has moved already, so only the record is missing.
  if (item?.price.lookup_key === plan && !current.data.pending_update) {
    record(c.db, userId, current.data, "billing.upgraded", { subscription: sub.id, from: sub.plan, to: plan });
    return { upgraded: true };
  }
  if (!item?.id || !isPlanKey(item.price.lookup_key) || PLANS[item.price.lookup_key].tier !== "member") throw NOTHING();
  const prices = await pricesByLookupKey([plan], { env });
  const price = prices.ok ? prices.data.data.find((p) => p.lookup_key === plan) : undefined;
  if (!price) throw UNAVAILABLE();
  const tries = times(c.db, "billing.upgrade_pending", sub.id);
  const open = current.data.latest_invoice;
  if (current.data.pending_update && typeof open === "object" && open?.status === "open") {
    const voided = await voidInvoice(open.id, `upgrade-void:${open.id}`, { env });
    if (!voided.ok) throw UNAVAILABLE();
    retireEmails(c.db, `payment:${open.id.slice(0, 100)}`);
  }
  const done = await changePrice(sub.stripe_subscription_id, { item: item.id, priceId: price.id }, `upgrade:${sub.id}:${plan}:${tries}:${minute()}`, { env });
  if (!done.ok) throw UNAVAILABLE();
  if (done.data.pending_update) {
    // Stripe couldn't take the prorated payment: the change waits on it, and she stays on Member.
    record(c.db, userId, done.data, "billing.upgrade_pending", { subscription: sub.id, from: sub.plan, to: plan });
    throw new HttpError("Your card couldn’t be charged for the move to Business, so you stay on Member for now. Pay it from the link Stripe emails you, or update your card under Card and invoices and try again.", 402, "PAYMENT_NEEDED");
  }
  record(c.db, userId, done.data, "billing.upgraded", { subscription: sub.id, from: sub.plan, to: plan });
  return { upgraded: true };
}
