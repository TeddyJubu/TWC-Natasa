// The feed's fixed vocabulary and limits, shared by the server (feed.server.ts, which checks them) and the page.
import type { IconName } from "@/app/layout/icons";

export const FEED_KINDS = ["update", "ask", "offer", "gathering"] as const;
export type FeedKind = (typeof FEED_KINDS)[number];
/** How each kind reads on a post's chip and in the composer. */
export const KINDS: Record<FeedKind, { label: string; icon: IconName }> = {
  update: { label: "Update", icon: "megaphone" },
  ask: { label: "Ask", icon: "circle-help" },
  offer: { label: "Offer", icon: "tag" },
  gathering: { label: "Event", icon: "calendar" },
};
/** "hood" is her own neighborhood, which the server reads from her profile (never passed in); "reported" is an admin's. */
export const FEED_FILTERS = ["all", "hood", "asks", "gatherings", "reported"] as const;
export type FeedFilter = (typeof FEED_FILTERS)[number];
/** Whose posts: her whole constellation's ("all"), only those of the members she follows within it (owner's decision,
 *  2026-12-21), or the ones she saved. */
export const FEED_SCOPES = ["all", "following", "saved"] as const;
export type FeedScope = (typeof FEED_SCOPES)[number];
export const MAX_PHOTOS = 4;
export const MAX_POST = 5000;
export const MAX_REPLY = 2000;
export const MAX_ALT = 300;
/** Members one post or reply may name with @: enough to thank a committee, too few to ring everyone. */
export const MAX_MENTIONS = 10;
/** A search of the feed: words, a member's name, or one #tag. */
export const MAX_QUERY = 120;
/** How long after posting she may still change its words. */
export const EDIT_MINUTES = 60;

export const MIN_CHOICES = 2;
export const MAX_CHOICES = 4;
export const MAX_CHOICE = 40;
export const POLL_DAYS = [1, 3, 7] as const;
export type PollDays = (typeof POLL_DAYS)[number];
/** A poll as the composer sends it. */
export type NewPoll = { choices: string[]; days: PollDays };

export const REPORT_REASONS = ["selling", "unkind", "private", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];
export const REASONS: Record<ReportReason, string> = {
  selling: "A cold sales pitch or spam",
  unkind: "Unkind, or aimed at someone",
  private: "Shares someone’s private details",
  other: "Something else",
};
