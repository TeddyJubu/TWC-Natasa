// The free-until line (owner's decision, 2026-12-14): on the membership arches and the application, until paid membership
// starts. It shares billing's own start instant, so it goes when charging can begin.
import { PAID_FROM as PAID_FROM_INSTANT } from "@/features/billing/plans";
import { PAID_FROM } from "./plans";

/** The line, or null from 1 January 2027, midnight in New York. */
export const freeUntilLine = (now = Date.now()) =>
  now < PAID_FROM_INSTANT ? `Membership is free until ${PAID_FROM}. Paid plans start that day.` : null;
