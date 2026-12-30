// The topic of the admins' notice that a visitor RSVP'd (`admin.guest_rsvp`): by a hash of her address and the event, since a
// visitor has no account to name it by, and a topic holds ids only. erasePerson finds hers by the same hash. Relative
// imports only: erase-person.ts runs under plain Node.
import { createHash } from "node:crypto";

/** Every such notice about one address starts with this. */
export const guestRsvpPrefix = (email: string) => `guest-rsvp:${createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 32)}:`;
export const guestRsvpTopic = (email: string, eventUid: string) => `${guestRsvpPrefix(email)}${eventUid}`;
