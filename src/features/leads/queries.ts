import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { deleteLeadFn, leadFormFn, markLeadFn, ownLeadsFn, profileStatsFn, recordViewFn, sendLeadFn } from "./fns";
import type { LeadForm, OwnLeads, ProfileStats } from "./types";

export type * from "./types";

/** A profile's lead form (null = this reader may not send one there; the server decides). */
export const leadFormQuery = (slug: string) =>
  queryOptions({ queryKey: ["leads", "form", slug], queryFn: (): Promise<LeadForm | null> => leadFormFn({ data: { slug } }) });

/** Her own leads (keyed by her id; the server reads the session, never a passed id). */
export const ownLeadsQuery = (userId: string) =>
  queryOptions({ queryKey: ["leads", "own", userId], queryFn: (): Promise<OwnLeads> => ownLeadsFn() });

/** Her own profile stats. */
export const profileStatsQuery = (userId: string) =>
  queryOptions({ queryKey: ["leads", "stats", userId], queryFn: (): Promise<ProfileStats> => profileStatsFn() });

/** Records one view of a profile once it is on screen (not on a hover's preload); the server decides whether it counts. */
export const recordView = (slug: string) => recordViewFn({ data: { slug } }).catch(() => undefined);

export function useSendLead(slug: string) {
  return useMutation({ mutationFn: (message: string) => sendLeadFn({ data: { slug, message } }) });
}

export function useMarkLead(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: number; read: boolean }): Promise<OwnLeads> => markLeadFn({ data: input }),
    onSuccess: (own) => qc.setQueryData(ownLeadsQuery(userId).queryKey, own),
  });
}

export function useDeleteLead(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number): Promise<OwnLeads> => deleteLeadFn({ data: { id } }),
    onSuccess: (own) => qc.setQueryData(ownLeadsQuery(userId).queryKey, own),
  });
}
