// Who reads a tab of her Lexicon, in the words /account uses.
import { VISIBILITIES, VISIBILITY_LABELS, type Visibility } from "@/features/lexicon/prompts";

/** "Everyone" reads as members while the server's switch is off. */
export const seenBy = (v: Visibility) => (v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]);
/**
 * What "Who sees" offers (ACC-15, owner's decision, 2026-12-16: "hide Everyone"): while public profiles are off,
 * "Everyone" reaches the same people as "All members", so it is offered only to a tab that already holds it (saved, or
 * picked since), still under its own name. A stored "everyone" is never shown as something else or rewritten: once the
 * public switch exists it means more than members, and she should see that her tab says so.
 */
export const offered = (saved: Visibility, draft: Visibility) =>
  VISIBILITIES.filter((v) => v !== "everyone" || saved === "everyone" || draft === "everyone");
