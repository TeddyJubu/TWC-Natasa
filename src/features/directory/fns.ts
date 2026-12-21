// Directory server functions. Each handler lazy-imports its server code and runs it through serve().
import { createServerFn } from "@tanstack/react-start";

/** A member's "This month": members and admins who may see that tab of hers; null otherwise. */
export const profileMonthFn = createServerFn()
  .validator((input: unknown) => ({ slug: typeof input === "object" && input && typeof (input as { slug?: unknown }).slug === "string" ? (input as { slug: string }).slug : "" }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./month.server")]);
    return serve((c) => m.profileMonth(c, data.slug));
  });

/**
 * The visitors' /directory page's few members (preview.server.ts): up to six who said yes to being shown, drawn anew on
 * every call, for anyone who may read the page. Not in PUBLIC_FNS: while the PIN is on the gate shuts it like the page.
 */
export const directoryPreviewFn = createServerFn().handler(async () => {
  const [{ serve }, p] = await Promise.all([import("@/server/context.server"), import("./preview.server")]);
  return serve((c) => p.directoryPreview(c));
});
