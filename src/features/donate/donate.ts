// Donations, the parts the page and the server share (client-safe; docs/agents/payments.md): the amounts come from
// `DONATION` and the day from `DONATIONS_FROM` (src/features/billing/plans.ts), the one place each is edited.
import { DONATION, DONATIONS_FROM } from "@/features/billing/plans";

/** Whether a member may give now: `open`; `soon` before the first charge; `closed` when that day has come and payments are still off. */
export type DonationState = "open" | "soon" | "closed";

/** "$1,000". */
export const dollars = (n: number) => `$${n.toLocaleString("en-US")}`;

/** The day donations open, as the site writes dates ("1 January 2027"), in New York where the first charge is midnight. */
export const DONATIONS_OPEN_ON = new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", day: "numeric", month: "long", year: "numeric" }).format(DONATIONS_FROM);

/** What she is told when an amount can't be given. */
export const AMOUNT_RULE = `Please give a whole number of dollars, from ${dollars(DONATION.minDollars)} to ${dollars(DONATION.maxDollars)}.`;

/** Whole dollars from what she typed ("$25", "1,000", "25.00"), or null when it isn't an amount a donation can be. */
export function parseDollars(text: string): number | null {
  const t = text.trim().replace(/^\$\s*/, "").replace(/,/g, "").replace(/\.00?$/, "");
  if (!/^\d{1,5}$/.test(t)) return null;
  const n = Number(t);
  return n >= DONATION.minDollars && n <= DONATION.maxDollars ? n : null;
}
