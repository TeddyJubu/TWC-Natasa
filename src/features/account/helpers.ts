import type * as React from "react";
import { UNREACHABLE } from "@/app/api";
import { isSignedOut } from "@/app/refusal";
import type { Profile } from "@/features/members/queries";
import type { ProfilePatch } from "@/features/members/mutations";

/** Inline `--hood` for a neighborhood color, consumed via `bg-(--hood)`. */
export const hoodStyle = (color?: string) => (color ? ({ "--hood": color } as React.CSSProperties) : undefined);

/**
 * What a failed call says: its own sentence, or, when the browser never got an answer (its TypeError: "Failed to fetch",
 * "Load failed", "NetworkError…"), the app's own words for that, as `postApi`'s NETWORK refusal says them (MEM-7).
 */
export const errorMessage = (error: unknown) =>
  error instanceof TypeError && /fetch|network|load failed/i.test(error.message) ? UNREACHABLE
    // Her session ended elsewhere (a password changed on another device): what she typed stays on the page.
    : isSignedOut(error) ? "You’ve been signed out. Log in again in another tab, then try again here: what you typed stays."
    : (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";

/** The draft's fields that differ from the saved profile, text trimmed: exactly what Save sends. */
export function changedFields(profile: Profile, draft: ProfilePatch): ProfilePatch {
  const changed: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(draft)) {
    const value = typeof raw === "string" ? raw.trim() : raw;
    if (value !== profile[key as keyof Profile]) changed[key] = value;
  }
  return changed as ProfilePatch;
}

/**
 * The draft over a profile saved from somewhere else on the page (the panel beside her star): a field she had put back as
 * it was follows the new value, and so does one she has just answered there (`given`), her latest word on it.
 */
export function rebaseProfile(old: Profile, next: Profile, draft: ProfilePatch, given: ProfilePatch = {}): ProfilePatch {
  const edited = changedFields(old, draft);
  return Object.fromEntries(Object.entries(draft).filter(([key]) => {
    const k = key as keyof ProfilePatch & keyof Profile;
    return old[k] === next[k] || (k in edited && !(k in given));
  }));
}

/** "January 2026", or null before an admin sets it. */
export const monthYear = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "America/New_York" }) : null;

/** The Save button's form: every profile input joins it through `form=`, so native validation runs on Save. */
export const PROFILE_FORM = "account-profile";
export const fieldId = (key: keyof Profile) => `account-${key}`;

export type CardKey = "where" | "directory" | "words";
/** A card's Edit button, where focus lands after Save or Discard closes the card (MEM-1). */
export const editButtonId = (key: CardKey) => `account-edit-${key}`;
/** Where you belong's own neighborhood picker: the same draft field as the Directory card's select, with its own id. */
export const WHERE_PICKER_ID = "account-where-neighborhood";

const WORDS: string[] = ["bio", "looking_for"] satisfies (keyof Profile)[];

/**
 * Where focus goes once Save or Discard has taken the save bar's buttons away: the Edit button of an open card her
 * changes were in (the first on the page when both), else of a card her changes were in, else of a card she had open,
 * else the directory switch (the one field outside a card).
 */
export function landingAfterSave(editing: Partial<Record<CardKey, boolean>>, changes: ProfilePatch) {
  const keys = Object.keys(changes);
  const changed: Record<CardKey, boolean> = {
    // The neighborhood is in both Where you belong and the Directory card: one field, two places to pick it.
    where: keys.includes("neighborhood"),
    directory: keys.some((k) => k !== "directory_visible" && !WORDS.includes(k)),
    words: keys.some((k) => WORDS.includes(k)),
  };
  const order: CardKey[] = ["directory", "words", "where"];
  const card = order.find((k) => editing[k] && changed[k]) ?? order.find((k) => changed[k]) ?? order.find((k) => editing[k]) ?? null;
  return () => (card ? document.getElementById(editButtonId(card)) : document.querySelector<HTMLElement>('#visibility [role="switch"]'));
}

/** Page-level edit state the editable cards share. `card` is the saved profile with the draft on top. */
export interface ProfileEditor {
  card: Profile;
  set: (patch: ProfilePatch) => void;
  isEditing: (key: CardKey) => boolean;
  toggle: (key: CardKey) => void;
  /** Opens the card and focuses the field. */
  add: (key: CardKey, field: keyof Profile) => void;
}

export type Day = { month: string; day: string; weekday: string };
/** Month, day and weekday of a date-only `YYYY-MM-DD`, read at noon so no time zone moves it a day. */
export function dayParts(iso: string): Day {
  const d = new Date(iso + "T12:00");
  const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleDateString("en-US", o);
  return { month: part({ month: "short" }), day: part({ day: "numeric" }), weekday: part({ weekday: "short" }) };
}

/**
 * Her Looking for line as the canvas's tags when she wrote it as a short list ("Photographers, contractors in Queens"),
 * else null: a sentence stays a sentence. Her words are never changed, only where they are cut.
 */
export function asTags(line: string): string[] | null {
  const parts = line.split(/\s*[,;·]\s*/).map((p) => p.trim().replace(/\.$/, "")).filter(Boolean);
  return parts.length > 0 && parts.every((p) => p.length <= 32 && !/^(and|or|but|who|which|that|to)\b/i.test(p)) ? parts : null;
}
