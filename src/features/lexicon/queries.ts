import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { lexiconDirectoryFn, lexiconProfileFn, meTooFn, ownLexiconFn, saveLexiconFn, setMemberTierFn } from "./fns";
import type { LexiconCard, LexiconPatch, LexiconProfile, OwnLexicon, PromptId, Tier } from "./prompts";

export type * from "./prompts";

/** The directory's cards (approved members and admins; the server checks). */
export const lexiconDirectoryQuery = queryOptions({
  queryKey: ["lexicon", "directory"],
  queryFn: (): Promise<LexiconCard[]> => lexiconDirectoryFn(),
});

export const lexiconProfileQuery = (slug: string) =>
  queryOptions({
    queryKey: ["lexicon", "profile", slug],
    queryFn: (): Promise<LexiconProfile | null> => lexiconProfileFn({ data: { slug } }),
  });

export const meTooQuery = (slug: string, prompt: PromptId) =>
  queryOptions({
    queryKey: ["lexicon", "me-too", slug, prompt],
    queryFn: (): Promise<LexiconCard[]> => meTooFn({ data: { slug, prompt } }),
  });

/** Her own Lexicon (keyed by her id; the server reads the session, never a passed id). */
export const ownLexiconQuery = (userId: string) =>
  queryOptions({
    queryKey: ["lexicon", "own", userId],
    queryFn: (): Promise<OwnLexicon> => ownLexiconFn(),
  });

/** Saves her Lexicon; what others read of her changes too, so every Lexicon read and her profile go stale. */
export function useSaveLexicon(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: LexiconPatch): Promise<OwnLexicon> => saveLexiconFn({ data: patch }),
    onSuccess: (own) => {
      qc.setQueryData(ownLexiconQuery(userId).queryKey, own);
      return Promise.all([["lexicon"], ["profile", userId], ["directory"], ["intros"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
  });
}

/** Admins: a member's tier and flags. */
export function useSetMemberTier() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; tier?: Tier; founding?: boolean; ambassador?: boolean }) => setMemberTierFn({ data: input }),
    onSuccess: () => Promise.all([["lexicon"], ["admin"], ["profile"], ["directory"], ["intros"], ["public-profiles"], ["badges"]].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}
