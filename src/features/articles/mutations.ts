import { useMutation, useQueryClient } from "@tanstack/react-query";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { FEED_RESIZE, resizeImage } from "@/app/resize-image";
import { photoProblem } from "@/features/feed/mutations";
import { liftArticleLimitFn, publishArticleFn, removeArticleFn, unpublishArticleFn } from "./fns";
import type { Audience } from "@/features/feed/audience";
import type { ArticleSummary } from "./format";

/** `attempt`: the open editor's own mark, one for all its tries; `was`: the revision it was opened on (`MyArticles`). */
export type ArticleDraft = { attempt: string; was?: string; id?: string; title: string; body: string; cover?: File | null; removeCover?: boolean; /** Only when she changed it. */ audience?: Audience };

/** A picked cover, upright and at most 2048px a side, checked as the server checks it. */
export async function prepareCover(file: File): Promise<{ file?: File; problem?: string }> {
  const ready = await resizeImage(file, FEED_RESIZE);
  const problem = photoProblem(ready);
  return problem ? { problem } : { file: ready };
}

const refresh = (qc: ReturnType<typeof useQueryClient>) => Promise.all([qc.invalidateQueries({ queryKey: ["articles"] }), qc.invalidateQueries({ queryKey: ["feed"] })]);

export function useSaveArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (draft: ArticleDraft) => {
      const form = new FormData();
      if (draft.id) form.set("id", draft.id);
      if (draft.was) form.set("was", draft.was);
      form.set("title", draft.title);
      form.set("body", draft.body);
      if (draft.cover) form.set("cover", draft.cover);
      if (draft.audience) form.set("audience", draft.audience);
      if (draft.removeCover) form.set("removeCover", "on");
      return postApi<ArticleSummary & { body: string }>("/api/articles", form, { "Idempotency-Key": draft.attempt });
    },
    onSuccess: () => refresh(qc),
    // Changed or removed somewhere else since: her own articles are read again, so the editor takes what she hasn't touched.
    onError: (error) => { if (error instanceof Refusal && (error.status === 409 || error.status === 404)) return qc.invalidateQueries({ queryKey: ["articles", "mine"] }); },
  });
}

export function usePublishArticle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, on }: { id: string; on: boolean }) => (on ? publishArticleFn : unpublishArticleFn)({ data: { id } }),
    onSettled: () => refresh(qc),
  });
}

export function useRemoveArticle() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => removeArticleFn({ data: { id } }), onSettled: () => refresh(qc) });
}

export function useLiftArticleLimit() {
  return useMutation({ mutationFn: (memberId: string) => liftArticleLimitFn({ data: { memberId } }) });
}
