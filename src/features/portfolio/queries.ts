import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { postApi } from "@/app/api";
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
  });
}

/** Adds a photo, shrunk and upright first, as a portrait is. */
export const useAddPortfolioPhoto = (userId: string) => useOwnChange(userId, async ({ file, alt }: { file: File; alt: string }) => {
  const form = new FormData();
  form.set("kind", "portfolio");
  form.set("alt", alt);
  form.set("file", await prepareImage(file, "avatar"));
  return postApi<OwnPortfolio>("/api/images", form);
});

export const useRemovePortfolioPhoto = (userId: string) => useOwnChange(userId, (id: number) => removePortfolioPhotoFn({ data: { id } }));
