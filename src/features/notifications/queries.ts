// Account → Notifications in the browser (TWCN-19).
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { notificationsFn, setNotificationPrefFn } from "./fns";
import type { EmailMode, Group } from "./catalogue";
import type { NotificationsView } from "./types";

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
