// Membership server functions. The handler lazy-imports its server code and runs it through serve(), which supplies
// this request's database and signed-in actor; membership.server.ts answers from her stored tier and status (src/server/entitlements.ts).
import { createServerFn } from "@tanstack/react-start";

/** What she may do by tier: every gated feature (locked ones worded for the UI) and her allowances. */
export const entitlementsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./membership.server")]);
  return serve(m.myEntitlements);
});
