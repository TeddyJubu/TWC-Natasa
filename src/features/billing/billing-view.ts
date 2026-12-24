// Her billing page's data (membership payments slice B5), as the server answers it. Client-safe: types only.
import type { AppliedPlan } from "@/features/membership/plans";
import type { Tier } from "./plans";

/** Her subscription's status, ours (`starting`) or Stripe's live ones; `none` without one that is live. */
export type BillingStatus = "none" | "starting" | "trialing" | "active" | "past_due" | "paused" | "incomplete";

export type BillingView = {
  /** Payments are off: the page says nothing about billing. */
  enabled: boolean;
  /** Her subscription's status, ours (`starting`) or Stripe's; `none` without one that is live. */
  status: BillingStatus;
  tier: Tier;
  /** A free month of Business an admin gave her runs until then (epoch milliseconds); nothing of it is charged. */
  trialUntil?: number;
  /** "$85 a year", the price her subscription was made at; null before the first sync stores it. */
  price: string | null;
  /** Her next charge (a trial's end, else the period's end), as epoch milliseconds; null once she has asked to end. */
  nextChargeAt: number | null;
  /** When her membership ends, once she has asked. */
  endsAt: number | null;
  /** The earliest end she can ask for: the period's end, or the Member monthly minimum when that is later. */
  cancelFrom: number | null;
  /** Ending at `cancelFrom` still leaves monthly charges before it (the Member monthly minimum). */
  chargesUntilEnd: boolean;
  /** "Finish your payment details": step 5's link while a paid plan waits on a card. */
  payLink: string | null;
  /** The plans she can choose here, with no subscription and no card yet: both, or the one she didn't apply for. */
  choices: { plan: AppliedPlan; price: string }[];
  /** A saved card whose membership will start free: when its first payment is (the founding free year). */
  freeUntil?: number;
  /** A card is saved and nothing has started yet: it is charged on approval. */
  cardSaved: boolean;
  /**
   * Why nothing is running when that isn't simply waiting for approval: her price changed since she saved her card
   * (`terms`), her start is on its way (`setup`) or gave up (`failed`), or an earlier subscription has ended (`ended`).
   */
  why?: "terms" | "setup" | "failed" | "ended";
  /** Business, with the price a new Business subscription of hers gets ("$145 a year"), when she can move up. */
  upgrade: { price: string } | null;
  /** Stripe's portal (card and invoices) is open to her. */
  portal: boolean;
};
