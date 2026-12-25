import * as React from "react";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { newAttempt } from "@/app/api";
import { acceptGuestInviteFn, adminGuestWaiverFn, bringGuestFn, inviteGuestFn, openGuestInviteFn, setGuestWaiverFn, withdrawGuestFn } from "./fns";
import type { AdminGuestWaiver, BringGuestView, GuestInviteView } from "./guest-invites";

/** The event page's Bring a guest for whoever is reading. */
export const bringGuestQuery = (eventUid: string) =>
  queryOptions({
    queryKey: ["guest-invites", "event", eventUid],
    queryFn: (): Promise<BringGuestView> => bringGuestFn({ data: { eventUid } }),
  });

/** What a guest's link opens. Reading never uses the link up. */
export const guestInviteQuery = (token: string) =>
  queryOptions({
    queryKey: ["guest-invites", "link", token],
    queryFn: (): Promise<GuestInviteView | null> => openGuestInviteFn({ data: { token } }),
    retry: false,
  });

export const adminGuestWaiverQuery = queryOptions({
  queryKey: ["guest-invites", "admin"],
  queryFn: (): Promise<AdminGuestWaiver> => adminGuestWaiverFn(),
});

export function useInviteGuest(eventUid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (guest: { name: string; email: string }): Promise<BringGuestView> => inviteGuestFn({ data: { eventUid, ...guest } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["guest-invites", "event", eventUid] }),
  });
}

export function useWithdrawGuest(eventUid: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (): Promise<void> => withdrawGuestFn({ data: { eventUid } }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["guest-invites", "event", eventUid] }),
  });
}

export function useAcceptGuestInvite(token: string) {
  const qc = useQueryClient();
  // One mark for her page: pressed again after a lost answer, it is the same acceptance.
  const [attempt] = React.useState(newAttempt);
  return useMutation({
    mutationFn: (waiver: string): Promise<{ emailed: boolean }> => acceptGuestInviteFn({ data: { token, waiver, attempt } }),
    // A changed waiver is shown again to read; anything else leaves the page as it is.
    onError: (error) => { if ((error as { code?: string }).code === "WAIVER_CHANGED") void qc.invalidateQueries({ queryKey: ["guest-invites", "link", token] }); },
  });
}

export function useSetGuestWaiver() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: { body: string; was: string }): Promise<AdminGuestWaiver> => setGuestWaiverFn({ data }),
    onError: () => qc.invalidateQueries({ queryKey: adminGuestWaiverQuery.queryKey }),
    onSuccess: (saved) => {
      qc.setQueryData(adminGuestWaiverQuery.queryKey, saved);
      // Every event's Bring a guest turns on or off with it.
      void qc.invalidateQueries({ queryKey: ["guest-invites", "event"] });
    },
  });
}
