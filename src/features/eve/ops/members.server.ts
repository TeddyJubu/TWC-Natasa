// Eve's operations on members' pages and the Lexicon (TWCN-20): badges, Stars of the Month, the Monday highlight,
// articles, Guestbook notes, market listings and the weekly question. Each calls the admin page's own domain function.
import { adminHighlights } from "@/features/highlights/highlights.server";
import { read, type EveOperation } from "../define.server";

export const MEMBER_OPS: Record<string, EveOperation> = {
  list_monday_highlights: read("members", "List the Monday highlights picked for this week and the weeks around it", "{}", (c) => adminHighlights(c)),
};

/** Admin actions this area has no operation for yet, by `<file>#<function>` (the coverage test reads it). */
export const MEMBERS_PENDING: Record<string, string> = {
  "features/badges/badges.server.ts#setAwardedBadge": "TWCN-20 Members PR",
  "features/badges/badges.server.ts#setStarOfTheMonth": "TWCN-20 Members PR",
  "features/highlights/highlights.server.ts#pickHighlight": "TWCN-20 Members PR",
  "features/highlights/highlights.server.ts#clearHighlight": "TWCN-20 Members PR",
  "features/articles/articles.server.ts#liftArticleLimit": "TWCN-20 Members PR",
  "features/articles/articles.server.ts#removeArticle": "TWCN-20 Members PR",
  "features/guestbook/guestbook.server.ts#adminRemoveGuestbookNote": "TWCN-20 Members PR",
  "features/market/market.server.ts#removeMarketItem": "TWCN-20 Members PR",
  "features/weekly/weekly.server.ts#setWeeklyQuestion": "TWCN-20 Members PR",
  "features/weekly/weekly.server.ts#removeWeeklyQuestion": "TWCN-20 Members PR",
  "features/weekly/weekly.server.ts#removeWeeklyAnswer": "TWCN-20 Members PR",
};
