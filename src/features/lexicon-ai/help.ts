// The Lexicon's AI parts as the browser knows them (SYE-94): which fields "Help me write it" serves and how long her notes
// may be. Client-safe; the server checks both again (lexicon-ai.server.ts).
import type { PromptId } from "@/features/lexicon/prompts";

/** Nataša's spec §10.4: "her business description and story". */
export const HELP_PROMPTS = ["what_i_do", "business_story"] as const satisfies readonly PromptId[];
export type HelpPrompt = (typeof HELP_PROMPTS)[number];
export const isHelpPrompt = (v: unknown): v is HelpPrompt => typeof v === "string" && (HELP_PROMPTS as readonly string[]).includes(v);

/** Her rough notes, at most. */
export const NOTES_MAX = 500;

/** Her drafts left today, while the helper is on for her; null when it isn't, so the button doesn't render. */
export type HelperState = { left: number | null } | null;

export type Draft = { draft: string; left: number | null };
