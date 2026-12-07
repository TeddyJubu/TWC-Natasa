// The headshot payment (SYE-86, docs/superpowers/specs/2026-12-07-headshot-payment-design.md), built on event tickets
// T2's one-off Checkout once that is on main. Each case below becomes a test with the build; until then they are listed.
import { describe, it } from "vitest";

describe("the headshot payment", () => {
  it.todo("with payments off, a request is requested at once and nothing is asked of Stripe");
  it.todo("with payments on, a request opens a payment-mode Checkout for PRICE.headshot in cents, the price the server's, never the browser's");
  it.todo("writes no booking until the signed checkout.session.completed, and one booking and one email however often it is replayed");
  it.todo("writes no booking when the session expires, and leaves an earlier paid booking as it was");
  it.todo("gives a Business member her first session of the New York year with no Checkout (headshot.included), and charges the second");
  it.todo("keeps a paid request's payment when she changes it, and charges again after a confirmed session has passed");
  it.todo("refuses the admin's Confirm on an unpaid request while payments are on");
  it.todo("refunds only for an admin with a reason, once for two clicks, declining the request, logging and emailing her");
  it.todo("marks a failed refund refund_failed with an admin alert, and Refund tries again");
  it.todo("declines the request when the payment is refunded in Stripe's dashboard (charge.refunded)");
  it.todo("leaves no address or request details on her payment rows after erasure");
});
