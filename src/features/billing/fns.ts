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
