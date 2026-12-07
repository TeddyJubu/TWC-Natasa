// Bring a guest (task SYE-70; the Tiers spec §2 "Bring a guest", §3 "First visit free by member invitation", §6). What
// the browser and the server share: which events welcome an invited guest, the limits, and what each side reads.
import type { Benefits } from "@/features/membership/plans";

/** The longest guest name kept. */
export const GUEST_NAME_MAX = 120;
/** The longest waiver an admin can save. */
export const WAIVER_MAX = 20_000;

/**
 * The events a member may bring a guest to, by the words in the event's Cal category (or, with none, its title), as
 * the calendar's kind colours read them (CANVAS_KINDS in src/features/cal/event-state.ts). Member: "Yes, to a Coffee
 * Connection or Happy Hour" (§2). Business: "Yes" (§2), within the events §3 lets a guest come to free, "Coffee
 * Connections, happy hours, meetups"; a ticketed event is never one (no tickets yet).
 */
export const GUEST_KINDS: Readonly<Record<Exclude<Benefits, "guest">, readonly RegExp[]>> = {
  member: [/\bcoffee\b/i, /\bhappy[- ]hour\b/i],
  business: [/\bcoffee\b/i, /\bhappy[- ]hour\b/i, /\bmeet-?up\b/i],
};

/** True when her benefits let her bring a guest to an event of this kind. */
export function kindWelcomesGuest(benefits: Benefits, event: { category: string | null; title: string }): boolean {
  if (benefits === "guest") return false;
  const words = event.category?.trim() || event.title;
  return GUEST_KINDS[benefits].some((kind) => kind.test(words));
}

/**
 * The event page's Bring a guest, for her: `off` shows nothing (no waiver yet, not signed in, an event that takes no
 * guest), `locked` says which plan has it, `open` offers the form, `invited` shows whom she invited.
 */
export type BringGuestView =
  | { state: "off" }
  | { state: "locked"; locked: string }
  | { state: "open"; title: string }
  | { state: "invited"; title: string; guest: { name: string; email: string }; acceptedAt: string | null };

/** What the guest's link opens: whom from, the event as a visitor sees it, and the waiver to accept. */
export type GuestInviteView = {
  guestName: string;
  memberName: string;
  event: { title: string; startTime: string; endTime: string; timeZone: string; location: string | null };
  waiver: string;
};

/** /admin/guests: the waiver as saved, and how many invitations there are. */
export type AdminGuestWaiver = { body: string; updatedAt: string | null; invited: number; accepted: number };

/** The one answer for a guest link that opens nothing. */
export const INVALID_INVITE = "This invitation isn’t open: it may have been used already, withdrawn, or the event may have started. Ask the member who invited you.";
