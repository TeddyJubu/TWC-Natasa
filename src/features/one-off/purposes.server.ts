// Server-only: every one-off payment's purpose (SYE-86), read by Stripe's webhook and the one worker. A new purpose is
// a line here and its value in migration 0064's `purpose` check.
import type { DB } from "@/server/db";
import { paymentsEnabled } from "@/server/stripe.server";
import { donationPurpose } from "@/features/donate/donate.server";
import { headshotPurpose } from "@/features/headshot/headshot.server";
import { ticketPurpose } from "@/features/tickets/tickets.server";
import { applyOneOffEvent, isOneOffEvent, refundFacts, runWork, type OneOffFacts, type Purposes, type StripeEvent, type WorkDeps } from "./one-off.server";

type Env = Record<string, string | undefined>;

const purposes = (): Purposes => ({ ticket: ticketPurpose(), headshot: headshotPurpose, donation: donationPurpose });

export const isOneOff = (event: StripeEvent) => isOneOffEvent(event);
export const applyOneOff = (db: DB, event: StripeEvent, now = Date.now(), facts: OneOffFacts = {}) => applyOneOffEvent(db, purposes(), event, now, facts);
export { refundFacts };
export const runOneOffWork = (db: DB, deps: Partial<WorkDeps> = {}, now = () => Date.now()) => runWork(db, purposes(), deps, now);

let timer: ReturnType<typeof setInterval> | undefined;
let running: Promise<void> | undefined;
/** Runs the one-off work every 15 s while payments are on (server.ts, beside the billing jobs). */
export function startOneOffWork(db: DB, env: Env = process.env): void {
  if (!paymentsEnabled(env) || timer) return;
  timer = setInterval(() => {
    if (running) return;
    running = runOneOffWork(db, { env }).catch(() => {}).finally(() => (running = undefined));
  }, 15_000);
  timer.unref?.();
}
export async function stopOneOffWork(): Promise<void> {
  if (timer) clearInterval(timer);
  timer = undefined;
  await running;
}
