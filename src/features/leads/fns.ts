// Lead form and profile stats server functions (SYE-78). Each handler lazy-imports its server code (kept out of the
// client bundle) and runs it through serve(), which supplies this request's database and signed-in actor;
// leads.server.ts checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const slugOf = (input: unknown) => { const s = typeof input === "object" && input ? (input as { slug?: unknown }).slug : undefined; return typeof s === "string" ? s : ""; };

/** A profile's lead form, or null when this reader may not send one there. */
export const leadFormFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
    return serve((c) => m.leadForm(c, data.slug));
  });

export const sendLeadFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
    return serve((c) => m.sendLead(c, data));
  });

/** Her own leads on /account. */
export const ownLeadsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
  return serve(m.ownLeads);
});

export const markLeadFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
    return serve((c) => m.markLead(c, data));
  });

export const deleteLeadFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
    return serve((c) => m.deleteLead(c, data));
  });

/** The profile page was shown: counts a member's view of a Business member's page (never who). */
export const recordViewFn = createServerFn({ method: "POST" })
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
    return serve((c) => m.recordView(c, data));
  });

/** Her own profile stats. */
export const profileStatsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./leads.server")]);
  return serve((c) => m.profileStats(c));
});
