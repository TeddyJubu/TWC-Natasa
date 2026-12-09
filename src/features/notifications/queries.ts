// Account → Notifications in the browser (TWCN-19).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { notificationsFn, pushFn, removePushFn, setNotificationPrefFn, setPushPrefFn, subscribePushFn } from "./fns";
import type { EmailMode, Group } from "./catalogue";
import type { NotificationsView, PushView } from "./types";

export type * from "./types";

export const notificationsQuery = queryOptions({
  queryKey: ["notifications", "prefs"],
  queryFn: (): Promise<NotificationsView> => notificationsFn(),
});

/** Stores one choice; the server's answer is the page. */
export function useSetNotificationPref() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { group: Group; email: EmailMode }) => setNotificationPrefFn({ data: input }),
    onSuccess: (view) => qc.setQueryData(notificationsQuery.queryKey, view),
    onError: () => qc.invalidateQueries({ queryKey: notificationsQuery.queryKey }),
  });
}

export const pushQuery = queryOptions({
  queryKey: ["notifications", "push"],
  queryFn: (): Promise<PushView> => pushFn(),
});

/** One of the push calls (a device on or off, a group's choice); the server's answer is the push section. */
function usePushChange<T>(call: (input: T) => Promise<PushView>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: call,
    onSuccess: (view) => qc.setQueryData(pushQuery.queryKey, view),
    onError: () => qc.invalidateQueries({ queryKey: pushQuery.queryKey }),
  });
}

export const useSubscribePush = () => usePushChange((input: { endpoint: string; keys: { p256dh: string; auth: string }; label: string }) => subscribePushFn({ data: input }));
export const useRemovePush = () => usePushChange((input: { id: number } | { endpoint: string }) => removePushFn({ data: input }));
export const useSetPushPref = () => usePushChange((input: { group: Group; push: boolean }) => setPushPrefFn({ data: input }));
