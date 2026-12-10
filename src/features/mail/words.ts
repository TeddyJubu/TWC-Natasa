// Admin Mail's words shared by the Mail page and the Inbox's Reply by email.
import { UNREACHABLE } from "@/app/api";
import { Refusal } from "@/app/refusal";
import type { ForwardOutcome, ReplyOutcome } from "./mail.server";

/** A failure in words: no answer at all (offline, the connection dropped) is the app's own sentence, never the browser's "Failed to fetch". */
export const errorWords = (error: unknown) => error instanceof TypeError || (error instanceof Refusal && error.status === 0)
  ? UNREACHABLE
  : (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";

/** "Hi Maya," for a plain first name; "Hi," otherwise. Only a starting point: she edits it. */
export const greeting = (name: string) => {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}][\p{L}'’.-]{0,59}$/u.test(first) ? `Hi ${first},\n\n` : "Hi,\n\n";
};

/** A sent reply's outcome, in words: a missing Sent copy is said, and the reply is never sent again. */
export const sentWords = (r: ReplyOutcome) => `${r.copied
  ? "Sent. It’s in Gmail’s Sent too."
  : "Sent, but the copy in Gmail’s Sent is missing (Gmail didn’t take it). Don’t send it again: it went out."}${r.missed?.length
  ? ` It didn’t reach ${r.missed.join(", ")}: ${r.missed.length === 1 ? "that address" : "those addresses"} bounced or ${r.missed.length === 1 ? "is" : "are"} blocked by the site’s mail service.`
  : ""}`;

/** A forward's outcome: how many of the original's attachments went with it, then the reply's words. */
export const forwardWords = (r: ForwardOutcome) => `${r.attachments ? `Its ${r.attachments} ${r.attachments === 1 ? "attachment" : "attachments"} went with it. ` : ""}${sentWords(r)}`;

/** What Connect Gmail's return says (the callback puts it in the fragment, /admin/mail#gmail-<outcome>). */
export const CONNECT_OUTCOMES: Record<string, string> = {
  connected: "Gmail is connected. The club’s mail appears here within a minute.",
  expired: "That connection attempt had expired or was already used. Start again with Connect Gmail.",
  mismatch: "That connection was started by another admin or another sign-in. Start again with Connect Gmail.",
  cancelled: "Gmail wasn’t connected: the permission wasn’t given.",
  failed: "Gmail couldn’t be connected. Try again in a minute.",
  "wrong-account": "That Google account isn’t the club’s. Connect with the Gmail account the club’s mail goes to.",
  scope: "Gmail wasn’t connected: the permission to read and file the mail was unticked. Start again and leave it ticked.",
};
