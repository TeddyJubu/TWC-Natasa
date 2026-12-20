// The figures on /admin, as home.server.ts answers them: the contract between the page's sections and the server. Every
// figure is counted from what the site already holds; one it cannot know is left out, never guessed.
import type { ConId } from "@/features/directory/constellations";

/** How far back "lately" reaches on Home: the last 7 days for the community, the last 30 for members and payments. */
export const WEEK_DAYS = 7, MONTH_DAYS = 30;

/** One month of the club's growth: who joined in it, and how many of today's members had joined by its end. */
export type GrowthMonth = { month: string; joined: number; total: number };

export type HomeMembers = {
  /** Approved members today. */
  approved: number;
  /** Of them, the ones who joined in the last 30 days. */
  joined30: number;
  /** On file from the old site and never signed up. */
  notSignedUp: number;
  /** The last twelve months, oldest first, this month last. Counted from today's members by the date each one joined, so
   *  someone who has left is in none of it; a member with no date on file counts as there before the first month. */
  growth: GrowthMonth[];
  /** Members by constellation, in the site's own order; `elsewhere` is everyone whose neighborhood is on no map. */
  constellations: { id: ConId; members: number }[];
  elsewhere: number;
  tiers: Record<"guest" | "member" | "business" | "nonprofit", number>;
  /** Seats taken in each founding cohort (its size is COHORT_SEATS, billing/plans.ts). */
  founding: { nb50: number; wq12: number };
};

export type HomePayments =
  | { on: false }
  | {
      on: true;
      /** Members with a running subscription. */
      live: number;
      /** What members last paid, for payments made in the last 30 days, in cents. */
      received30Cents: number;
      /** Subscriptions that renew in the next 30 days. */
      renewals30: number;
      /** Subscriptions whose last payment failed and is being tried again. */
      pastDue: number;
    };

/** A Monday's pick for the Monday Highlight; `name` null while nobody is picked. */
export type HomeHighlight = { week: string; name: string | null };

export type HomeCommunity = {
  /** This week's question; null when the club has set none. */
  question: { week: string; question: string; answers: number } | null;
  /** This Monday's pick, then next Monday's. */
  highlights: [HomeHighlight, HomeHighlight];
  /** In the last 7 days. */
  posts: number; replies: number; roomMessages: number; guestbookNotes: number; introductions: number; newsletter: number;
};

export type HomeRunning = {
  /** The site's outgoing mail: what waits to go, what failed for good in the last day, and whether the status check calls it stuck. */
  outbox: { waiting: number; failedDay: number; stuck: boolean };
  automations: { on: number; draft: number; off: number; /** Emails they handed over in the last 7 days. */ emails7: number };
  gmail: "off" | "connected" | "disconnected";
};

/** What each admin page holds, for the directory at the foot of Home; a page with nothing to count has no figure. */
export type HomeCounts = {
  applications: number; withoutPhoto: number; newsletter: number; neighborhoods: number;
  forms: number; spotlights: number;
};

export type AdminHome = { members: HomeMembers; payments: HomePayments; community: HomeCommunity; running: HomeRunning; counts: HomeCounts };
