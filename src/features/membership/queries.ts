// What she may do by tier, for the UI to show a locked feature as the spec words it (keyed by her id; the server
// reads the session, never a passed id).
import { queryOptions } from "@tanstack/react-query";
import { entitlementsFn } from "./fns";
import type { Entitlements } from "./plans";

export const entitlementsQuery = (userId: string) =>
  queryOptions({ queryKey: ["entitlements", userId], queryFn: (): Promise<Entitlements> => entitlementsFn() });
