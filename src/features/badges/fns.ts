// The badges' server functions. Each handler lazy-imports badges.server.ts (kept out of the client bundle) and runs it
// through serve(), which supplies this request's database and signed-in actor; the domain code checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** Every listed member's badges by card key (approved members and admins; another signed-in account gets {}). */
export const memberBadgesFn = createServerFn().handler(async () => {
  const [{ serve }, b] = await Promise.all([import("@/server/context.server"), import("./badges.server")]);
  return serve((c) => b.memberBadges(c));
});

/** Admins: award or take back one of those badges; logged in audit_log. */
export const setAwardedBadgeFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; badge: string; awarded: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, b] = await Promise.all([import("@/server/context.server"), import("./badges.server")]);
    return serve((c) => b.setAwardedBadge(c, data));
  });

/** Admins: the named Stars of the Month. */
export const starsOfTheMonthFn = createServerFn().handler(async () => {
  const [{ serve }, b] = await Promise.all([import("@/server/context.server"), import("./badges.server")]);
  return serve(b.starsOfTheMonth);
});

/** Admins: name or clear a month's star; logged in audit_log. */
export const setStarOfTheMonthFn = createServerFn({ method: "POST" })
  .validator(pass<{ month: string; id: string | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, b] = await Promise.all([import("@/server/context.server"), import("./badges.server")]);
    return serve((c) => b.setStarOfTheMonth(c, data));
  });
