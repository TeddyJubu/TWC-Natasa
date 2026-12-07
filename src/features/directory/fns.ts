// Directory server functions. Each handler lazy-imports its server code and runs it through serve().
import { createServerFn } from "@tanstack/react-start";

/** A member's "This month": members and admins who may see that tab of hers; null otherwise. */
export const profileMonthFn = createServerFn()
  .validator((input: unknown) => ({ slug: typeof input === "object" && input && typeof (input as { slug?: unknown }).slug === "string" ? (input as { slug: string }).slug : "" }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./month.server")]);
    return serve((c) => m.profileMonth(c, data.slug));
  });
