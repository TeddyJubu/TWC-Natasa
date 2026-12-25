// The brief as a query: asked again each time the chat is opened, never on a timer.
import { queryOptions } from "@tanstack/react-query";
import { todayBriefFn } from "./fns";

export const todayBriefQuery = queryOptions({
  queryKey: ["eve", "today"],
  queryFn: () => todayBriefFn(),
  // Fresh only until the chat is next opened; a read that failed is asked once more, as every read is (queryDefaults).
  staleTime: 0,
});
