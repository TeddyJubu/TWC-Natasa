// Guestbook server functions. Each handler lazy-imports its server code (kept out of the client bundle) and runs it
// through serve(), which supplies this request's database and signed-in actor; guestbook.server.ts checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const slugOf = (input: unknown) => { const s = typeof input === "object" && input ? (input as { slug?: unknown }).slug : undefined; return typeof s === "string" ? s : ""; };

/** A profile's Guestbook tab, or null when the reader may not see it. */
export const guestbookFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.guestbook(c, data.slug));
  });

/** Her own Guestbook on /account. */
export const ownGuestbookFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
  return serve(m.ownGuestbook);
});

export const writeGuestbookNoteFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.writeGuestbookNote(c, data));
  });

export const deleteOwnGuestbookNoteFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.deleteOwnGuestbookNote(c, data));
  });

export const decideGuestbookNoteFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.decideGuestbookNote(c, data));
  });

export const setGuestbookVisibilityFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.setGuestbookVisibility(c, data));
  });

/** Admins only: removes any note (logged). */
export const adminRemoveGuestbookNoteFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./guestbook.server")]);
    return serve((c) => m.adminRemoveGuestbookNote(c, data));
  });
