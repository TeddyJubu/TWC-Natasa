// Server-only: which constellation an email belongs to, so which banner it wears (docs/agents/notifications.md, "The
// banner"). A mail about ONE constellation has that constellation's colour as its banner, with the group's whole name in
// place of the logo, on a black ground; every other mail has the club's black banner on the pale ground. This is the one
// table that decides it, per kind, and the one function `notify()` and `notifyAdmins()` ask; a sender may offer a
// constellation, never decide that a kind wears one.
//
// - `subject`: the constellation is the fact the mail is about (an application's, an event request's), and every admin
//   who gets the alert reads it at a glance, whatever she may read herself: the colour is what the alert says.
// - `own`: a member's mail about her own constellation (a new member or event in it). A reader who belongs to all of New
//   York (Business, Nonprofit, an admin: `citywideRooms`, docs/agents/accounts.md) has no one constellation, so hers is the
//   club's banner; so is one whose reach is unknown (an address with no account).
// Every other kind is the club's: account, money, security, decisions, replies, summaries, an event's mails (an event's
// constellation is only read from its title and place by the canvas, never recorded) and an admin's automation.
import type { ConId } from "@/features/directory/constellations";
import type { Kind } from "@/features/notifications/catalogue";

export type ConstellationRule = "subject" | "own";

export const CONSTELLATION_KINDS = {
  "admin.application": "subject",
  "admin.event_proposal": "subject",
  "admin.event_host": "subject",
  "community.new_member": "own",
  "community.new_event": "own",
} as const satisfies Partial<Record<Kind, ConstellationRule>>;

/** How far a reader sees: "all" of New York's five, "one" (her own constellation), or "unknown" (no account to ask). */
export type ReaderSees = "all" | "one" | "unknown";

/** The constellation this kind's mail wears for this reader, or undefined for the club's banner. */
export function constellationFor(kind: Kind, offered: ConId | undefined, reader: ReaderSees = "unknown"): ConId | undefined {
  if (!offered || !Object.hasOwn(CONSTELLATION_KINDS, kind)) return undefined;
  const rule = CONSTELLATION_KINDS[kind as keyof typeof CONSTELLATION_KINDS];
  return rule === "subject" || reader === "one" ? offered : undefined;
}
