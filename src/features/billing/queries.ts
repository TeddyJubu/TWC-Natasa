// Her billing page's data (membership payments slice B5), keyed by her id; the server reads the session, never a
// passed id.
import { queryOptions } from "@tanstack/react-query";
import { billingFn } from "./fns";
import type { BillingView } from "./billing-view";

export const billingQuery = (userId: string) =>
  queryOptions({ queryKey: ["billing", userId], queryFn: (): Promise<BillingView> => billingFn() });
