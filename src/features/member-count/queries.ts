import { queryOptions } from "@tanstack/react-query";
import { openMemberCountFn } from "./fns";

/** The number of members in the club's list; null (nothing shown) when it can't be read. Never breaks a page. */
export const memberCountQuery = queryOptions({
  queryKey: ["member-count"],
  queryFn: (): Promise<number | null> => openMemberCountFn().catch(() => null),
  staleTime: 5 * 60_000,
});
