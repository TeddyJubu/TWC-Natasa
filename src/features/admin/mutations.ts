// Admin writes. The server functions enforce who may do each of these (requireAdmin); the client only
// validates early and refreshes every cache that shows the changed rows.
import { useMutation, useQueryClient, type QueryClient, type QueryKey } from "@tanstack/react-query";
import type { MembershipStatus } from "@/features/members/members.server";
import { checkLogo, validateNeighborhood } from "./format";
import { emailApproval } from "./approval-email";
import type { Decision } from "./decision";
import { postApi } from "@/app/api";
import { canRetry, Refusal } from "@/app/refusal";
import { LOGO_RESIZE, resizeImage } from "@/app/resize-image";
import {
  addLoggedActionFn, addNoteFn, approveAllPendingFn, adminCsvFn, approveAndWelcomeFn, archiveMessageFn, removeMessageFn, closeAsDuplicateFn, declineAndEmailFn, deleteNoteFn, createNeighborhoodFn,
  editLoggedActionFn, removeApplicationFn, removeLoggedActionFn, refundHeadshotFn, removeMemberFn, restoreLoggedActionFn, reviewApplicationFn, setBookingStatusFn,
  setMemberNeighborhoodFn, setMemberStatusFn, updateNeighborhoodFn, setFoundingCohortFn, setNonprofitVerifiedFn, setTierSourceFn, paymentActionFn,
} from "./fns";
import type { LoggedActionKind } from "./format";
import { removeImportedMemberFn, type PaymentAction } from "./fns";
import { adminCountsQuery, adminHomeQuery } from "./queries";

/**
 * `was` is the status the admin was looking at: the server refuses one that has moved on. `sendDeclineEmail` is her
 * explicit choice in the decline dialog; nothing else sends it.
 */
export type MemberReview = { id: string; status: MembershipStatus; was: MembershipStatus; sendDeclineEmail?: boolean };
export type Review =
  | MemberReview
  /** An application only: "Close as duplicate", or Reopen. Not a decision; nothing is sent. */
  | { id: string; closed: boolean };
/** `was`, `date` and `time`: the request she was looking at, so one changed or answered meanwhile is never decided unseen. */
export type BookingReview = { id: string; status: "confirmed" | "declined"; was: "requested" | "confirmed" | "declined"; date: string; time: string };
/** Refreshes `keys`, the sidebar's counts and Home's figures, which any admin write may move. */
const invalidate = (qc: QueryClient, keys: QueryKey[]) =>
  Promise.all([...keys, adminCountsQuery.queryKey, adminHomeQuery.queryKey].map((queryKey) => qc.invalidateQueries({ queryKey })));

/**
 * One decision, by the command that makes it: approving is "approve and welcome" (one server command, audit A-12);
 * declining sends the email only on the admin's explicit choice; undo-decline (back to pending) sends nothing.
 * Each answers with what it did, for the card's outcome line.
 */
async function decide(kind: "application" | "member", review: Review): Promise<Decision> {
  if ("closed" in review) {
    if (kind !== "application") throw new Error("Only an application can be closed as a duplicate.");
    await closeAsDuplicateFn({ data: review });
    return { did: review.closed ? "closed" : "reopened" };
  }
  const { id, status, was, sendDeclineEmail } = review;
  if (status === "approved") return { did: "approved", ...(await approveAndWelcomeFn({ data: { kind, id, was } })) };
  if (status === "declined" && sendDeclineEmail) {
    const result = await declineAndEmailFn({ data: { kind, id, was } });
    return { did: "declined", email: result.queued ? "queued" : result.reason };
  }
  // The server syncs the linked profile (or her newest application) and records reviewed_at / reviewed_by.
  await (kind === "application" ? reviewApplicationFn : setMemberStatusFn)({ data: { id, status, was } });
  return status === "declined" ? { did: "declined", email: "not-asked" } : { did: "pending" };
}

export const reviewApplication = (review: Review): Promise<Decision> => decide("application", review);
/** Admins set the profile status directly; the server gives her newest application the same decision. */
export const setMemberStatus = (review: MemberReview): Promise<Decision> => decide("member", review);

export const setBookingStatus = ({ id, status, was, date, time }: BookingReview): Promise<void> => setBookingStatusFn({ data: { id, status, was, date, time } });

export type NewNeighborhood = { name: string; slug: string; color: string; sort_order: number; logo?: File };
export type NeighborhoodEdit = {
  slug: string;
  /** Only what she changed: a field left out stays as it is stored, whatever another admin has made of it meanwhile. */
  name?: string; color?: string; active?: boolean; sort_order?: number;
  /** The row's current logo_path, so a logo saved under a new extension can clean up the old object. */
  previousLogoPath: string | null;
  logo?: File;
};
/** A save that went through, with anything the admin should still know about. */
export type SaveOutcome = { warning?: string };

/** Validates every field (and the logo) before any network call; throws a message an admin can act on. */
function assertValid(input: { name?: string; color?: string; slug?: string; logo?: File }) {
  const problem = validateNeighborhood({ name: "unchanged", color: "#000000", ...input });
  if (problem) throw new Error(problem);
  if (input.logo) checkLogo(input.logo);
}

/**
 * Uploads to `neighborhood-logos/<slug>.<ext>` (replacing a same-name logo, removing one under another extension)
 * and points the row at it. Only called once the row itself is saved, so an upload failure never loses it.
 */
async function saveLogo(slug: string, logo: File): Promise<string> {
  checkLogo(logo);
  const form = new FormData();
  form.set("slug", slug);
  form.set("file", logo);
  return postApi<string>("/api/neighborhood-logos", form);
}

/** Thrown when the row was saved but its logo wasn't: the admin retries the logo from Edit. */
export class LogoNotSavedError extends Error {}

async function saveLogoAfter(saved: string, slug: string, logo: File): Promise<string> {
  try {
    return await saveLogo(slug, logo);
  } catch (error) {
    const reason = (error as { message?: string } | null)?.message || "unknown error";
    throw new LogoNotSavedError(`${saved}, but the logo didn't upload: ${reason}`);
  }
}

/** A PNG or WebP logo at most 512px a side (still transparent); any other type is left for checkLogo to refuse. */
export const shrinkLogo = async (logo?: File) =>
  logo && (logo.type === "image/png" || logo.type === "image/webp") ? resizeImage(logo, LOGO_RESIZE) : logo;

/** Inserts the row (no logo), then adds the logo. A duplicate slug or name fails before any upload. */
export async function createNeighborhood({ logo: picked, ...input }: NewNeighborhood): Promise<void> {
  const logo = await shrinkLogo(picked);
  assertValid({ ...input, logo });
  await createNeighborhoodFn({ data: { ...input, name: input.name.trim() } });
  if (logo) await saveLogoAfter("Neighborhood added", input.slug, logo);
}

/**
 * Saves the row fields first (never the slug: it's the key; a rename cascades to profiles and events through
 * the foreign keys), then the logo; the server removes an old logo saved under another extension.
 */
export async function updateNeighborhood({ slug, logo: picked, previousLogoPath: _previous, ...patch }: NeighborhoodEdit): Promise<SaveOutcome> {
  const logo = await shrinkLogo(picked);
  assertValid({ ...patch, logo });
  if (Object.keys(patch).length) await updateNeighborhoodFn({ data: { slug, ...patch, ...(patch.name === undefined ? {} : { name: patch.name.trim() }) } });
  if (logo) await saveLogoAfter("Changes saved", slug, logo);
  return {};
}

// A neighborhood change can rename it on every profile and event, so refresh everything that shows one.
const NEIGHBORHOOD_KEYS: QueryKey[] = [
  ["neighborhoods"], ["admin", "neighborhoods"], ["admin", "members"], ["directory"], ["public-profiles"], ["intros"], ["profile"], ["events"],
];

const DECISION_KEYS: QueryKey[] = [
  ["admin", "applications"], ["admin", "members"], ["admin", "actions"], ["admin", "decision-mails"], ["directory"], ["public-profiles"], ["intros"], ["badges"],
];
/**
 * The page is read again behind a conflict (409: another admin has decided), which was made on an old page, and after
 * no answer or a server's failure, since the decision may have landed all the same. Any other refusal changed nothing.
 */
const decisionSettled = (qc: QueryClient) => ({
  onSuccess: () => invalidate(qc, DECISION_KEYS),
  onError: (error: Error) => { if (canRetry(error) || (error as Refusal).status === 409) void invalidate(qc, DECISION_KEYS); },
});

export const reviewApplicationMutation = (qc: QueryClient) => ({ mutationFn: reviewApplication, ...decisionSettled(qc) });

export const setMemberStatusMutation = (qc: QueryClient) => ({ mutationFn: setMemberStatus, ...decisionSettled(qc) });

// Removing a member takes her from every admin list (her applications, notes, messages and sign-up too), the directory,
// public cards, intros, the newsfeed (her posts, loves and replies) and the events (her RSVPs). onSettled: a refusal
// after Cal answered may still have changed her RSVPs.
export const removeMemberMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => removeMemberFn({ data: { id, confirm: true } }),
  onSettled: () => invalidate(qc, [["admin"], ["directory"], ["public-profiles"], ["intros"], ["badges"], ["feed"], ["events"], ["rsvps"]]),
});

// Her neighborhood shows on the directory, her public page and in intros.
export const setMemberNeighborhoodMutation = (qc: QueryClient) => ({
  mutationFn: (data: { id: string; neighborhood: string | null }) => setMemberNeighborhoodFn({ data }),
  onSuccess: () => invalidate(qc, [["admin", "members"], ["admin", "actions"], ["directory"], ["public-profiles"], ["intros"], ["profile"]]),
});

// Removing an imported record takes it, and the Spotlight answers imported under it, off the admin lists.
export const removeImportedMemberMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => removeImportedMemberFn({ data: { id, confirm: true } }),
  onSuccess: () => invalidate(qc, [["admin", "imported-members"], ["admin", "spotlights"]]),
});

export const setBookingStatusMutation = (qc: QueryClient) => ({
  mutationFn: setBookingStatus,
  onSuccess: () => invalidate(qc, [["admin", "bookings"]]),
  // Answered elsewhere since the list was read: the list is read again, so the next press is about what is there now.
  onError: (error: Error) => { if (error instanceof Refusal && error.status === 409) void invalidate(qc, [["admin", "bookings"]]); },
});

/** Refund session (SYE-86): her headshot payment refunded in full, with the reason her email gives, and her request declined. */
export const refundHeadshotMutation = (qc: QueryClient) => ({
  mutationFn: ({ id, payment, reason }: { id: string; payment: string; reason: string }) => refundHeadshotFn({ data: { id, payment, reason, confirm: true } }),
  onSuccess: () => invalidate(qc, [["admin", "bookings"]]),
});

// onSettled, not onSuccess: a LogoNotSavedError means the row did change.
const refreshAfterLogo = (qc: QueryClient) => (_data: unknown, error: unknown) =>
  !error || error instanceof LogoNotSavedError ? invalidate(qc, NEIGHBORHOOD_KEYS) : undefined;

export const createNeighborhoodMutation = (qc: QueryClient) => ({
  mutationFn: createNeighborhood,
  onSettled: refreshAfterLogo(qc),
});

export const updateNeighborhoodMutation = (qc: QueryClient) => ({
  mutationFn: updateNeighborhood,
  onSettled: refreshAfterLogo(qc),
});

export const archiveMessageMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => archiveMessageFn({ data: { id } }),
  onSuccess: () => invalidate(qc, [["admin", "inbox"]]),
});

export const removeMessageMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => removeMessageFn({ data: { id, confirm: true } }),
  onSuccess: () => invalidate(qc, [["admin", "inbox"]]),
});

export type NoteInput = { applicationId: string; body: string } | { memberId: string; body: string };

export const addNoteMutation = (qc: QueryClient) => ({
  mutationFn: (data: NoteInput) => addNoteFn({ data }),
  onSuccess: () => invalidate(qc, [["admin", "notes"], ["admin", "actions"]]),
});

export const deleteNoteMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => deleteNoteFn({ data: { id } }),
  onSuccess: () => invalidate(qc, [["admin", "notes"], ["admin", "actions"]]),
});

/** Fetches the CSV (requireAdmin on the server) and saves it through a temporary blob link; nothing is cached. */
export async function downloadCsv(kind: "applications" | "members"): Promise<void> {
  const { filename, csv } = await adminCsvFn({ data: { kind } });
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// Removing an application takes its notes, logged actions and decision emails with it (invalidate adds the counts).
export const removeApplicationMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => removeApplicationFn({ data: { id, confirm: true } }),
  onSuccess: () => invalidate(qc, [["admin", "applications"], ["admin", "notes"], ["admin", "logged-actions"], ["admin", "decision-mails"]]),
});

export const useReviewApplication = () => useMutation(reviewApplicationMutation(useQueryClient()));
/** "Approve all waiting": every pending application at once, with no welcome email. */
export const useApproveAllPending = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: () => approveAllPendingFn(), onSettled: () => invalidate(qc, DECISION_KEYS) });
};
export const useRemoveApplication = () => useMutation(removeApplicationMutation(useQueryClient()));
export const useSetMemberStatus = () => useMutation(setMemberStatusMutation(useQueryClient()));
/** "Send it again" for a welcome that did not go: the welcome on its own, to an approved application. */
export const useResendWelcome = () => {
  const qc = useQueryClient();
  return useMutation({ mutationFn: emailApproval, onSuccess: () => invalidate(qc, [["admin", "decision-mails"]]) });
};
export const useRemoveMember = () => useMutation(removeMemberMutation(useQueryClient()));
export const useSetMemberNeighborhood = () => useMutation(setMemberNeighborhoodMutation(useQueryClient()));
export const useSetBookingStatus = () => useMutation(setBookingStatusMutation(useQueryClient()));
export const useRefundHeadshot = () => useMutation(refundHeadshotMutation(useQueryClient()));
export const useRemoveImportedMember = () => useMutation(removeImportedMemberMutation(useQueryClient()));
export const useCreateNeighborhood = () => useMutation(createNeighborhoodMutation(useQueryClient()));
export const useUpdateNeighborhood = () => useMutation(updateNeighborhoodMutation(useQueryClient()));
export const useArchiveMessage = () => useMutation(archiveMessageMutation(useQueryClient()));
export const useRemoveMessage = () => useMutation(removeMessageMutation(useQueryClient()));
export const useAddNote = () => useMutation(addNoteMutation(useQueryClient()));
export const useDeleteNote = () => useMutation(deleteNoteMutation(useQueryClient()));
export const useDownloadCsv = () => useMutation({ mutationFn: downloadCsv });

export type LoggedActionInput = {
  kind: LoggedActionKind;
  actionDate: string;
  note?: string;
} & ({ applicationId: string } | { memberId: string });

export type LoggedActionEdit = { id: string; kind: LoggedActionKind; actionDate: string; note?: string };

const LOGGED_KEYS: QueryKey[] = [["admin", "logged-actions"]];

export const addLoggedActionMutation = (qc: QueryClient) => ({
  mutationFn: (data: LoggedActionInput) => addLoggedActionFn({ data }),
  onSuccess: () => invalidate(qc, LOGGED_KEYS),
});

export const editLoggedActionMutation = (qc: QueryClient) => ({
  mutationFn: (data: LoggedActionEdit) => editLoggedActionFn({ data }),
  onSuccess: () => invalidate(qc, LOGGED_KEYS),
});

export const removeLoggedActionMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => removeLoggedActionFn({ data: { id } }),
  onSuccess: () => invalidate(qc, LOGGED_KEYS),
});

export const restoreLoggedActionMutation = (qc: QueryClient) => ({
  mutationFn: (id: string) => restoreLoggedActionFn({ data: { id } }),
  onSuccess: () => invalidate(qc, LOGGED_KEYS),
});

export const useAddLoggedAction = () => useMutation(addLoggedActionMutation(useQueryClient()));
export const useEditLoggedAction = () => useMutation(editLoggedActionMutation(useQueryClient()));
export const useRemoveLoggedAction = () => useMutation(removeLoggedActionMutation(useQueryClient()));
export const useRestoreLoggedAction = () => useMutation(restoreLoggedActionMutation(useQueryClient()));

/** One change to a member's billing standing (B7, SYE-63); handing the tier back can change her tier, so the members list refreshes too, and Activity shows the change. */
export type StandingChange =
  | { id: string; verified: boolean }
  | { id: string; cohort: string | null; was: string | null }
  | { id: string; source: "admin" | "payment" };
const STANDING_KEYS: QueryKey[] = [["admin", "standings"], ["admin", "registered-2026"], ["admin", "members"], ["admin", "actions"]];
export const standingMutation = (qc: QueryClient) => ({
  mutationFn: (change: StandingChange) =>
    "verified" in change ? setNonprofitVerifiedFn({ data: change })
    : "cohort" in change ? setFoundingCohortFn({ data: change })
    : setTierSourceFn({ data: change }),
  onSuccess: () => invalidate(qc, STANDING_KEYS),
  // Changed by another admin since the page was read: it is read again, so the next press is about what is there now.
  onError: (error: Error) => { if (error instanceof Refusal && error.status === 409) void invalidate(qc, STANDING_KEYS); },
});
export const useSetStanding = () => useMutation(standingMutation(useQueryClient()));

/** A payment action on her Details (B7b, SYE-75): the same lists as a standing change refresh after it. */
export const paymentActionMutation = (qc: QueryClient) => ({
  mutationFn: (action: PaymentAction) => paymentActionFn({ data: action }),
  // Refused too: another admin's refund or cancel may be why, and then her panel shows what stands now.
  onSettled: () => invalidate(qc, [["admin", "standings"], ["admin", "members"], ["admin", "actions"]]),
});
export const usePaymentAction = () => useMutation(paymentActionMutation(useQueryClient()));
