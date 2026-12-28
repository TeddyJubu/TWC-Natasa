import { queryOptions } from "@tanstack/react-query";
import { messagesUnreadFn } from "./fns";

/**
 * How many conversations have something unread, for the nav's badge: a number, or null when the service didn't answer in
 * time (no badge, never an error). Asked again every minute and when she returns to the tab; only while she may use messages.
 */
export const messagesUnreadQuery = queryOptions({
  queryKey: ["messages-unread"],
  queryFn: (): Promise<number | null> => messagesUnreadFn(),
  refetchInterval: 60_000,
  refetchOnWindowFocus: true,
  retry: false,
});
