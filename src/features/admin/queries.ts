// Admin reads (§2.7): server functions that start with requireAdmin.
import { queryOptions } from "@tanstack/react-query";
import {
  adminActionsFn, adminApplicationsFn, adminBookingsFn, adminCountsFn, adminImportedMembersFn, adminInboxFn, adminLoggedActionsFn,
  adminMembersFn, adminNeighborhoodsFn, adminNewsletterSubscribersFn, adminNotesFn, decisionMailsFn,
} from "./fns";

export type {
  AdminAction, AdminApplication, AdminBooking, AdminCounts, AdminMember, AdminNeighborhood, AdminNote,
  ImportedMember, InboxMessage, LoggedAction, MailState, NewsletterSubscriber,
} from "./admin.server";

/** What waits on an admin, one count per section (the sidebar's badges); every admin write refreshes it (mutations.ts). */
export const adminCountsQuery = queryOptions({
  queryKey: ["admin", "counts"],
  queryFn: () => adminCountsFn(),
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

/** Contact messages and partnership inquiries (new and archived), newest first; the card filters by status. */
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

/** The newest 100 admin actions (0007): approvals, declines, notes and neighborhood changes, newest first. */
export const adminActionsQuery = queryOptions({
  queryKey: ["admin", "actions"],
  queryFn: () => adminActionsFn(),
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
