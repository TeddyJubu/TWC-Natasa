// Account → Notifications and the bell in the browser (TWCN-19).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { weeklyEmailQuery } from "@/features/weekly/queries";
import { bellFn, markBellReadFn, notificationsFn, pushFn, removePushFn, setNotificationPrefFn, setPushPrefFn, subscribePushFn } from "./fns";
import type { EmailMode, Group } from "./catalogue";
import type { BellView, NotificationsView, PushView } from "./types";

export type * from "./types";

export const notificationsQuery = queryOptions({
  queryKey: ["notifications", "prefs"],
  queryFn: (): Promise<NotificationsView> => notificationsFn(),
});

/** Stores one choice; the server's answer is the page. */
export function useSetNotificationPref() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { group: Group; email: EmailMode } | { group: Group; inApp: boolean }) => setNotificationPrefFn({ data: input }),
    onSuccess: (view, input) => {
      qc.setQueryData(notificationsQuery.queryKey, view);
      // Community is the Monday email's too: its checkbox reads both.
      if (input.group === "community") void qc.invalidateQueries({ queryKey: weeklyEmailQuery.queryKey });
    },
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

/** Her bell: asked again every minute while the page is open, and when she comes back to the tab. */
export const bellQuery = queryOptions({
  queryKey: ["notifications", "bell"],
  queryFn: (): Promise<BellView> => bellFn(),
  refetchInterval: 60_000,
});

/** Marks some or all of hers read; the server's answer is the bell. */
export function useMarkBellRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { ids: number[] } | { all: true }) => markBellReadFn({ data: input }),
    onSuccess: (view) => qc.setQueryData(bellQuery.queryKey, view),
  });
}
