// Portfolio server functions: each lazy-imports portfolio.server.ts and runs it through serve(). Adding a photo is an
// upload, so it goes through POST /api/images (kind "portfolio", members.server.ts).
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** Her own photos: approved members and admins. */
export const ownPortfolioFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./portfolio.server")]);
  return serve(m.ownPortfolio);
});

/** The photos on a member's page, or null when this reader may not see them (signed out included) or there are none. */
export const memberPortfolioFn = createServerFn()
  .validator((input: unknown) => {
    const slug = typeof input === "object" && input ? (input as { slug?: unknown }).slug : undefined;
    return { slug: typeof slug === "string" ? slug : "" };
  })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./portfolio.server")]);
    return serve((c) => m.memberPortfolio(c, data.slug));
  });

export const removePortfolioPhotoFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./portfolio.server")]);
    return serve((c) => m.removePortfolioPhoto(c, data));
  });
