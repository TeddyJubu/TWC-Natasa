import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";
import { prepareImage } from "@/features/members/mutations";
import { ownPortfolioFn, removePortfolioPhotoFn } from "./fns";
import type { OwnPortfolio } from "./portfolio";

export type * from "./portfolio";

/** Her own photos (keyed by her id; the server reads the session, never a passed id). */
export const ownPortfolioQuery = (userId: string) =>
  queryOptions({ queryKey: ["portfolio", "own", userId], queryFn: (): Promise<OwnPortfolio> => ownPortfolioFn() });

/** A change of hers: her own list comes back in the answer; her page reads its photos with the rest of it. */
function useOwnChange<T>(userId: string, mutationFn: (input: T) => Promise<OwnPortfolio>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (own) => { qc.setQueryData(ownPortfolioQuery(userId).queryKey, own); },
    // A photo removed elsewhere since (404): her list is read again behind the refusal, so it leaves the page.
    onError: (error) => { if (error instanceof Refusal && error.status === 404) void qc.invalidateQueries({ queryKey: ["portfolio"] }); },
  });
}

/** Adds a photo, shrunk and upright first, as a portrait is. `attempt`: the open dialog's own mark, so a photo sent again after a lost answer is one. */
export const useAddPortfolioPhoto = (userId: string) => useOwnChange(userId, async ({ file, alt, attempt }: { file: File; alt: string; attempt: string }) => {
  const form = new FormData();
  form.set("kind", "portfolio");
  form.set("alt", alt);
  form.set("file", await prepareImage(file, "avatar"));
  return postApi<OwnPortfolio>("/api/images", form, { "Idempotency-Key": attempt });
});

export const useRemovePortfolioPhoto = (userId: string) => useOwnChange(userId, (id: number) => removePortfolioPhotoFn({ data: { id } }));
