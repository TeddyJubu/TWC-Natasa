// My market server functions. Each handler lazy-imports market.server.ts and runs it through serve(), which supplies
// this request's database and signed-in actor; market.server.ts checks who asks.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const slugOf = (input: unknown) => {
  const s = typeof input === "object" && input ? (input as Record<string, unknown>).slug : undefined;
  return typeof s === "string" ? s : "";
};

/** A profile's My market tab, or null when this reader may not see it (signed out included). */
export const marketTabFn = createServerFn()
  .validator((input: unknown) => ({ slug: slugOf(input) }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
    return serve((c) => m.marketTab(c, data.slug));
  });

/** Her own listings: approved members and admins. */
export const ownMarketFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
  return serve((c) => m.ownMarket(c));
});

export const saveMarketItemFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
    return serve((c) => m.saveMarketItem(c, data));
  });

export const deleteMarketItemFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
    return serve((c) => m.deleteMarketItem(c, data));
  });

export const setMarketVisibilityFn = createServerFn({ method: "POST" })
  .validator(pass<{ visibility: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
    return serve((c) => m.setMarketVisibility(c, data));
  });

/** Admins only: takes a member's listing down (confirmed, logged). */
export const removeMarketItemFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: number; confirm: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./market.server")]);
    return serve((c) => m.removeMarketItem(c, data));
  });
