// Eve's payment operations (TWCN-20). Each domain function refuses while PAYMENTS_ENABLED is off, so these exist on a
// site without payments and refuse there, as the admin page's buttons do.
import type { EveOperation } from "../define.server";

export const PAYMENT_OPS: Record<string, EveOperation> = {};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const PAYMENTS_PENDING: Record<string, string> = {
  "features/admin/billing-actions.server.ts#refundPayment": "TWCN-20 People PR",
  "features/admin/billing-actions.server.ts#giveBusinessTrial": "TWCN-20 People PR",
  "features/admin/billing-actions.server.ts#endBusinessTrial": "TWCN-20 People PR",
  "features/admin/billing-actions.server.ts#cancelForConduct": "TWCN-20 People PR",
};
