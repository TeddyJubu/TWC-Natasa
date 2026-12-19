// A member's portfolio (client-safe): what her own page and her Lexicon page read.

/** Two rows of the canvas's gallery of three. */
export const PORTFOLIO_MAX = 6;
/** At most this many characters on what a photo shows (the database checks it too). */
export const PORTFOLIO_ALT_MAX = 160;

export type PortfolioPhoto = { id: number; url: string; alt: string };
/** Her own photos. `open`: her tier has the full profile they show on (Tiers §2 "fullProfile"); ones kept from before stay hers to remove. */
export type OwnPortfolio = { open: boolean; photos: PortfolioPhoto[] };
/** Another member's, as this reader may see it. */
export type MemberPortfolio = { own: boolean; photos: PortfolioPhoto[] };
