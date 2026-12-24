// The weekly Lexicon question (Nataša's spec §5.3 and §11, task SYE-55; migration 0044): its shapes, limits and
// week arithmetic, shared by the server (weekly.server.ts, which checks them) and the pages. Client-safe.
import type { TabId } from "@/features/lexicon/prompts";

/** The tabs a question can belong to: her answer follows that tab's visibility. "This month" holds RSVPs, never answers. */
export const WEEKLY_TABS = ["story", "business", "looking", "favorites", "fun"] as const satisfies readonly TabId[];
export type WeeklyTab = (typeof WEEKLY_TABS)[number];
export const WEEKLY_LIMITS = { question: 160, answer: 160, choices: 4, choice: 40 } as const;
/** How many other members' answers the feed shows, newest first; how many past answers her profile shows. */
export const FEED_ANSWERS = 60;
export const PROFILE_ANSWERS = 12;

/** One member's answer as a reader may see it. `slug` opens her page; `removable` only for an admin. */
export type WeeklyAnswerView = { slug: string; name: string; /** Her constellation's name, "" without one. */ area: string; image?: string; answer: string; answeredAt: string; removable: boolean };

/** This week's question as she sees it: her own answer (`mine`) and the answers of listed members she may see. */
export type WeeklyQuestion = {
  week: string; question: string; tab: WeeklyTab; choices: string[]; mine: string | null; answers: WeeklyAnswerView[];
  /** The wording's revision: an answer carries it back, so one sent against reworded text is refused. */
  revision: string;
  /** Whether others can see her answer at all: only a listed member's is shown (her directory card on). */
  listed: boolean;
  /** Her tier has answering (src/server/entitlements.ts); false on the guest tier, which may still take one back. */
  canAnswer: boolean;
};

/** A week on the admin's list. `answers`: how many members answered; `editable`: no answer yet and not past. */
export type AdminWeek = { week: string; question: string; tab: WeeklyTab; choices: string[]; answers: number; current: boolean; editable: boolean;
  /** When it was last saved: sent back as `was`, so another admin's wording is never saved over unseen. */
  saved: string };
export type AdminWeeks = { current: string; weeks: AdminWeek[] };

/** One past or present answer on her profile (newest first), only those whose tab the reader may see. */
export type ProfileWeeklyAnswer = { week: string; question: string; answer: string; tab: WeeklyTab };

/** Her Monday email: `offered` only while the server sends it and she is an approved member; `on` unless she switched it off. */
export type WeeklyEmailSetting = { offered: boolean; on: boolean };

export type SetWeeklyInput = { week: string; question: string; tab: WeeklyTab; choices: string[];
  /** The week's question as the form last read it (its `saved`), or null for none. */
  was?: string | null };

const DAY = 24 * 60 * 60 * 1000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const utcOf = (day: string) => Date.parse(`${day}T00:00:00Z`);

/** Is this a real calendar date, YYYY-MM-DD, falling on a Monday? */
export function isMonday(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const ms = utcOf(day);
  return !Number.isNaN(ms) && iso(ms) === day && new Date(ms).getUTCDay() === 1;
}

/** The Monday (YYYY-MM-DD) of the week `now` falls in, in New York: a week starts Monday at midnight there. */
export function mondayOf(now = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
  const ms = utcOf(day);
  return iso(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY);
}

/** The Monday `weeks` weeks after (or before, when negative) this one. */
export const addWeeks = (monday: string, weeks: number) => iso(utcOf(monday) + weeks * 7 * DAY);

/** "Week of December 7": how a week is named on the page. */
export const weekLabel = (monday: string) =>
  `Week of ${new Date(utcOf(monday)).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}`;
