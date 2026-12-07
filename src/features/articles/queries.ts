import { queryOptions } from "@tanstack/react-query";
import { articleFn, memberArticlesFn, myArticlesFn } from "./fns";

export type * from "./format";

export const myArticlesQuery = queryOptions({ queryKey: ["articles", "mine"], queryFn: () => myArticlesFn() });
export const articleQuery = (slug: string) => queryOptions({ queryKey: ["articles", "one", slug], queryFn: () => articleFn({ data: { slug } }) });
/** A member's published articles, for her profile's Articles tab (members and admins; empty for anyone else). */
export const memberArticlesQuery = (slug: string) =>
  queryOptions({ queryKey: ["articles", "member", slug], queryFn: () => memberArticlesFn({ data: { slug } }) });
