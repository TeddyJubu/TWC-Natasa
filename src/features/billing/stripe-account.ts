// What the club's Stripe account must hold for the code (membership payments, SYE-88): the webhook's events, its path,
// and the customer portal's return. docs/STRIPE-SETUP.md tells the owner how to set them up, a test keeps that guide
// equal to this file and to PLANS, and scripts/stripe-contract.ts checks a real account against both. Client-safe.

/** The events whose subscription is synced from Stripe (`sync_subscription`). */
export const SYNCED_EVENTS = [
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "customer.subscription.paused", "customer.subscription.resumed",
  "invoice.paid", "invoice.payment_failed", "invoice.payment_action_required", "invoice.voided",
] as const;

/** A card saved on step 5's Checkout (setup mode), recorded from the signed event. */
export const SETUP_EVENTS = ["setup_intent.succeeded"] as const;

/**
 * A one-off payment's Checkout (a ticket or a headshot), paid or expired, a refund made in Stripe's dashboard, and a
 * refund that failed after Stripe called it done (`isOneOffEvent`; a membership's only alerts the admins).
 */
export const ONE_OFF_EVENTS = ["checkout.session.completed", "checkout.session.expired", "charge.refunded", "refund.failed"] as const;

/** Events that only alert the admins: a disputed charge (the Captain's ruling 4, TWCN-18). */
export const ALERT_EVENTS = ["charge.dispute.created"] as const;

/** Every event the webhook endpoint must send: the code acts on each of these, and stores and ignores any other. */
export const WEBHOOK_EVENTS: readonly string[] = [...SYNCED_EVENTS, ...SETUP_EVENTS, ...ONE_OFF_EVENTS, ...ALERT_EVENTS];

/**
 * The statement descriptor (what her bank statement says), set in the Dashboard only: Stripe keeps just its first 10
 * characters on a charge that ends a free trial (adding "* TRIAL OVER"), and every 1 January charge ends one. The
 * default is the Captain's (2026-12-08); the owner may choose another of at most 10 characters.
 */
export const DESCRIPTOR_MAX = 10;
export const DEFAULT_DESCRIPTOR = "TWC CLUB";

/** The club's products, under fixed ids (scripts/stripe-setup.ts makes them): its prices and descriptor live on these. */
export const CLUB_PRODUCT_IDS: readonly string[] = ["twc_member", "twc_business", "twc_nonprofit", "twc_founder_business"];

/** The webhook's path on the site. */
export const WEBHOOK_PATH = "/api/stripe/webhook";
/** Where the customer portal returns her. */
export const PORTAL_RETURN_PATH = "/account/billing";
