import { useMutation, useQueryClient, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { postOnce, sendOnce } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { FEED_RESIZE, resizeImage } from "@/app/resize-image";
import { AVATAR_MAX_BYTES, AVATAR_TYPES } from "@/features/members/mutations";
import { deletePostFn, deleteReplyFn, loveFn, replyFn } from "./fns";
import type { FeedKind } from "./kinds";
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
/** `to`: whom the composer says it goes to; the server refuses the post when that has changed. */
export type Draft = { kind: FeedKind; body: string; photos: DraftPhoto[]; to: NonNullable<FeedPage["to"]> };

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
    mutationFn: ({ kind, body, photos, to }: Draft) => {
      const form = new FormData();
      form.set("kind", kind);
      form.set("body", body);
      form.set("to", to);
      for (const p of photos) { form.append("photo", p.file); form.append("alt", p.alt); }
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
    mutationFn: (body: string) => sendOnce(`reply:${postId}`, (attempt) => replyFn({ data: { postId, body, attempt } })),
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
