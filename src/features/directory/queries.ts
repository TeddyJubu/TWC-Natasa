import { queryOptions } from "@tanstack/react-query";
import { pinlessOn } from "@/app/site-preview";
import { directoryPreviewFn, profileMonthFn } from "./fns";
import type { MonthEvent } from "./lexicon-shape";
import type { DirectoryPreview } from "./preview.server";

export type { DirectoryPreview, PreviewMember } from "./preview.server";

/** Her "This month" events (the server checks the reader may see that tab). */
export const profileMonthQuery = (slug: string) =>
  queryOptions({
    queryKey: ["lexicon", "month", slug],
    queryFn: (): Promise<MonthEvent[] | null> => profileMonthFn({ data: { slug } }),
  });

const NOBODY: DirectoryPreview = { members: [] };

/**
 * The members the visitors' /directory page shows: up to six who said yes, a new random draw every visit. Never kept:
 * fresh for no time at all, dropped as soon as the page lets go of it, and not read again on a focus or a reconnect, so
 * one visit shows one draw and the next shows another (the answer is `private, no-store` on the wire too). Read in the
 * browser only, so no member is in the page's HTML; on the open home without the PIN (`pinlessOn`) nobody, without
 * asking, as the roster's query does.
 */
export const directoryPreviewQuery = queryOptions({
  queryKey: ["directory", "preview"],
  queryFn: (): Promise<DirectoryPreview> => (pinlessOn() ? Promise.resolve(NOBODY) : directoryPreviewFn()),
  staleTime: 0,
  gcTime: 0,
  refetchOnMount: "always",
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
  retry: false,
});
