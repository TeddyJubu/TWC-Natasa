// The Monday Highlights picker's server functions (admins only); each handler lazy-imports highlights.server.ts and
// runs it through serve(), whose domain code checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

export const adminHighlightsFn = createServerFn().handler(async () => {
  const [{ serve }, h] = await Promise.all([import("@/server/context.server"), import("./highlights.server")]);
  return serve((c) => h.adminHighlights(c));
});

export const pickHighlightFn = createServerFn({ method: "POST" })
  .validator(pass<{ week: string; member: string; was?: string | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, h] = await Promise.all([import("@/server/context.server"), import("./highlights.server")]);
    return serve((c) => h.pickHighlight(c, data));
  });

export const clearHighlightFn = createServerFn({ method: "POST" })
  .validator(pass<{ week: string; member?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, h] = await Promise.all([import("@/server/context.server"), import("./highlights.server")]);
    return serve((c) => h.clearHighlight(c, data));
  });
