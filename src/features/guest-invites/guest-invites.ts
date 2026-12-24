// Bring a guest (task SYE-70; the Tiers spec §2 "Bring a guest", §3 "First visit free by member invitation", §6). What
// the browser and the server share: which events welcome an invited guest, the limits, and what each side reads.
import type { Benefits } from "@/features/membership/plans";
import { CANVAS_KINDS } from "@/features/cal/event-state";

/** The longest guest name kept. */
export const GUEST_NAME_MAX = 120;
/** The longest waiver an admin can save. */
export const WAIVER_MAX = 20_000;

const [COFFEE, MEETUP, HAPPY_HOUR] = [1, 4, 7];
/**
 * The events a member may bring a guest to, by the kind of the event's Cal category (or, with none, its title), read
 * as the calendar's kind colours read it: the first of CANVAS_KINDS (src/features/cal/event-state.ts) it names, so a
 * "Happy Hour Panel" is a panel. Member: "Yes, to a Coffee Connection or Happy Hour" (§2). Business: "Yes" (§2),
 * within the events §3 lets a guest come to free, "Coffee Connections, happy hours, meetups"; a ticketed event is never
 * one (no tickets yet). Indexes into CANVAS_KINDS.
 */
export const GUEST_KINDS: Readonly<Record<Exclude<Benefits, "guest">, readonly number[]>> = {
  member: [COFFEE, HAPPY_HOUR],
  business: [COFFEE, HAPPY_HOUR, MEETUP],
};

/** True when her benefits let her bring a guest to an event of this kind. A plural ("Happy Hours", "Meetups") is its kind. */
export function kindWelcomesGuest(benefits: Benefits, event: { category: string | null; title: string }): boolean {
  if (benefits === "guest") return false;
  const words = (event.category?.trim() || event.title).replace(/\b(hour|meet-?up)s\b/gi, "$1");
  return GUEST_KINDS[benefits].includes(CANVAS_KINDS.findIndex((kind) => kind.test(words)));
}

/**
 * The event page's Bring a guest, for her: `off` shows nothing (no waiver yet, not signed in, an event that takes no
 * guest), `locked` says which plan has it, `open` offers the form, `invited` shows whom she invited.
 */
export type BringGuestView =
  | { state: "off" }
  | { state: "locked"; locked: string }
  | { state: "open"; title: string }
  | { state: "invited"; title: string; guest: { name: string; email: string }; acceptedAt: string | null; cancelled?: true };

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
