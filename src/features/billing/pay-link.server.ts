// Server-only: the link that opens step 5 of joining, saving a card (membership payments slice B3, SYE-57). It names
// one application and the plan she chose there, and expires; it is signed with the app's secret, so nobody makes one
// for an application they don't have the link to. It travels in /join's answer, her thank-you email and /account.
import { createHmac, timingSafeEqual } from "node:crypto";
import { isAppliedPlan, type AppliedPlan } from "@/features/membership/plans";
import { authSecret } from "@/server/secret";

/** How long a link works: long enough for the thank-you email to be read late. */
export const PAY_LINK_DAYS = 30;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sign = (payload: string) => createHmac("sha256", authSecret()).update(`twc-pay-link:${payload}`).digest("base64url");

/** `<application>.<plan>.<expiry, seconds>.<signature>`. */
export function payToken(applicationId: string, plan: AppliedPlan, now = Date.now()): string {
  const payload = `${applicationId}.${plan}.${Math.floor(now / 1000) + PAY_LINK_DAYS * 86_400}`;
  return `${payload}.${sign(payload)}`;
}

/** The application and plan a link names, or null when it is malformed, forged or expired. */
export function readPayToken(token: unknown, now = Date.now()): { applicationId: string; plan: AppliedPlan } | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const [applicationId, plan, expiry, signature, ...rest] = token.split(".");
  if (rest.length || !UUID.test(applicationId ?? "") || !isAppliedPlan(plan) || !/^\d{1,12}$/.test(expiry ?? "") || !signature) return null;
  const expected = Buffer.from(sign(`${applicationId}.${plan}.${expiry}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(expiry) * 1000 <= now) return null;
  return { applicationId, plan };
}

/** The page the link opens, relative to the site. */
export const payPath = (token: string) => `/join/pay?t=${encodeURIComponent(token)}`;
