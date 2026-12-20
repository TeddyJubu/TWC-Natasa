// Admin reads (§2.7): server functions that start with requireAdmin.
import { keepPreviousData, queryOptions } from "@tanstack/react-query";
import {
  adminActivityFn, adminApplicationsFn, adminBookingsFn, adminCountsFn, adminHomeFn, adminImportedMembersFn, adminInboxFn, adminLoggedActionsFn,
  adminMembersFn, adminNeighborhoodsFn, adminNewsletterSubscribersFn, adminNotesFn, adminRegistered2026Fn, adminStandingsFn, decisionMailsFn,
} from "./fns";
export type { BillingStanding, Registered2026 } from "./standing.server";

export type {
  AdminAction, AdminApplication, AdminBooking, AdminCounts, AdminMember, AdminNeighborhood, AdminNote,
  ImportedMember, InboxMessage, LoggedAction, MailState, NewsletterSubscriber,
} from "./admin.server";

/** What waits on an admin, one count per section (the sidebar's badges); every admin write refreshes it (mutations.ts). */
export const adminCountsQuery = queryOptions({
  queryKey: ["admin", "counts"],
  queryFn: () => adminCountsFn(),
});

/** Home's figures: the club, the community and what runs on its own (home/home.ts). Every admin write refreshes it, as the counts. */
export const adminHomeQuery = queryOptions({
  queryKey: ["admin", "home"],
  queryFn: () => adminHomeFn(),
});

/** Pending first, then newest. */
export const adminApplicationsQuery = queryOptions({
  queryKey: ["admin", "applications"],
  queryFn: () => adminApplicationsFn(),
});

/** Every profile, with the email from her linked application when there is one. Sorted by name. */
export const adminMembersQuery = queryOptions({
  queryKey: ["admin", "members"],
  queryFn: () => adminMembersFn(),
});

/** Old-site members who haven't signed up yet; shown in All members, read-only. */
export const adminImportedMembersQuery = queryOptions({
  queryKey: ["admin", "imported-members"],
  queryFn: () => adminImportedMembersFn(),
});

/** All neighborhoods, inactive ones included, in display order (logo URLs carry a per-fetch ?v=). */
export const adminNeighborhoodsQuery = queryOptions({
  queryKey: ["admin", "neighborhoods"],
  queryFn: () => adminNeighborhoodsFn(),
});

/** Every headshot booking, soonest preferred date first. */
export const adminBookingsQuery = queryOptions({
  queryKey: ["admin", "bookings"],
  queryFn: () => adminBookingsFn(),
});

/** Every inbox message (new and archived), newest first; the card filters by status. */
export const adminInboxQuery = queryOptions({
  queryKey: ["admin", "inbox"],
  queryFn: () => adminInboxFn(),
});

/** Every admin note (0006), oldest first; rows pick their own by application_id / member_id. */
export const adminNotesQuery = queryOptions({
  queryKey: ["admin", "notes"],
  queryFn: () => adminNotesFn(),
});

/** Each welcome and decline email's delivery state, by outbox topic (task M-7b); refreshed every 30 seconds while open. */
export const decisionMailsQuery = queryOptions({
  queryKey: ["admin", "decision-mails"],
  queryFn: () => decisionMailsFn(),
  refetchInterval: 30_000,
});

/**
 * Activity (SYE-68): every admin_actions and audit_log row, newest first, the first `pages` pages of those matching
 * `query`. Under ["admin", "actions"], so every write that records an action refreshes it.
 */
export const adminActivityQuery = (query: string, pages: number) => queryOptions({
  queryKey: ["admin", "actions", "activity", { query, pages }],
  queryFn: () => adminActivityFn({ data: { query, pages } }),
  placeholderData: keepPreviousData,
});

/** Logged actions done outside the app (0009 / CRM-057): every subject, including soft-removed. */
export const adminLoggedActionsQuery = queryOptions({
  queryKey: ["admin", "logged-actions"],
  queryFn: () => adminLoggedActionsFn(),
});

/** Newsletter sign-ups (CRM-093): newest first; page search filters client-side. */
export const adminNewsletterQuery = queryOptions({
  queryKey: ["admin", "newsletter"],
  queryFn: () => adminNewsletterSubscribersFn(),
});

/** Every member's billing standing by id (B7, SYE-63): stored facts only. */
export const adminStandingsQuery = queryOptions({
  queryKey: ["admin", "standings"],
  queryFn: () => adminStandingsFn(),
});

/** Approved members who registered before 1 January 2027 (the registered_2026 cohort's list). */
export const adminRegistered2026Query = queryOptions({
  queryKey: ["admin", "registered-2026"],
  queryFn: () => adminRegistered2026Fn(),
});
