// The Lexicon's AI parts as the browser knows them (SYE-94): which fields "Help me write it" serves and how long her notes
// may be. Client-safe; the server checks both again (lexicon-ai.server.ts).
import { LIMITS, PROMPTS } from "@/features/lexicon/prompts";

/**
 * Nataša's spec §10.4, "her business description and story": the Lexicon's one-line "what I do" and "how it started",
 * and the profile's bio (the Captain's ruling, 2026-12-07). Nothing else gets the helper.
 */
export const HELP_PROMPTS = ["what_i_do", "business_story", "bio"] as const;
export type HelpPrompt = (typeof HELP_PROMPTS)[number];
export const isHelpPrompt = (v: unknown): v is HelpPrompt => typeof v === "string" && (HELP_PROMPTS as readonly string[]).includes(v);

/** The profile's bio, as /account's Profile card and the server's profile check hold it. */
export const BIO_MAX = 400;

/** Each field's question and length, as she sees them. */
export const HELP_FIELDS: Record<HelpPrompt, { label: string; max: number; oneLine: boolean }> = {
  what_i_do: { label: PROMPTS.what_i_do.label, max: LIMITS.line, oneLine: true },
  business_story: { label: PROMPTS.business_story.label, max: LIMITS.story, oneLine: false },
  bio: { label: "Your bio: what you make, who you make it for, and what brought you to the collective", max: BIO_MAX, oneLine: false },
};

/** A field's question as the first sentence of the helper's dialog: a full stop added when it ends without one. */
export const asSentence = (label: string) => {
  const t = label.trim();
  return /[.?!…]$/.test(t) ? t : `${t}.`;
};

/** Her rough notes, at most. */
export const NOTES_MAX = 500;

/** Her drafts left today, while the helper is on for her; null when it isn't, so the button doesn't render. */
export type HelperState = { left: number | null } | null;

export type Draft = { draft: string; left: number | null };
