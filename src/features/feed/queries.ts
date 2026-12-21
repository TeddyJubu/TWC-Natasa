import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { feedFn, feedPostFn } from "./fns";
import type { FeedFilter, FeedScope } from "./kinds";

export type { FeedAuthor, FeedPage, FeedPhoto, FeedPost, FeedReply, PostLoves } from "./feed.server";

/**
 * The feed, newest first, 20 posts a page; each filter caches its own pages (members and admins; the server checks).
 * `scope` "following" is the Following tab: only the members she follows, in pages of their own under `["feed", "following"]`.
 */
export const feedQuery = (filter: FeedFilter, scope: FeedScope = "all") =>
  infiniteQueryOptions({
    queryKey: scope === "all" ? ["feed", filter] : ["feed", scope, filter],
    queryFn: ({ pageParam }) => feedFn({ data: { filter, cursor: pageParam, ...(scope === "all" ? {} : { scope }) } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/** The one post a shared link opens the feed with (/feed?post=<id>), by the feed's own rules; a 404 when it is gone. */
export const feedPostQuery = (id: string) => queryOptions({ queryKey: ["feed-post", id], queryFn: () => feedPostFn({ data: { id } }) });
