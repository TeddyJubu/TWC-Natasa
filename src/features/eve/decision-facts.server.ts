// Server-only: what a decision on her does beyond her status, for Eve's approve, status and decline cards: her
// membership payment, her tier, the automations that start and the email as it will be sent. Nothing here repeats a
// rule: the page's own step runs in a transaction that is always rolled back, and what it left behind is read (its
// billing jobs, her profile, her automation runs, its outbox row).
import { tx, type DB } from "@/server/db";
import { paymentsEnabled } from "@/server/stripe.server";
import { PLANS, isPlanKey, type Cohort, type PlanKey } from "@/features/billing/plans";
import { formatPrice, onDay, priceWording } from "@/features/billing/price";
import { changedTerms, planOffer, standingOf, subscriptionPrice } from "@/features/billing/price.server";
import { appliedPlan, firstChargeAt, usableSetup } from "@/features/billing/start.server";
import { LIVE } from "@/features/billing/sync.server";
import type { CardRow } from "./cards.server";

const TIER_NAME: Record<string, string> = { guest: "Guest", member: "Member", business: "Business", nonprofit: "Nonprofit" };
export const tierName = (tier: string) => TIER_NAME[tier] ?? tier;
export const planName = (plan: string) => {
  if (!isPlanKey(plan)) return plan;
  const p = PLANS[plan];
  return `${plan.startsWith("founder_") ? "Founder " : ""}${tierName(p.tier)} ${p.period === "year" ? "yearly" : "monthly"}`;
};
/** Her tier once her subscription has ended: a guest when it follows her payment; an admin's tier stays. */
export const tierAfterEnd = (s: { tier: string; tier_source: string }, when: string): CardRow => ({
  label: "Tier", before: tierName(s.tier), after: s.tier_source === "payment" ? `Guest, ${when}` : `${tierName(s.tier)} (set by an admin, so it stays)`,
});

type Live = { plan: string; status: string };
const liveOf = (db: DB, id: string) => db.prepare(`select plan, status from subscriptions where user_id = ? and status in (${LIVE.map(() => "?").join(", ")}) order by id desc limit 1`)
  .get(id, ...LIVE) as Live | undefined;
const liveText = (live: Live) => `${planName(live.plan)}, ${live.status}`;

/** Her live subscription on a card that sets her tier by hand: what she is charged doesn't follow it. */
export function subscriptionStays(db: DB, id: string): CardRow[] {
  const live = liveOf(db, id);
  if (!live) return [];
  const price = subscriptionPrice(db, id);
  return [{ label: "Subscription", before: liveText(live), after: `Stays as it is: this doesn’t change or end what she is charged${price ? ` (${formatPrice(price)})` : ""}` }];
}

type Setup = { plan: PlanKey; terms: string | null };
/** What a start of this card would charge and when, by the start's own rules. */
function startText(db: DB, userId: string | null, plan: PlanKey, now: number): string {
  const standing = standingOf(db, userId);
  const { cents, period } = PLANS[plan];
  const at = firstChargeAt((standing?.founding_cohort ?? null) as Cohort | null, now);
  return `${priceWording({ cents, currency: "usd", period }, planOffer(standing, plan, now))}, ${at ? `first charged ${onDay(at)}` : "charged as soon as it starts"}`;
}
/** A card saved at other terms than she qualifies for now: nothing starts until she confirms them (reconfirm.server.ts). */
function holdRow(db: DB, userId: string | null, setup: Setup, now: number): CardRow | null {
  const changed = changedTerms(db, userId, setup, now);
  return changed && { label: "Price to confirm", before: changed.from, after: `${changed.to ?? "That plan is no longer open to her"}. Nothing is charged until she confirms it` };
}

export type Mail = { to: string; subject: string; text: string };
/** The exact email, as rows: whom it goes to, its subject and its whole text. */
export const mailRows = (mail: Mail | null): CardRow[] => (mail
  ? [{ label: "Email to", after: mail.to }, { label: "Email subject", after: mail.subject }, { label: "Email text", after: mail.text }] : []);
/** The email still waiting to go under a topic. */
export const waitingMail = (db: DB, topic: string): Mail | null =>
  (db.prepare("select recipient as \"to\", subject, body as text from outbox where topic = ? and status in ('pending', 'sending') order by id desc limit 1").get(topic) as Mail | undefined) ?? null;

type State = { status: string; tier: string; tier_source: string; live: Live | undefined; jobs: Map<number, { kind: string; status: string }>; runs: Set<string> };
function stateOf(db: DB, id: string): State {
  const profile = db.prepare("select status, tier, tier_source from profiles where id = ?").get(id) as Pick<State, "status" | "tier" | "tier_source">;
  const jobs = db.prepare("select id, kind, status from billing_jobs where user_id = ?").all(id) as { id: number; kind: string; status: string }[];
  const runs = db.prepare("select automation_id as id from automation_runs where user_id = ?").all(id) as { id: string }[];
  return { ...profile, live: liveOf(db, id), jobs: new Map(jobs.map((j) => [j.id, j])), runs: new Set(runs.map((r) => r.id)) };
}

/** Her subscription and tier, from what they were and what the decision made of them. */
function money(db: DB, id: string, before: State, after: State, now: number): { rows: CardRow[]; notes: string[] } {
  const rows: CardRow[] = [];
  const notes: string[] = [];
  const moved = (kind: string, to: string) => [...after.jobs].some(([job, j]) => j.kind === kind && j.status === to && before.jobs.get(job)?.status !== to);
  const on = paymentsEnabled();
  const live = after.live;
  const setup = after.status === "approved" && on ? usableSetup(db, id) : undefined;
  if (after.status === "approved") {
    const hold = setup && !live ? holdRow(db, id, setup, now) : null;
    const plan = setup?.plan ?? (live && isPlanKey(live.plan) ? live.plan : undefined);
    if (hold) rows.push(hold);
    else if (moved("start_subscription", "queued") && plan) rows.push({ label: "Subscription", before: live ? liveText(live) : "None", after: `${planName(plan)} starts: ${startText(db, id, plan, now)}` });
    else if (moved("cancel_now", "void") && live) rows.push({ label: "Subscription", before: `${liveText(live)}, about to be cancelled`, after: "Goes on: the waiting cancellation is called off" });
    const applied = !live && appliedPlan(db, id);
    if (applied && !on) notes.push(`She chose the ${tierName(applied)} plan. Payments are off, so no subscription starts now.`);
    else if (applied && !setup) notes.push(`She chose the ${tierName(applied)} plan but has no card to charge: no subscription starts until she saves one.`);
  } else if (before.live && moved("cancel_now", "queued")) {
    rows.push({ label: "Subscription", before: liveText(before.live), after: "Cancelled at Stripe now, with no refund" }, tierAfterEnd(after, "once Stripe has cancelled it"));
  } else if (before.live && !on) {
    rows.push({ label: "Subscription", before: liveText(before.live), after: "Not cancelled, and not refunded: payments are off, so Stripe isn’t told and may go on charging her" });
  } else if (moved("start_subscription", "void")) {
    rows.push({ label: "Subscription", before: "Waiting to start", after: "Called off: nothing is charged" });
  }
  if (after.tier !== before.tier) rows.push({ label: "Tier", before: tierName(before.tier), after: `${tierName(after.tier)}${after.tier_source === "payment" ? ", until her payment sets it" : ""}` });
  return { rows, notes };
}

/** The payment of an approved applicant with no account yet: it starts when she signs in with the address she gave. */
function moneyWithoutAccount(db: DB, applicationId: string, now: number): { rows: CardRow[]; notes: string[] } {
  if (!paymentsEnabled()) return { rows: [], notes: [] };
  const setup = db.prepare("select plan, terms from billing_setups where application_id = ? and saved_at is not null order by saved_at desc, id desc limit 1").get(applicationId) as Setup | undefined;
  if (!setup || !isPlanKey(setup.plan)) return { rows: [], notes: [] };
  return { rows: [holdRow(db, null, setup, now) ?? { label: "Subscription", before: "None", after: `${planName(setup.plan)} starts once she has her account: ${startText(db, null, setup.plan, now)}` }], notes: [] };
}

const names = (rows: { name: string }[]) => rows.map((r) => `“${r.name}”`).join(", ");
/** The automations the approval starts for her; for an applicant with no account, the ones on now that start when she makes it (startIfNewlyApproved). */
function automations(db: DB, owner: string | null, before: State | null, after: State | null, applicationId?: string): CardRow[] {
  if (owner && before && after) {
    const started = (db.prepare("select a.id, a.name from automations a where exists (select 1 from automation_runs r where r.automation_id = a.id and r.user_id = ?) order by a.created_at, a.id").all(owner) as { id: string; name: string }[])
      .filter((a) => !before.runs.has(a.id));
    return started.length ? [{ label: "Automations that start for her", after: names(started) }] : [];
  }
  // An imported member has been one for years: her first sign-in starts no welcome.
  if (db.prepare("select 1 from legacy_members l join applications a on lower(trim(a.email)) = lower(trim(l.email)) where a.id = ?").get(applicationId ?? "")) return [];
  const on = db.prepare("select name from automations where status = 'on' and trigger_kind = 'member.approved' order by created_at, id").all() as { name: string }[];
  return on.length ? [{ label: "Automations that start once she has her account", after: names(on) }] : [];
}

export type Effects = {
  /** Her membership's status after it; null when she has no account. */
  status: string | null;
  rows: CardRow[]; notes: string[];
  /** The email it queues, exactly as it will be sent. */
  mail: Mail | null;
  /** The address asked to confirm a new price: that email holds her own pay link, so only its reader is named. */
  reconfirm: string | null;
};
/**
 * Runs `decide` (the page's own synchronous step, which returns the outbox topic of the email it queued) and reads what
 * it did to `owner`, or to the application of someone with no account. Everything is rolled back.
 */
export function effectsOf(db: DB, who: { owner: string | null; applicationId?: string }, decide: () => string | null, now = Date.now()): Effects {
  return tx(db, () => {
    const { owner, applicationId } = who;
    const before = owner ? stateOf(db, owner) : null;
    const last = (db.prepare("select coalesce(max(id), 0) as id from outbox").get() as { id: number }).id;
    const topic = decide();
    const after = owner ? stateOf(db, owner) : null;
    const approves = !after && !!applicationId && !!db.prepare("select 1 from applications where id = ? and status = 'approved'").get(applicationId);
    const paid = before && after ? money(db, owner!, before, after, now) : approves ? moneyWithoutAccount(db, applicationId, now) : { rows: [], notes: [] };
    const asked = db.prepare("select recipient from outbox where id > ? and topic like 'reconfirm:%' order by id desc limit 1").get(last) as { recipient: string } | undefined;
    return {
      status: after?.status ?? null, notes: paid.notes, mail: topic ? waitingMail(db, topic) : null, reconfirm: asked?.recipient ?? null,
      rows: [...paid.rows, ...(after || approves ? automations(db, owner, before, after, applicationId) : [])],
    };
  }, "rollback");
}
