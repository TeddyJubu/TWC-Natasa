// The Lexicon's read models as the cards and the profile page get them: T-B's types (src/features/lexicon/prompts.ts),
// plus "This month"'s event, which is this feature's own read (month.server.ts).
export type {
  AnswerValue, AnswerView, ConId, LexiconCard, LexiconProfile, ProfileStar, ProfileTab, PromptId, SeenPart, StarPoint, TabId, Tier, YouBoth,
} from "@/features/lexicon/prompts";

/** One event she said she's going to, as "This month" lists it (from her Cal RSVPs). */
export type MonthEvent = { id: string; slug: string; title: string; starts_at: string; location: string; neighborhood: string };
