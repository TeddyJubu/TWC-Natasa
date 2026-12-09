// Server-only: a notification group's one-click unsubscribe (TWCN-19; docs/agents/notifications.md). The link names her
// account and one group, never her address, and is signed with the app's secret, so nobody makes one for another
// account or another group. It has no expiry: a mail read a year later still stops what it says. The same link is in
// the mail's body (`/unsubscribe#t=…`, a page that asks before it acts, so a scanner that opens links turns nothing
// off) and in RFC 8058's List-Unsubscribe header (`/api/unsubscribe?t=…`, which a mail provider POSTs to directly).
import { createHmac, timingSafeEqual } from "node:crypto";
import { DEFAULTS, isGroup, type Group } from "@/features/notifications/catalogue";
import { appUrl } from "./config";
import { authSecret } from "./secret";

const UUIDISH = /^[A-Za-z0-9_-]{8,64}$/;
const sign = (payload: string) => createHmac("sha256", authSecret()).update(`twc-unsubscribe:${payload}`).digest("base64url");

/** `<account>.<group>.<signature>`. */
export function unsubscribeToken(userId: string, group: Group): string {
  const payload = `${userId}.${group}`;
  return `${payload}.${sign(payload)}`;
}

/** The account and group a link names, or null when it is malformed or forged. */
export function readUnsubscribeToken(token: unknown): { userId: string; group: Group } | null {
  if (typeof token !== "string" || token.length > 200) return null;
  const [userId, group, signature, ...rest] = token.split(".");
  if (rest.length || !UUIDISH.test(userId ?? "") || !isGroup(group) || !signature) return null;
  const expected = Buffer.from(sign(`${userId}.${group}`));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  return { userId: userId!, group };
}

/** One group's one-click line. */
export const unsubscribeLine = (userId: string, group: Group): string =>
  `To stop emails like this (${DEFAULTS[group].label}), turn them off in one click: ${appUrl()}/unsubscribe#t=${unsubscribeToken(userId, group)}`;

/** The lines added under an optional notification's text. */
export function unsubscribeFooter(userId: string, group: Group): string {
  return [unsubscribeLine(userId, group), `Choose what we email you: ${appUrl()}/account/notifications`].join("\n");
}

/** RFC 8058's headers, which Cloudflare Email Sending allows only with an https address: none on an http APP_URL (development). */
export function unsubscribeHeaders(userId: string, group: Group): { "List-Unsubscribe"?: string; "List-Unsubscribe-Post"?: "List-Unsubscribe=One-Click" } {
  const origin = appUrl();
  if (!origin.startsWith("https://")) return {};
  return {
    "List-Unsubscribe": `<${origin}/api/unsubscribe?t=${encodeURIComponent(unsubscribeToken(userId, group))}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}
