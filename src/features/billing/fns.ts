// Billing server functions (membership payments slice B5): her own billing page. Each handler lazy-imports its server
// code and runs it through serve(), which supplies this request's database and signed-in actor; none takes an input.
import { createServerFn } from "@tanstack/react-start";

export const billingFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
  return serve((c) => m.billingView(c));
});

export const cancelMembershipFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
  return serve((c) => m.cancelMembership(c));
});

export const keepMembershipFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
  return serve((c) => m.keepMembership(c));
});

export const billingPortalFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
  return serve((c) => m.billingPortal(c));
});

export const upgradeToBusinessFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
  return serve((c) => m.upgradeToBusiness(c));
});

/** Her plan, chosen on her billing page: answers step 5's link. */
export const choosePlanFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => input as { plan: string })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./account.server")]);
    return serve((c) => m.choosePlan(c, data));
  });

/**
 * Step 5's page (`/join/pay`, open past the PIN): for each period of the plan her link names, what she would actually
 * pay where it differs from the list price, or null. The signed link is the credential, as for saving the card.
 */
export const payQuoteFn = createServerFn()
  .validator((input: unknown) => input as { t: string })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./setup.server")]);
    return serve((c) => m.payQuote(c.db, data));
  });
