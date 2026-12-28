// My market (Nataša's Lexicon spec §3, §8; task SYE-65): the shapes and limits the browser and the server share.
import type { Visibility } from "@/features/lexicon/prompts";

export type MarketKind = "sell" | "swap" | "give" | "offer";
export const MARKET_KINDS: readonly MarketKind[] = ["sell", "swap", "give", "offer"];
export const KIND_LABELS: Record<MarketKind, string> = { sell: "For sale", swap: "To swap", give: "To give away", offer: "Member offer" };
export const MARKET_LIMITS = { title: 80, details: 500, price: 40 } as const;

/** One listing as a reader gets it. `expired` is only ever on her own offers: nobody else sees an offer past its end. */
export type MarketItemView = {
  id: number; kind: MarketKind; title: string; details?: string; price?: string; endsOn?: string; expired?: true;
};

/** A profile's My market tab: null whenever the reader may not see it. */
export type MarketTab = { name: string; own: boolean; admin: boolean; items: MarketItemView[] };

/** Her own market on /account. `limit` is her tier's (0: her tier has no market); `offers`: her tier may post offers (Business). */
export type OwnMarket = { items: MarketItemView[]; visibility: Visibility; limit: number; offers: boolean };

/** `attempt`: a new listing's own mark, one for as long as its form is open, so one sent again after a lost answer is one. */
export type MarketItemInput = { id?: number; attempt?: string; kind: MarketKind; title: string; details?: string; price?: string; endsOn?: string | null };
