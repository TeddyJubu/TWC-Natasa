import { queryOptions } from "@tanstack/react-query";
import { profileMonthFn } from "./fns";
import type { MonthEvent } from "./lexicon-shape";

/** Her "This month" events (the server checks the reader may see that tab). */
export const profileMonthQuery = (slug: string) =>
  queryOptions({
    queryKey: ["lexicon", "month", slug],
    queryFn: (): Promise<MonthEvent[] | null> => profileMonthFn({ data: { slug } }),
  });
