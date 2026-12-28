import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Visibility } from "@/features/lexicon/prompts";
import {
  adminRemoveGuestbookNoteFn, decideGuestbookNoteFn, deleteOwnGuestbookNoteFn, guestbookFn, ownGuestbookFn, setGuestbookVisibilityFn, writeGuestbookNoteFn,
} from "./fns";
import type { GuestbookDecision, GuestbookView, OwnGuestbook } from "./types";

export type * from "./types";

/** A profile's Guestbook tab (null = the reader may not see it; the server decides). */
export const guestbookQuery = (slug: string) =>
  queryOptions({
    queryKey: ["guestbook", "profile", slug],
    queryFn: (): Promise<GuestbookView | null> => guestbookFn({ data: { slug } }),
  });

/** Her own Guestbook (keyed by her id; the server reads the session, never a passed id). */
export const ownGuestbookQuery = (userId: string) =>
  queryOptions({
    queryKey: ["guestbook", "own", userId],
    queryFn: (): Promise<OwnGuestbook> => ownGuestbookFn(),
  });

/** Every Guestbook read goes stale: a note's state shows on her page and on the writer's view of it. */
const stale = (qc: ReturnType<typeof useQueryClient>) => qc.invalidateQueries({ queryKey: ["guestbook"] });

export function useWriteGuestbookNote(slug: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: string): Promise<GuestbookView> => writeGuestbookNoteFn({ data: { slug, body } }),
    onSuccess: (view) => { qc.setQueryData(guestbookQuery(slug).queryKey, view); return stale(qc); },
    // Its answer may have been lost with the note already there: read again, and it shows as hers.
    onError: () => stale(qc),
  });
}

export function useDeleteOwnGuestbookNote() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => deleteOwnGuestbookNoteFn({ data: { id } }), onSettled: () => stale(qc) });
}

export function useDecideGuestbookNote(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: number; decision: GuestbookDecision }): Promise<OwnGuestbook> => decideGuestbookNoteFn({ data: input }),
    onSuccess: (own) => { qc.setQueryData(ownGuestbookQuery(userId).queryKey, own); return stale(qc); },
    // Refused: the note may be gone (its writer deleted it), so the list is read again.
    onError: () => stale(qc),
  });
}

export function useSetGuestbookVisibility(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (visibility: Visibility): Promise<OwnGuestbook> => setGuestbookVisibilityFn({ data: { visibility } }),
    onSuccess: (own) => { qc.setQueryData(ownGuestbookQuery(userId).queryKey, own); return stale(qc); },
  });
}

/** Admins: removes any note. Settled, not only done: a refused one may be gone already, and then it leaves the page. */
export function useAdminRemoveGuestbookNote() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => adminRemoveGuestbookNoteFn({ data: { id } }), onSettled: () => stale(qc) });
}
