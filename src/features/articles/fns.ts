// Articles' server functions. Each handler lazy-imports articles.server.ts (kept out of the client bundle) and runs it
// through serve(); the domain code checks who asks and validates the input. Saving (with its cover) is POST /api/articles.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** Her own articles and this month's allowance (approved members and admins). */
export const myArticlesFn = createServerFn()
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve(m.myArticles);
  });

/** One article's address: the article, a sign-in note, or null (404). */
export const articleFn = createServerFn()
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.readArticle(c, data?.slug));
  });

/** A member's published articles for her profile's Articles tab, by her member page's slug. */
export const memberArticlesFn = createServerFn()
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.memberArticles(c, data));
  });

/** Publishes her article within her monthly allowance. */
export const publishArticleFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.publishArticle(c, data));
  });

/** Takes her article down. */
export const unpublishArticleFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.unpublishArticle(c, data));
  });

/** Admins: removes an article for good, logged. */
export const removeArticleFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.removeArticle(c, data));
  });

/** Admins: lifts a member's allowance for this month, logged. */
export const liftArticleLimitFn = createServerFn({ method: "POST" })
  .validator(pass<Record<string, unknown>>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./articles.server")]);
    return serve((c) => m.liftArticleLimit(c, data));
  });
