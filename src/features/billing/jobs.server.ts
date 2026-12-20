// Server-only: the billing jobs' worker (migration 0044_billing; membership payments slice B2, SYE-57). A call to
// Stripe that follows a decision is a `billing_jobs` row written in the deciding transaction (`enqueueJob`, inside
// the caller's `tx()`), run by the one worker of this process after the commit, like the outbox (src/server/outbox.ts):
// a claim is a conditional update with a lease, a failure Stripe may answer differently next time is retried after a
// growing pause, and one that can't, or the last try, is `failed` with an audit row. Its key is unique, so the same
// decision queued twice is one job, and every Stripe write it makes carries the job's key. Each kind has its handler;
// a kind with none in this release waits, untouched, for the release that runs it.
import { logAudit } from "@/server/audit-log";
import type { Ctx } from "@/server/context.server";
import { appUrl } from "@/server/config";
import { tx, type DB } from "@/server/db";
import { requireAdmin } from "@/server/guard";
import { notifyAdmins, ringAdmins } from "@/server/notify";
import { paymentsEnabled } from "@/server/stripe.server";
import { syncSubscription } from "./sync.server";
import { cancelNow, startSubscription } from "./start.server";
import { refundJob } from "./refund.server";

export type JobKind = "start_subscription" | "sync_subscription" | "refund" | "cancel_now";
export type Job = { id: number; kind: JobKind; userId: string | null; payload: Record<string, unknown>; key: string; tries: number };
/** A fixed code on failure (`last_error`: lower case, digits and `-`), and whether trying again can help. */
export type JobResult = { done: true } | { done: false; code: string; retry: boolean };
export type Handler = (db: DB, job: Job) => Promise<JobResult>;
export type Handlers = Partial<Record<JobKind, Handler>>;

export const LEASE_MS = 2 * 60_000;
export const MAX_TRIES = 6;
/**
 * A sync only reads Stripe, so it may keep trying: hourly for about three days (HOOK-5, TWCN-18), as long as Stripe
 * itself would resend an event. Its webhook has already answered, so no event brings it back once it gives up.
 */
export const SYNC_MAX_TRIES = 76;
export const maxTries = (kind: string) => (kind === "sync_subscription" ? SYNC_MAX_TRIES : MAX_TRIES);
/** The pause before each retry, by the try that failed: 1, 5 and 30 minutes, then hourly. */
export const RETRY_AFTER_MS = [60_000, 5 * 60_000, 30 * 60_000, 60 * 60_000, 60 * 60_000];
export const TICK_MS = 15_000;
const BATCH = 20;

/** The handlers of this release. */
export const HANDLERS: Handlers = {
  sync_subscription: syncSubscription,
  start_subscription: (db, job) => startSubscription(db, job),
  cancel_now: (db, job) => cancelNow(db, job),
  refund: refundJob,
};

/** Every handler but a start's: what runs while an event held while payments were off is still to be read again. */
export const WHILE_HELD: Handlers = Object.fromEntries(Object.entries(HANDLERS).filter(([kind]) => kind !== "start_subscription"));

/**
 * Stores one job inside the caller's transaction; false when its key is already stored (the same decision, again).
 * `payload` holds Stripe's ids and amounts, never a person.
 */
export function enqueueJob(db: DB, job: { kind: JobKind; userId?: string | null; payload: Record<string, unknown>; key: string }, now = Date.now()): boolean {
  const added = tx(db, () => db.prepare(
    "insert into billing_jobs (kind, user_id, payload, idempotency_key, next_at, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?) on conflict (idempotency_key) do nothing",
  ).run(job.kind, job.userId ?? null, JSON.stringify(job.payload), job.key, now, now, now).changes > 0);
  if (added) wake();
  return added;
}

const failed = (db: DB, id: number, kind: string, tries: number, code: string, at: number) => {
  db.prepare("update billing_jobs set status = 'failed', claimed_at = null, last_error = ?, updated_at = ? where id = ?").run(code, at, id);
  logAudit(db, { actor: null, kind: "billing.job_failed", subject: { type: "billing_job", id: String(id) }, detail: { kind, tries, code } });
  // Every job that gave up is on the admins' bells (TWCN-19), one row while unread; the morning summary counts them.
  ringAdmins(db, "admin.job_failed", at, "billing-jobs");
  // A sync given up leaves a tier as it was, whatever Stripe now says: the admins are told, without her address.
  if (kind === "sync_subscription" && !notifyAdmins(db, { kind: "admin.money", subject: "A membership couldn't be brought up to date from Stripe", text: [
    `The site couldn't read a subscription from Stripe (${code}) after ${tries} tries, so the member's tier may not match what she has paid for. Check the subscription in Stripe and her standing in the admin.`,
    "", `Billing job: ${id}.`,
    "", `All members: ${appUrl()}/admin/members`,
  ].join("\n") })) console.warn("[billing] a sync gave up, but no admin alert was queued");
};

/** A job whose worker stopped mid-run (a restart) is due again once its lease has run out; on its last try it fails. */
function takeBackExpired(db: DB, at: number) {
  tx(db, () => {
    const lost = db.prepare("select id, kind, tries from billing_jobs where status = 'running' and claimed_at <= ?").all(at - LEASE_MS) as { id: number; kind: string; tries: number }[];
    for (const { id, kind, tries } of lost) {
      if (tries >= maxTries(kind)) failed(db, id, kind, tries, "lease-expired", at);
      else db.prepare("update billing_jobs set status = 'queued', claimed_at = null, next_at = ?, last_error = 'lease-expired', updated_at = ? where id = ?").run(at, at, id);
    }
  });
}

type Row = { id: number; kind: JobKind; user_id: string | null; payload: string; idempotency_key: string; tries: number };

function claim(db: DB, id: number, at: number): (Job & { claimedAt: number }) | null {
  return tx(db, () => {
    const taken = db.prepare("update billing_jobs set status = 'running', claimed_at = ?, tries = tries + 1, updated_at = ? where id = ? and status = 'queued' and next_at <= ?").run(at, at, id, at);
    if (!taken.changes) return null;
    const row = db.prepare("select id, kind, user_id, payload, idempotency_key, tries from billing_jobs where id = ?").get(id) as Row;
    return { id: row.id, kind: row.kind, userId: row.user_id, payload: JSON.parse(row.payload) as Record<string, unknown>, key: row.idempotency_key, tries: row.tries, claimedAt: at };
  });
}

const CODE = /^[a-z0-9-]{1,40}$/;

/** Records a run's outcome on the job it claimed, unless the claim was taken back meanwhile. */
function settle(db: DB, job: Job & { claimedAt: number }, result: JobResult, at: number) {
  tx(db, () => {
    const mine = db.prepare("select 1 from billing_jobs where id = ? and status = 'running' and claimed_at = ?").get(job.id, job.claimedAt);
    if (!mine) return;
    if (result.done) {
      db.prepare("update billing_jobs set status = 'done', claimed_at = null, last_error = null, updated_at = ? where id = ?").run(at, job.id);
      return;
    }
    const code = CODE.test(result.code) ? result.code : "failed";
    if (!result.retry || job.tries >= maxTries(job.kind)) return failed(db, job.id, job.kind, job.tries, code, at);
    const pause = RETRY_AFTER_MS[Math.min(job.tries, RETRY_AFTER_MS.length) - 1];
    db.prepare("update billing_jobs set status = 'queued', claimed_at = null, next_at = ?, last_error = ?, updated_at = ? where id = ?").run(at + pause, code, at, job.id);
  });
}

export type FailedJob = { id: number; kind: JobKind; member_id: string | null; full_name: string | null; code: string | null; tries: number; created_at: string; failed_at: string };
/** The jobs that gave up, newest first: the fixed code and whose they are, never their payload or key (Stripe's ids). */
export function failedBillingJobs({ db, actor }: Ctx): FailedJob[] {
  requireAdmin(db, actor);
  const rows = db.prepare(`select j.id, j.kind, j.user_id as member_id, p.full_name, j.last_error as code, j.tries, j.created_at, j.updated_at as failed_at
    from billing_jobs j left join profiles p on p.id = j.user_id where j.status = 'failed' order by j.updated_at desc, j.id desc`).all() as (Omit<FailedJob, "created_at" | "failed_at"> & { created_at: number; failed_at: number })[];
  return rows.map((r) => ({ ...r, created_at: new Date(r.created_at).toISOString(), failed_at: new Date(r.failed_at).toISOString() }));
}

/** One pass: take back lost claims, then run what is due and has a handler, one at a time. */
export async function runBillingJobs(db: DB, { handlers = HANDLERS, now = Date.now }: { handlers?: Handlers; now?: () => number } = {}): Promise<void> {
  const start = now();
  takeBackExpired(db, start);
  const kinds = Object.keys(handlers);
  if (!kinds.length) return;
  const due = db.prepare(`select id from billing_jobs where status = 'queued' and next_at <= ? and kind in (${kinds.map(() => "?").join(", ")}) order by next_at, id limit ?`)
    .all(start, ...kinds, BATCH) as { id: number }[];
  for (const { id } of due) {
    const job = claim(db, id, now());
    if (!job) continue;
    let result: JobResult;
    try {
      result = await handlers[job.kind]!(db, job);
    } catch (error) {
      console.error("[billing] job failed:", job.kind, (error as Error)?.name ?? "Error");
      result = { done: false, code: "internal", retry: true };
    }
    settle(db, job, result, now());
  }
}

type Worker = { db: DB; timer: ReturnType<typeof setInterval>; running: Promise<void> | null; again: boolean };
let worker: Worker | null = null;

function tick() {
  const w = worker;
  if (!w) return;
  if (w.running) {
    w.again = true;
    return;
  }
  // Events held while payments were off go first, so a sync they queue runs in the same pass; while any is still held,
  // no subscription starts, since a card saved then may not be in yet.
  w.running = import("./webhook.server").then(({ replayHeldEvents }) => replayHeldEvents(w.db))
    .then((allIn) => runBillingJobs(w.db, allIn ? {} : { handlers: WHILE_HELD })).catch((error: unknown) => console.error("[billing] run failed:", (error as Error)?.name ?? "Error")).finally(() => {
    w.running = null;
    if (w.again) {
      w.again = false;
      tick();
    }
  });
}

function wake() {
  if (worker) setTimeout(tick, 0);
}

/** The statuses whose subscription Stripe may still change: each is synced when the worker starts. */
export const LIVE_STATUSES = ["trialing", "active", "past_due", "paused", "incomplete", "unpaid"] as const;

/**
 * One sync per subscription Stripe may still change, at most once a day (its key holds the UTC day): whatever happened
 * while payments were off, or while no event could arrive, is read from Stripe when they are back on (ruling 5, TWCN-18).
 */
export function resyncLive(db: DB, now = Date.now()): number {
  const day = new Date(now).toISOString().slice(0, 10);
  const live = db.prepare(`select stripe_subscription_id as sub from subscriptions where stripe_subscription_id is not null
    and status in (${LIVE_STATUSES.map(() => "?").join(", ")}) order by id`).all(...LIVE_STATUSES) as { sub: string }[];
  return tx(db, () => live.filter(({ sub }) => enqueueJob(db, { kind: "sync_subscription", payload: { subscription: sub }, key: `resync:${sub}:${day}` }, now)).length);
}

/**
 * Starts the one worker of this process (src/server.ts), only while PAYMENTS_ENABLED; it never keeps the process alive.
 * It first queues `resyncLive`'s syncs, and each pass applies the events held while payments were off.
 */
export function startBillingJobs(db: DB, env: Record<string, string | undefined> = process.env): void {
  if (worker || !paymentsEnabled(env)) return;
  resyncLive(db);
  worker = { db, timer: setInterval(tick, TICK_MS), running: null, again: false };
  worker.timer.unref();
  tick();
}

/** Stops the worker and waits for a run in progress: for tests. */
export async function stopBillingJobs(): Promise<void> {
  const w = worker;
  if (!w) return;
  clearInterval(w.timer);
  worker = null;
  await w.running;
}
