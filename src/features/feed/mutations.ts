import { useMutation, useQueryClient, type InfiniteData, type QueryClient, type QueryKey } from "@tanstack/react-query";
import { postOnce, sendOnce } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { FEED_RESIZE, resizeImage } from "@/app/resize-image";
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from "@/features/members/mutations";
import { viewerQuery } from "@/features/members/queries";
import { setFollowFn } from "@/features/follows/fns";
import { followsQuery } from "@/features/follows/queries";
import { clearReportsFn, deletePostFn, deleteReplyFn, editPostFn, loveFn, loveReplyFn, muteFn, replyFn, reportPostFn, repostFn, savePostFn, setAudienceFn, voteFn } from "./fns";
import type { Audience } from "./audience";
import type { FeedKind, NewPoll, ReportReason } from "./kinds";
import type { FeedPage, FeedPost } from "./queries";

/** Rewrites one post in every cached feed (each filter keeps its own pages) and where a shared link shows it; `null` takes it out. */
function patchPost(qc: QueryClient, id: string, patch: (post: FeedPost) => FeedPost | null) {
  qc.setQueriesData<InfiniteData<FeedPage>>({ queryKey: ["feed"] }, (data) => data && {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      posts: page.posts.flatMap((p) => (p.id === id ? [patch(p)].filter((x): x is FeedPost => x !== null) : [p])),
    })),
  });
  // Her own post, deleted where a shared link shows it: the page says it's gone once that read is asked again.
  qc.setQueryData<FeedPost>(["feed-post", id], (p) => (p && (patch(p) ?? p)));
}

/** Removed since the feed was read (404): it is read again behind the refusal, so what is gone leaves the page. */
const goneToo = (qc: QueryClient, postId: string) => (error: Error) => {
  if (!(error instanceof Refusal && error.status === 404)) return;
  void qc.invalidateQueries({ queryKey: ["feed"] });
  void qc.invalidateQueries({ queryKey: ["feed-post", postId] });
};

export type DraftPhoto = { file: File; alt: string };
/** `to`: the constellation the composer names; the server refuses a post for it when that has changed. `audience`: who can see it. */
export type Draft = { audience: Audience; kind: FeedKind; body: string; photos: DraftPhoto[]; to: NonNullable<FeedPage["to"]>; mentions?: number[]; quote?: string; poll?: NewPoll };

/** A picked photo, upright and at most 2048px a side (big enough for "open full size"), ready for photoProblem. */
export const preparePhoto = (file: File): Promise<File> => resizeImage(file, FEED_RESIZE);

/** The same checks the server makes on every photo, so a member hears about a bad file before the upload. */
export function photoProblem(file: File): string | null {
  if (!AVATAR_TYPES.includes(file.type)) return "Please choose JPG, PNG or WebP photos.";
  if (file.size > AVATAR_MAX_BYTES) return "That photo is over 5 MB. Please choose a smaller one.";
  return null;
}

export function useCreatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, body, photos, to, audience, mentions, quote, poll }: Draft) => {
      const form = new FormData();
      form.set("kind", kind);
      form.set("body", body);
      form.set("to", to);
      form.set("audience", audience);
      for (const p of photos) { form.append("photo", p.file); form.append("alt", p.alt); }
      if (mentions?.length) form.set("mentions", JSON.stringify(mentions));
      if (quote) form.set("quote", quote);
      if (poll) form.set("poll", JSON.stringify(poll));
      return postOnce<{ id: string }>("/api/feed", form);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feed"] }),
    // Refused because her constellation isn't the one named: the feed is read again, so the composer names the new one.
    onError: (error) => { if (error instanceof Refusal && error.status === 409) void qc.invalidateQueries({ queryKey: ["feed"] }); },
  });
}

export function useLove(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => loveFn({ data: { postId, on } }),
    onSuccess: (loves) => patchPost(qc, postId, (p) => ({ ...p, ...loves })),
    onError: goneToo(qc, postId),
  });
}

export function useReply(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, mentions }: { body: string; mentions?: number[] }) =>
      sendOnce(`reply:${postId}`, (attempt) => replyFn({ data: { postId, body, attempt, ...(mentions?.length ? { mentions } : {}) } })),
    onSuccess: (replies) => patchPost(qc, postId, (p) => ({ ...p, replies })),
    onError: goneToo(qc, postId),
  });
}

export function useDeleteReply(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => deleteReplyFn({ data: { id } }),
    onSuccess: (replies) => patchPost(qc, postId, (p) => ({ ...p, replies })),
    onError: goneToo(qc, postId),
  });
}

/** Takes the post out at once, then refreshes (her tally and the week's count change too). */
export function useDeletePost(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => deletePostFn({ data: { id: postId } }),
    onSuccess: () => {
      patchPost(qc, postId, () => null);
      void qc.resetQueries({ queryKey: ["feed-post", postId] });
      return qc.invalidateQueries({ queryKey: ["feed"] });
    },
    onError: goneToo(qc, postId),
  });
}

/** Passes it on, or takes that back. The lists stay as they are: her own press never moves the post she is reading. */
export function useRepost(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => repostFn({ data: { postId, on } }),
    onSuccess: (reposts) => patchPost(qc, postId, (p) => ({ ...p, ...reposts })),
    onError: goneToo(qc, postId),
  });
}

/** Saved for later, or let go. On the Saved tab a post let go stays until she leaves, so a slip is one press to undo. */
export function useSave(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => savePostFn({ data: { postId, on } }),
    onSuccess: ({ saved }) => {
      patchPost(qc, postId, (p) => ({ ...p, saved }));
      void qc.invalidateQueries({ queryKey: ["feed", "saved"], refetchType: "none" });
    },
    onError: goneToo(qc, postId),
  });
}

export function useVote(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (choice: number) => voteFn({ data: { postId, choice } }),
    onSuccess: (poll) => patchPost(qc, postId, (p) => ({ ...p, poll })),
    // Closed, or voted in another tab, since the feed was read: the poll is read again, so it shows its results.
    onError: (error) => {
      goneToo(qc, postId)(error);
      if (error instanceof Refusal && error.status === 409) void qc.invalidateQueries({ queryKey: ["feed"] });
    },
  });
}

export function useEditPost(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ body, mentions }: { body: string; mentions: number[] }) => editPostFn({ data: { id: postId, body, mentions } }),
    // Why it stands in this list (who reposted it) is the list's to know; the rest is the post's.
    onSuccess: (post) => patchPost(qc, postId, (p) => ({ ...post, ...(p.repostedBy ? { repostedBy: p.repostedBy } : {}) })),
    onError: goneToo(qc, postId),
  });
}

/** Who can see her own post, from now on. Its public page and whom she may name under it are asked again. */
export function useSetAudience(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (audience: Audience) => setAudienceFn({ data: { id: postId, audience } }),
    onSuccess: ({ audience }) => {
      patchPost(qc, postId, (p) => ({ ...p, audience }));
      void qc.invalidateQueries({ queryKey: ["public-post", postId] });
      void qc.invalidateQueries({ queryKey: ["feed-people", postId] });
    },
    onError: goneToo(qc, postId),
  });
}

export function useLoveReply(postId: string, replyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => loveReplyFn({ data: { replyId, on } }),
    onSuccess: (loves) => patchPost(qc, postId, (p) => ({ ...p, replies: p.replies.map((r) => (r.id === replyId ? { ...r, ...loves } : r)) })),
    onError: goneToo(qc, postId),
  });
}

/** Mutes a member, by her number, or lets her posts back in. */
export function useMute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { member: number; on: boolean }) => muteFn({ data: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["feed"] }),
  });
}

/** An admin who reports a post reads it as reported at once; nobody else is shown reports. */
export function useReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { postId: string; reason: ReportReason }) => reportPostFn({ data: v }),
    onSuccess: () => { if (qc.getQueryData(viewerQuery.queryKey)?.admin) void qc.invalidateQueries({ queryKey: ["feed"] }); },
  });
}

/** An admin has looked: the post stays, its reports go. */
export function useClearReports(postId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => clearReportsFn({ data: { postId } }),
    onSuccess: () => {
      patchPost(qc, postId, ({ reports: _, ...p }) => p);
      void qc.invalidateQueries({ queryKey: ["feed"] });
    },
    onError: goneToo(qc, postId),
  });
}

/** Follow from a post's menu: the same call, and the same lists read again, as FollowButton's. */
export function useFollow() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { member: number; on: boolean }) => setFollowFn({ data: v }),
    onSuccess: ({ following }, { member }) => {
      qc.setQueryData<number[]>(followsQuery.queryKey, (list = []) => (following ? [...new Set([...list, member])] : list.filter((n) => n !== member)));
      void qc.invalidateQueries({ queryKey: ["feed", "following"] });
    },
  });
}

/** Shows what is new at the top: back to the list's first page, read again. */
export function freshen(qc: QueryClient, queryKey: QueryKey) {
  qc.setQueryData<InfiniteData<FeedPage>>(queryKey, (data) => data && { pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) });
  return qc.invalidateQueries({ queryKey, exact: true });
}
