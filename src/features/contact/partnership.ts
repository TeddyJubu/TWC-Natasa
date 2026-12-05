// The /partnerships inquiry as the form posts it. The check and the limits are schema.ts's, the ones POST
// /api/partnerships runs and migration 0002's table holds, so the page and the server can never disagree.
import { checkPartnership as check, COLLABORATION_TYPES, LIMITS, type CollaborationType, type PartnershipErrors } from "./schema";

const LABELS: Record<CollaborationType, string> = {
  host: "Host — open your space",
  teach: "Teach — share what you know",
  supply: "Supply — feed the room",
  support: "Support — underwrite a series",
  other: "Something else",
};
export const COLLABORATIONS = COLLABORATION_TYPES.map((value) => ({ value, label: LABELS[value] }));
export type Collaboration = CollaborationType;

export const PARTNERSHIP_LIMITS = LIMITS;

/** Exactly what POST /api/partnerships accepts. */
export type PartnershipInput = {
  kind: "partnership";
  name: string;
  email: string;
  business: string;
  collaboration_type: Collaboration;
  message: string;
  consent: true;
  /** A field people never see: a bot that fills it is thanked and dropped by the server. */
  honeypot: string;
};
export type PartnershipField = "name" | "email" | "business" | "collaboration_type" | "message" | "consent";
export type { PartnershipErrors };

/** The server's check on the form's fields, plus the wire's `kind` and the honeypot. */
export function checkPartnership(input: Record<string, unknown>): { value: PartnershipInput } | { errors: PartnershipErrors } {
  const checked = check(input);
  if ("errors" in checked) return checked;
  return { value: { kind: "partnership", ...checked.value, honeypot: typeof input.honeypot === "string" ? input.honeypot : "" } };
}
