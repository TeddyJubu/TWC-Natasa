// Account → Notifications and the bell in the browser (TWCN-19).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { weeklyEmailQuery } from "@/features/weekly/queries";
import { bellFn, markBellReadFn, notificationsFn, setNotificationPrefFn } from "./fns";
import type { EmailMode, Group } from "./catalogue";
import type { BellView, NotificationsView } from "./types";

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
