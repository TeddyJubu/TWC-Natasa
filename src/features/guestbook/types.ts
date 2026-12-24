// The Guestbook's shapes (client-safe): what the profile's Guestbook tab and her own /account section read.
import type { Visibility } from "@/features/lexicon/prompts";

/** At most this many characters in a note (the database checks it too). */
export const NOTE_MAX = 280;

/** One shown note: its words and who wrote them (her catalogue slug only when she is listed in the directory). */
export type GuestbookNote = { id: number; body: string; at: string; writer: { name: string; slug?: string } };

/** A profile's Guestbook tab as this reader may see it. */
export type GuestbookView = {
  /** Approved notes, newest first. */
  notes: GuestbookNote[];
  /** The reader's own note on this profile, whatever its state: only she sees whether it is shown. */
  mine?: { id: number; body: string; shown: boolean };
  /** The reader may leave a note here (a member on a paid tier, not her own page, no note here yet). */
  canWrite: boolean;
  /** The reader is an admin: she may remove any note. */
  canRemove: boolean;
  /** The reader is the profile's owner (she decides on /account). */
  own: boolean;
};

/** A note she left on another member's page (`to`); `shown` once its owner has approved it. */
export type WrittenNote = { id: number; body: string; at: string; to: string; shown: boolean };

/** Her own Guestbook on /account: who may read it and the notes waiting on her, shown, or declined. */
export type OwnGuestbook = {
  visibility: Visibility;
  /** Guestbook is for every paid tier (ruling 4): false on the guest tier, where nobody may write to her. */
  open: boolean;
  pending: GuestbookNote[];
  approved: GuestbookNote[];
  declined: GuestbookNote[];
  /** The notes she has left herself, on any tier: hers to delete even where she can no longer open the page. */
  written: WrittenNote[];
};

export type GuestbookDecision = "approve" | "decline";
