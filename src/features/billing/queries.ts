// Her billing page's data (membership payments slice B5), keyed by her id; the server reads the session, never a
// passed id.
import { queryOptions, useQuery } from "@tanstack/react-query";
import { billingFn } from "./fns";
import type { BillingView } from "./billing-view";

export const billingQuery = (userId: string) =>
  queryOptions({ queryKey: ["billing", userId], queryFn: (): Promise<BillingView> => billingFn() });

/**
 * The payments of an admin with no Membership card, while there is anything of hers to manage (the billing page lists
 * only what she may do). `on` is false for everyone whose Membership card has them, and then nothing is asked.
 */
export function useAdminBilling(userId: string, on: boolean) {
  const billing = useQuery({ ...billingQuery(userId), ...(on ? {} : { enabled: false }) }).data;
  return on && billing?.enabled && (billing.status !== "none" || billing.payLink || billing.cardSaved || billing.portal) ? billing : undefined;
}
