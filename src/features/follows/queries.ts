import { queryOptions } from "@tanstack/react-query";
import { followsFn } from "./fns";

/** The catalogue numbers of the members she follows (members whose plan reads the directory; hers alone, the server checks). */
export const followsQuery = queryOptions({
  queryKey: ["follows"],
  queryFn: (): Promise<number[]> => followsFn(),
});
