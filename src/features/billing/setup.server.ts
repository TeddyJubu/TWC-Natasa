// Server-only: saving a card at application (membership payments slice B3, SYE-57; the design's "Card saved at
// application, first payment on approval"). Step 5 of joining opens Stripe's Checkout in setup mode for the plan she
// chose: nothing is charged. The card is recorded only from Stripe's signed `setup_intent.succeeded` event (the webhook,
// in its transaction), never from the redirect back. Billing is tied to the application until an account claims it
// (`claimBilling`, from claimForAccount), then to the account; no address is stored here, only Stripe's ids.
import { tx, type DB } from "@/server/db";
import { claimForAccount } from "@/features/members/claim";
import { claimBilling } from "./claim-billing";
import { appUrl } from "@/server/config";
import { HttpError } from "@/server/request";
import { CLUB_METADATA, createCustomer, createSetupCheckout, paymentsEnabled } from "@/server/stripe.server";
import { isObject } from "@/server/validate";
import { planFor, type Period, type PlanKey } from "./plans";
import { payPath, readPayToken } from "./pay-link.server";
import { accountOf, changedTerms, periodOffers, planOffer, standingOf, termsText } from "./price.server";
import { changedSentence } from "./reconfirm.server";
import { startIfOwed } from "./start.server";
import { LIVE } from "./sync.server";

/** A subscription Stripe has confirmed. While a start is still waiting for its answer she may save another card, and the start takes the newest. */
const RUNNING_SQL = `(${LIVE.filter((s) => s !== "starting").map((s) => `'${s}'`).join(", ")})`;

type Env = Record<string, string | undefined>;

const UNAVAILABLE = () => new HttpError("We couldn’t open the payment page just now. Please try again in a few minutes.", 503, "PAYMENT_UNAVAILABLE");
const BAD_LINK = () => new HttpError("This payment link isn’t valid any more. Use the newest link we emailed you, or write to us.", 400, "INVALID_LINK");

/** Whether an account already pays: no card is taken for it, and no link offered to save one. */
export const paysAlready = (db: DB, userId: string) => !!db.prepare(`select 1 from subscriptions where user_id = ? and status in ${RUNNING_SQL}`).get(userId);

/**
 * The customer row for an application: her account's when she has one. An application sent from her account (or
 * already claimed) makes or takes its customer as her account's, so a second application in the same session reuses it.
 * An anonymous application gets its own, made if missing.
 */
function customerRow(db: DB, applicationId: string, userId: string | null, now: number): { id: number; stripe_customer_id: string | null } {
  return tx(db, () => {
    if (userId) {
      const mine = db.prepare("select id, stripe_customer_id from billing_customers where user_id = ?").get(userId) as { id: number; stripe_customer_id: string | null } | undefined;
      if (mine) return mine;
      const fromApp = db.prepare("select id, stripe_customer_id from billing_customers where application_id = ?").get(applicationId) as { id: number; stripe_customer_id: string | null } | undefined;
      if (fromApp) {
        db.prepare("update billing_customers set user_id = ? where id = ? and user_id is null").run(userId, fromApp.id);
        return fromApp;
      }
      db.prepare("insert into billing_customers (application_id, user_id, created_at) values (?, ?, ?)").run(applicationId, userId, now);
      return db.prepare("select id, stripe_customer_id from billing_customers where user_id = ?").get(userId) as { id: number; stripe_customer_id: string | null };
    }
    db.prepare("insert into billing_customers (application_id, created_at) values (?, ?) on conflict (application_id) do nothing").run(applicationId, now);
    return db.prepare("select id, stripe_customer_id from billing_customers where application_id = ?").get(applicationId) as { id: number; stripe_customer_id: string | null };
  });
}

/**
 * Step 5's quote (`payQuoteFn`): her link's plan per period, worded where her price differs from the list; else nulls.
 * When the card saved on this application was confirmed at other terms than she qualifies for now, `changed` says
 * both prices in one sentence (the re-confirm ruling): saving her card again confirms the new ones.
 */
export function payQuote(db: DB, input: unknown, env: Env = process.env, now = Date.now()): Record<Period, string | null> & { changed?: string } {
  const none = { month: null, year: null };
  if (!paymentsEnabled(env) || !isObject(input)) return none;
  const link = readPayToken(input.t, now);
  if (!link) return none;
  const app = db.prepare("select user_id, email from applications where id = ?").get(link.applicationId) as { user_id: string | null; email: string } | undefined;
  if (!app) return none;
  const account = accountOf(db, app.user_id, app.email);
  const saved = db.prepare(`select plan, terms from billing_setups where application_id = ? and saved_at is not null and superseded_at is null
    order by saved_at desc, id desc limit 1`).get(link.applicationId) as { plan: PlanKey; terms: string | null } | undefined;
  const changed = saved && changedTerms(db, account, saved, now);
  return { ...periodOffers(db, account, link.plan, now), ...(changed ? { changed: changedSentence(changed) } : {}) };
}

/**
 * Step 5: Stripe's Checkout (setup mode) for the plan her link names, at the period she picked; answers its address.
 * The price is the server's choice (`planFor`): her cohort and verification come from her profile, never the request.
 */
export async function startSetup(db: DB, input: unknown, env: Env = process.env, now = Date.now()): Promise<{ url: string }> {
  if (!paymentsEnabled(env)) throw new HttpError("Payments aren’t open yet.", 404);
  if (!isObject(input)) throw BAD_LINK();
  const link = readPayToken(input.t, now);
  if (!link) throw BAD_LINK();
  const period: Period | null = input.period === "month" || input.period === "year" ? input.period : null;
  if (!period) throw new HttpError("Please choose monthly or yearly.", 400, "INVALID");
  const app = db.prepare("select id, email, user_id, status, closed_as from applications where id = ?").get(link.applicationId) as
    { id: string; email: string; user_id: string | null; status: string; closed_as: string | null } | undefined;
  if (!app) throw BAD_LINK();
  // A declined application, or one closed as a duplicate, has nothing to save a card for.
  if (app.status === "declined" || app.closed_as !== null) {
    throw new HttpError("This application is closed, so there’s nothing to pay for. If that’s a mistake, write to us at info@thewomenscollective.club.", 409, "CLOSED");
  }
  // Signed out, her plan follows the verified account that owns the address, as her quote does and her approval will.
  const account = accountOf(db, app.user_id, app.email);
  // A card saved now would wait unseen and start her membership again the day this one ended.
  if (account && paysAlready(db, account)) throw new HttpError("Your membership payment is already set up. To change your card, open Billing in your account.", 409, "ALREADY_SET_UP");
  const profile = standingOf(db, account);
  const plan: PlanKey | null = planFor(link.plan, period, { cohort: profile?.founding_cohort ?? null, nonprofitVerified: !!profile?.nonprofit_verified_at });
  if (!plan) throw new HttpError("That plan isn’t available.", 400, "INVALID");
  // The terms she confirms by saving this card (step 5's quote): her start charges nothing else (reconfirm.server).
  const terms = termsText(plan, planOffer(profile, plan, now));

  const customer = customerRow(db, app.id, app.user_id, now);
  let stripeCustomer = customer.stripe_customer_id;
  if (!stripeCustomer) {
    // The minute is in the key (as account.server's changes): a double press is one customer, and a later try is a new
    // request, since Stripe answers a key's first 500 again for a day.
    const made = await createCustomer({ email: app.email, metadata: { ...CLUB_METADATA, customer: String(customer.id) } }, `customer:${customer.id}:${Math.floor(Date.now() / 60_000)}`, { env });
    if (!made.ok) throw UNAVAILABLE();
    db.prepare("update billing_customers set stripe_customer_id = ? where id = ? and stripe_customer_id is null").run(made.data.id, customer.id);
    // The one kept, which another press may have written meanwhile: a card is saved only on it (recordSetup).
    stripeCustomer = (db.prepare("select stripe_customer_id as id from billing_customers where id = ?").get(customer.id) as { id: string | null } | undefined)?.id ?? made.data.id;
  }
  const setupId = Number(db.prepare("insert into billing_setups (application_id, billing_customer_id, plan, terms, created_at) values (?, ?, ?, ?, ?)")
    .run(app.id, customer.id, plan, terms, now).lastInsertRowid);
  const session = await createSetupCheckout({
    customer: stripeCustomer,
    successUrl: `${appUrl(env)}/join/thanks?setup={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${appUrl(env)}${payPath(String(input.t))}`,
    metadata: { setup: String(setupId), at: String(now) },
  }, `setup:${setupId}:${now}`, { env });
  if (!session.ok || !session.data.url) throw UNAVAILABLE();
  db.prepare("update billing_setups set checkout_session_id = ? where id = ?").run(session.data.id, setupId);
  return { url: session.data.url };
}

type Intent = { id?: unknown; customer?: unknown; payment_method?: unknown; metadata?: unknown };

/**
 * Records a saved card from Stripe's signed `setup_intent.succeeded`, inside the webhook's transaction: on the setup its
 * metadata names (its id and its creation time, since a removed application's setup id can be reused), only when the
 * intent's customer is that setup's. `savedAt` is Stripe's time for the event, so the order cards were saved decides
 * which is current, not the order the events arrive: her older saved cards are superseded, never charged, and a card
 * whose event comes after a newer one's is recorded already superseded. Returns whether the event was one of ours.
 * Recording it twice changes nothing.
 */
export function recordSetup(db: DB, intent: Intent, savedAt = Date.now(), now = Date.now(), env: Env = process.env): boolean {
  const meta = isObject(intent.metadata) ? intent.metadata : {};
  const setupId = Number(meta.setup);
  const card = intent.payment_method;
  if (!Number.isInteger(setupId) || setupId <= 0 || typeof card !== "string" || !/^pm_\w{1,250}$/.test(card)) return false;
  const row = db.prepare(`select s.id, s.billing_customer_id, s.saved_at, c.stripe_customer_id from billing_setups s
    join billing_customers c on c.id = s.billing_customer_id where s.id = ? and s.created_at = ?`).get(setupId, Number(meta.at)) as
    { id: number; billing_customer_id: number; saved_at: number | null; stripe_customer_id: string | null } | undefined;
  if (!row || !row.stripe_customer_id || row.stripe_customer_id !== intent.customer) return false;
  if (row.saved_at !== null) return true;
  // A Checkout left open from before her membership started, finished while it runs: the card counts as one saved when
  // that subscription was claimed, so it never starts another once this one has ended (`usableSetup`).
  const live = db.prepare(`select min(sub.created_at) as at from subscriptions sub where sub.status in ${RUNNING_SQL} and sub.user_id = (
    select coalesce(c.user_id, a.user_id) from billing_setups s join billing_customers c on c.id = s.billing_customer_id
    left join applications a on a.id = s.application_id where s.id = ?)`).get(setupId) as { at: number | null };
  if (live.at !== null) savedAt = Math.min(savedAt, live.at);
  const newer = db.prepare(`select 1 from billing_setups where billing_customer_id = ? and id <> ? and saved_at is not null
    and (saved_at > ? or (saved_at = ? and id > ?))`).get(row.billing_customer_id, row.id, savedAt, savedAt, row.id);
  db.prepare("update billing_setups set payment_method_id = ?, saved_at = ?, superseded_at = ? where id = ?").run(card, savedAt, newer ? now : null, row.id);
  if (!newer) {
    db.prepare("update billing_setups set superseded_at = ? where billing_customer_id = ? and id <> ? and saved_at is not null and superseded_at is null")
      .run(now, row.billing_customer_id, row.id);
  }
  // Her account takes the customer of her newest card, so a Checkout left open on another of her customers still counts;
  // a card saved after her approval starts the subscription (slice B4), through the same claim as an approval's.
  const owner = db.prepare(`select coalesce(c.user_id, a.user_id) as user_id, a.email from billing_setups s join billing_customers c on c.id = s.billing_customer_id
    left join applications a on a.id = s.application_id where s.id = ?`).get(row.id) as { user_id: string | null; email: string | null };
  let userId = owner.user_id;
  // An approved member who applied again signed out: her link went only to her own address, so her verified account takes
  // the application now, as her next sign-in would, and her plan starts as step 5 told her.
  if (!userId && owner.email) {
    const account = accountOf(db, null, owner.email);
    if (account && db.prepare("select 1 from profiles where id = ? and status = 'approved'").get(account)) {
      claimForAccount(db, account);
      userId = account;
    }
  }
  if (userId) {
    claimBilling(db, userId, now);
    startIfOwed(db, userId, "card-saved", env, now);
  }
  return true;
}

/**
 * Before an application is removed (its setups go with it): when it held a current card, the newest other saved card
 * comes back, on that customer or, for her account, on any of her customers, and her account takes its customer; so
 * the applications that stay keep the card she chose last for them.
 */
export function releaseSetups(db: DB, applicationId: string, now = Date.now()): void {
  const held = db.prepare(`select distinct billing_customer_id as id from billing_setups
    where application_id = ? and saved_at is not null and superseded_at is null`).all(applicationId) as { id: number }[];
  const owner = (db.prepare("select user_id from applications where id = ?").get(applicationId) as { user_id: string | null } | undefined)?.user_id ?? null;
  db.prepare("delete from billing_setups where application_id = ?").run(applicationId);
  if (!held.length) return;
  const restore = (where: string, ...args: (string | number)[]) => db.prepare(`update billing_setups set superseded_at = null where id = (select s.id
    from billing_setups s join billing_customers c on c.id = s.billing_customer_id where s.saved_at is not null and (${where})
    order by s.saved_at desc, s.id desc limit 1)`).run(...args);
  if (owner) {
    restore("c.user_id = ? or s.application_id in (select id from applications where user_id = ?)", owner, owner);
    claimBilling(db, owner, now);
  } else for (const { id } of held) restore("s.billing_customer_id = ?", id);
}

/**
 * What the return page may say about a Checkout session: saved once the webhook has recorded it, `member` when the
 * application it was saved on is an approved member's, whose membership starts from that card now.
 */
export function setupStatus(db: DB, sessionId: unknown): "saved" | "member" | "pending" | "unknown" {
  if (typeof sessionId !== "string" || !/^cs_\w{1,250}$/.test(sessionId)) return "unknown";
  const row = db.prepare(`select s.saved_at, p.status from billing_setups s left join applications a on a.id = s.application_id
    left join profiles p on p.id = a.user_id where s.checkout_session_id = ?`).get(sessionId) as { saved_at: number | null; status: string | null } | undefined;
  return !row ? "unknown" : row.saved_at === null ? "pending" : row.status === "approved" ? "member" : "saved";
}

/**
 * The applications whose approval has a card to charge: the admin's list says "card saved" beside them. One not
 * superseded, or one the start would take all the same (`usableSetup`: superseding is only about which card is newest):
 * a card on this application, or on another open one of hers for the same plan, saved since her last subscription.
 */
export function savedCards(db: DB): Set<string> {
  return new Set((db.prepare(`select application_id from billing_setups where saved_at is not null and superseded_at is null
    union select a.id from billing_setups s join applications b on b.id = s.application_id
      join applications a on a.id = b.id or (b.status <> 'declined' and b.closed_as is null
        and json_extract(a.answers, '$.plan') = json_extract(b.answers, '$.plan')
        and (a.user_id = b.user_id or (a.user_id is null and b.user_id is null and lower(trim(a.email)) = lower(trim(b.email)))))
      where s.saved_at is not null
        and s.saved_at > coalesce((select max(sub.created_at) from subscriptions sub where sub.user_id = a.user_id and sub.stripe_subscription_id is not null), -1)`)
    .all() as { application_id: string }[]).map((r) => r.application_id));
}
