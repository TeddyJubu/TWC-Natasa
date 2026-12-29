import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import { feedFn, feedNewsFn, feedPostFn, mentionableFn, publicPostFn } from "./fns";
import type { Audience } from "./audience";
import type { FeedFilter, FeedScope } from "./kinds";

export type { FeedAuthor, FeedMember, FeedPage, FeedPhoto, FeedPost, FeedReply, Poll, PostLoves, PublicPost, QuotedPost } from "./feed.server";

/** Whose posts beside the two tabs' own: what she searches for (`q`), or one member's, by her number (`by`). */
export type Narrowed = { q?: string; by?: number };
const listKey = (filter: FeedFilter, scope: FeedScope, { q, by }: Narrowed) =>
  by ? ["member", by] : q ? ["search", q, filter] : scope === "all" ? [filter] : [scope, filter];
// A member's own list has no filters over it, so the one chosen on the feed doesn't follow her there.
const listInput = (filter: FeedFilter, scope: FeedScope, { q, by }: Narrowed) => ({ filter: by ? "all" as const : filter, ...(scope === "all" ? {} : { scope }), ...(q ? { q } : {}), ...(by ? { by } : {}) });

/**
 * The feed, newest first, 20 posts a page; each filter caches its own pages (members and admins; the server checks).
 * `scope` "following" is the Following tab, only the members she follows, and "saved" the posts she saved: pages of their
 * own under `["feed", scope]`, as a search's are under `["feed", "search"]` and a member's under `["feed", "member"]`.
 */
export const feedQuery = (filter: FeedFilter, scope: FeedScope = "all", narrowed: Narrowed = {}) =>
  infiniteQueryOptions({
    queryKey: ["feed", ...listKey(filter, scope, narrowed)],
    queryFn: ({ pageParam }) => feedFn({ data: { ...listInput(filter, scope, narrowed), cursor: pageParam } }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
  });

/** How often an open feed asks whether something new has come. Not while its tab is hidden (React Query's own rule). */
export const NEWS_EVERY_MS = 45_000;
/** What has come into the list since it was read, asked after a while and never at once: the list has just said. */
export const feedNewsQuery = (filter: FeedFilter, scope: FeedScope, top: string) => queryOptions({
  queryKey: ["feed-new", ...listKey(filter, scope, {}), top],
  queryFn: () => feedNewsFn({ data: { ...listInput(filter, scope, {}), top } }),
  initialData: { count: 0, faces: [] as { name: string; image?: string }[] },
  staleTime: NEWS_EVERY_MS,
  refetchInterval: NEWS_EVERY_MS,
});

/** The one post a shared link opens the feed with (/feed?post=<id>), by the feed's own rules; a 404 when it is gone. */
export const feedPostQuery = (id: string) => queryOptions({ queryKey: ["feed-post", id], queryFn: () => feedPostFn({ data: { id } }) });

/** A post anyone with its link may read, for its own page (/posts/<id>); null for every other. */
export const publicPostQuery = (id: string) => queryOptions({ queryKey: ["public-post", id], queryFn: () => publicPostFn({ data: { id } }) });

/** Whom she may name with @: her own posts' readers, for whom she is writing to, or those of the post she replies under. */
export const mentionableQuery = (postId?: string, audience: Audience = "area") => queryOptions({
  queryKey: ["feed-people", postId ?? `mine:${audience}`], queryFn: () => mentionableFn({ data: postId ? { postId } : { audience } }), staleTime: 5 * 60_000,
});
