import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { feedFn, feedPostFn } from "./fns";
import type { FeedFilter } from "./kinds";

export type { FeedAuthor, FeedPage, FeedPhoto, FeedPost, FeedReply, PostLoves } from "./feed.server";

/** The feed, newest first, 20 posts a page; each filter caches its own pages (members and admins; the server checks). */
export const feedQuery = (filter: FeedFilter) =>
  infiniteQueryOptions({
    queryKey: ["feed", filter],
    queryFn: ({ pageParam }) => feedFn({ data: { filter, cursor: pageParam } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/** The one post a shared link opens the feed with (/feed?post=<id>), by the feed's own rules; a 404 when it is gone. */
export const feedPostQuery = (id: string) => queryOptions({ queryKey: ["feed-post", id], queryFn: () => feedPostFn({ data: { id } }) });
