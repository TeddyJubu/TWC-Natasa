// The browser's side of the members' calendar feed: whether her link is on, and the two changes.
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { calendarFeedFn, mintCalendarFeedFn, turnOffCalendarFeedFn } from "./fns";

export const calendarFeedQuery = (userId: string) =>
  queryOptions({ queryKey: ["calendar-feed", userId], queryFn: () => calendarFeedFn() });

const useFeedChange = <T,>(userId: string, run: () => Promise<T>) => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => qc.invalidateQueries({ queryKey: ["calendar-feed", userId] }) });
};
/** A new link (replacing any old one); its URL is in the answer and nowhere else. */
export const useMintCalendarFeed = (userId: string) => useFeedChange(userId, () => mintCalendarFeedFn());
export const useTurnOffCalendarFeed = (userId: string) => useFeedChange(userId, () => turnOffCalendarFeedFn());

/** Google's "add by URL" link and the webcal address Apple and Outlook subscribe to, for one feed URL. */
export function subscribeLinks(url: string) {
  const webcal = url.replace(/^https?:/, "webcal:");
  return { google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`, webcal };
}
