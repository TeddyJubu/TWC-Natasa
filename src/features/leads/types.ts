// What the lead form and profile stats send to the browser (SYE-78; the Lexicon spec §8 Extras, Tiers §2 Profile).

/** Plain text, at most this many characters. */
export const LEAD_MAX = 1000;

/** The lead form on a Business member's profile, for a reader who may send one: her first name to address it. */
export type LeadForm = { to: string; from: string };

/** One lead as its owner sees it: the sender's name (and her page while she is listed), never an address. */
export type Lead = { id: number; from: { name: string; slug?: string }; message: string; at: number; read: boolean };

/** Her leads on /account. `open`: her tier has the lead form now; leads already sent stay hers to read and delete. */
export type OwnLeads = { open: boolean; leads: Lead[] };

/** One week (Monday, New York) of her numbers. */
export type StatsWeek = { week: string; views: number; leads: number };

/** Her profile stats, for her eyes only: this calendar month so far (New York) and the last STATS_WEEKS weeks, newest first, or closed on a tier without them. */
export type ProfileStats = { open: false } | { open: true; month: { views: number; leads: number }; weeks: StatsWeek[] };
