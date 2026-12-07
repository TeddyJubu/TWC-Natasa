// The Lexicon's read models as the cards and the profile page get them (T-B's contract, handoffs lexicon-contract.md v1).
// Until T-B's `src/features/lexicon/prompts.ts` lands these mirror it field for field; then this file re-exports it.
import type { ConId } from "./constellations";

export type { ConId };
export type Tier = "guest" | "member" | "business" | "nonprofit";
export type TabId = "story" | "business" | "looking" | "favorites" | "fun" | "month";
export type PromptId =
  | "live_now" | "grew_up" | "lived_elsewhere" | "school" | "first_job" | "business_story" | "friends_word"
  | "what_i_do" | "services" | "promotion" | "project" | "can_help"
  | "looking_for" | "community_question"
  | "spot" | "book" | "screen" | "podcast" | "song" | "dream_trip" | "motto"
  | "coffee_or_tea" | "best_advice" | "want_to_learn" | "hidden_talent" | "recharge";

export type AnswerValue =
  | { kind: "place"; place: string; country?: string }
  | { kind: "places"; places: { place: string; country?: string }[] }
  | { kind: "name"; name: string }
  | { kind: "title"; title: string; by?: string }
  | { kind: "line"; text: string }
  | { kind: "story"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "promotion"; text: string; ends?: string }
  | { kind: "choice"; choice: "coffee" | "tea" | "both" | "neither" };

export type AnswerView = {
  prompt: PromptId; tab: TabId; label: string;
  text: string; value: AnswerValue;
  meToo?: { count: number; you: boolean };
};

export type StarPoint = "cover" | "story" | "business" | "favorites" | "looking";
export type ProfileStar = { points: Record<StarPoint, boolean>; lit: number; full: boolean };

export type LexiconCard = {
  key: string;
  catalogueNumber: number;
  slug: string;
  name: string; role: string; business: string;
  neighborhood: string;
  constellation?: ConId;
  image?: string; imageAlt?: string; logo?: string;
  currently?: string;
  tier: Tier; founding: boolean; ambassador: boolean;
  starFull: boolean;
  back: { answers: AnswerView[]; lookingFor?: string; promotion?: string };
};

export type ProfileTab = { id: TabId; label: string; answers: AnswerView[] };
export type YouBoth = { prompt: PromptId; text: string };

export type LexiconProfile = {
  card: LexiconCard;
  own: boolean;
  memberSince?: string;
  bio?: string; website?: string;
  star: ProfileStar;
  tabs: ProfileTab[];
  youBoth: YouBoth[] | null;
  neighbors: LexiconCard[];
};

/** One event she said she's going to, as "This month" lists it (T-C's read, from her Cal RSVPs). */
export type MonthEvent = { id: string; slug: string; title: string; starts_at: string; location: string; neighborhood: string };
