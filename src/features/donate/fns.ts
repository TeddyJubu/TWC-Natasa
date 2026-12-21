// Donation server functions (docs/agents/payments.md). Each handler lazy-imports donate.server.ts and runs it through
// serve(); both start with requireMember there, so a visitor's page never asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const load = () => Promise.all([import("@/server/context.server"), import("./donate.server")]);

/** Whether she may give yet (`open`, `soon` or `closed`); members only. */
export const donationStateFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await load();
  return serve((c) => m.donationView(c));
});

/** Her gift: Stripe's page for a whole number of dollars. 404 with payments off; 409 `NOT_OPEN` before the first charge's day. */
export const donationCheckoutFn = createServerFn({ method: "POST" })
  .validator(pass<{ amount: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.donationCheckout(c, data));
  });
