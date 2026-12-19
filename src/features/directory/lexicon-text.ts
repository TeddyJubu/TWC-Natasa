// The Lexicon card's and profile's words and small rules, shared by LexiconCard and LexiconProfile.
import type { LexiconCard, PromptId, YouBoth } from "./lexicon-shape";
import type { BadgeId, BadgesByCard } from "@/features/badges/rules";

/** The contact path members have today: a note to the team, who make the introduction (no direct messages yet). */
export const SAY_HI_HREF = "/contact";

/** How a note to the team names her: "Amara Singh, member no. 12". */
export const memberLabel = (card: Pick<LexiconCard, "name" | "catalogueNumber">) => `${card.name}, member no. ${card.catalogueNumber}`;

/** Washi stickers: only badges the data carries, Founding and Ambassador (admin-set; §7's other rules are phase 2). */
export function stickersOf(card: LexiconCard): string[] {
  return [card.founding && "Founding", card.ambassador && "Ambassador"].filter((s): s is string => !!s).slice(0, 3);
}

/** Her badges out of `memberBadgesQuery`'s answer: none listed is none; not read yet is undefined. */
export const badgesOf = (all: BadgesByCard | undefined, key: string): readonly BadgeId[] | undefined => (all ? all[key] ?? [] : undefined);

/** "You both grew up in Serbia, love Pilates and go to Café Grumpy". */
export function youBothLine(items: YouBoth[]): string {
  const parts = items.map((i) => i.text.trim()).filter(Boolean);
  if (parts.length === 0) return "";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `You both ${list}`;
}

const ME_TOO: Partial<Record<PromptId, [string, string]>> = {
  book: ["loves this book", "love this book"],
  screen: ["loves this one", "love this one"],
  podcast: ["listens too", "listen too"],
  song: ["has it on repeat", "have it on repeat"],
  spot: ["loves this spot", "love this spot"],
  dream_trip: ["dreams of it too", "dream of it too"],
  motto: ["lives by it too", "live by it too"],
};
export function meTooLine(prompt: PromptId, count: number): string {
  const [one, many] = ME_TOO[prompt] ?? ["shares it", "share it"];
  return count === 1 ? `1 member ${one}` : `${count} members ${many}`;
}

