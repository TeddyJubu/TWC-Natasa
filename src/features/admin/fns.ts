// Admin server functions (see src/features/members/fns.ts for the pattern); each one's domain code starts with requireAdmin.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
type Status = "pending" | "approved" | "declined";

export const adminApplicationsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminApplications);
});

export const adminMembersFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminMembers);
});

export const adminImportedMembersFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminImportedMembers);
});

/** Remove an imported record nobody has claimed (audit A-28, task M-9b); the page confirms and sends `confirm: true`. */
export const removeImportedMemberFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./remove-import.server")]);
    return serve((c) => m.removeImportedMember(c, data));
  });

/** Take a member's portrait away (/admin/photos); adding one is a file, so it goes to /api/images. The page confirms first. */
export const removeMemberPhotoFn = createServerFn({ method: "POST" })
  .validator(pass<({ member: string } | { imported: string } | { application: string }) & { confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./member-photo.server")]);
    return serve((c) => m.removeMemberPhoto(c, data));
  });

export const adminNeighborhoodsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminNeighborhoods);
});

export const adminBookingsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminBookings);
});

// `was`, in this and every decision below: the status her page showed when she pressed, so a decision made meanwhile by
// another admin is never undone unseen (`refuseIfDecided`).
export const reviewApplicationFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; status: Status; was: Status }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.reviewApplication(c, data));
  });

export const setMemberStatusFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; status: Status; was: Status }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.setMemberStatus(c, data));
  });

/** Remove an application for good (audit A-28, task M-9c); the page confirms and sends `confirm: true`. */
export const removeApplicationFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./remove-application.server")]);
    return serve((c) => m.removeApplication(c, data));
  });

/** Remove a member for good (audit A-28, task M-9a); the page confirms and sends `confirm: true`. */
export const removeMemberFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./remove.server")]);
    return serve((c) => m.removeMember(c, data));
  });

/** "Close as duplicate" on a pending application, and Reopen (`closed: false`). */
export const closeAsDuplicateFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; closed: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.closeAsDuplicate(c, data));
  });

/** Approve and send the welcome, as one command (audit A-12). */
export const approveAndWelcomeFn = createServerFn({ method: "POST" })
  .validator(pass<{ kind: "application" | "member"; id: string; was: Status }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./approve-welcome.server")]);
    return serve((c) => m.approveAndWelcome(c, data));
  });

/** Approves every waiting application with no welcome email (the owner's one-off catch-up). */
export const approveAllPendingFn = createServerFn({ method: "POST" })
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./approve-welcome.server")]);
    return serve((c) => m.approveAllPending(c));
  });

/** Declines and sends the kind email, only when the admin chose to send it. */
export const declineAndEmailFn = createServerFn({ method: "POST" })
  .validator(pass<{ kind: "application" | "member"; id: string; was: Status }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./decline-email.server")]);
    return serve((c) => m.declineAndEmail(c, data));
  });

export const setMemberNeighborhoodFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; neighborhood: string | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.setMemberNeighborhood(c, data));
  });

export const setBookingStatusFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; status: "confirmed" | "declined"; was?: "requested" | "confirmed" | "declined"; date?: string; time?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.setBookingStatus(c, data));
  });

export const refundHeadshotFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; payment: string; reason: string; confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/headshot/headshot.server")]);
    return serve((c) => m.refundHeadshot(c, data));
  });

export const createNeighborhoodFn = createServerFn({ method: "POST" })
  .validator(pass<{ slug: string; name: string; color: string; sort_order: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.createNeighborhood(c, data));
  });

export const updateNeighborhoodFn = createServerFn({ method: "POST" })
  .validator(pass<{ slug: string; name: string; color: string; sort_order: number; active: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.updateNeighborhood(c, data));
  });

export const adminHomeFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./home/home.server")]);
  return serve((c) => m.adminHome(c));
});

export const adminCountsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminCounts);
});

export const adminInboxFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminInbox);
});

/** Delete an inbox message for good (audit A-28, task M-9d); the page confirms and sends `confirm: true`. */
export const removeMessageFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; confirm: true }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./remove-message.server")]);
    return serve((c) => m.removeMessage(c, data));
  });

export const archiveMessageFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.archiveMessage(c, data));
  });

export const adminNotesFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminNotes);
});

export const addNoteFn = createServerFn({ method: "POST" })
  .validator(pass<{ applicationId: string; body: string } | { memberId: string; body: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.addNote(c, data));
  });

export const deleteNoteFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.deleteNote(c, data));
  });

/** Each welcome and decline email's delivery state, by its outbox topic (task M-7b). */
export const decisionMailsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.decisionMails);
});

/** /admin's Activity (SYE-68): admin_actions and audit_log in one list, newest first, searched and paged on the server. */
export const adminActivityFn = createServerFn()
  .validator(pass<{ query: string; pages: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./activity.server")]);
    return serve((c) => m.adminActivity(c, data));
  });

/** A POST so the export never sits in a GET cache or history; the browser saves the returned text as a file. */
export const adminCsvFn = createServerFn({ method: "POST" })
  .validator(pass<{ kind: "applications" | "members" }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.adminCsv(c, data));
  });

type LoggedActionBody = {
  kind: "headshot_invite" | "headshot_booked" | "headshot_done" | "email_sent" | "call" | "meeting" | "other";
  actionDate: string;
  note?: string;
};

export const adminLoggedActionsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminLoggedActions);
});

export const addLoggedActionFn = createServerFn({ method: "POST" })
  .validator(pass<({ applicationId: string } | { memberId: string }) & LoggedActionBody>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.addLoggedAction(c, data));
  });

export const editLoggedActionFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string } & LoggedActionBody>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.editLoggedAction(c, data));
  });

export const removeLoggedActionFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.removeLoggedAction(c, data));
  });

export const restoreLoggedActionFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
    return serve((c) => m.restoreLoggedAction(c, data));
  });

export const adminNewsletterSubscribersFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./admin.server")]);
  return serve(m.adminNewsletterSubscribers);
});

/** Every member's billing standing (B7, SYE-63): who sets her tier, her cohort, her nonprofit verification. */
export const adminStandingsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./standing.server")]);
  return serve(m.adminStandings);
});

/** Approved members who registered before 1 January 2027: the list the registered_2026 cohort is chosen from. */
export const adminRegistered2026Fn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./standing.server")]);
  return serve(m.adminRegistered2026);
});

export const setNonprofitVerifiedFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; verified: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./standing.server")]);
    return serve((c) => m.setNonprofitVerified(c, data));
  });

export const setFoundingCohortFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; cohort: string | null; was?: string | null }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./standing.server")]);
    return serve((c) => m.setFoundingCohort(c, data));
  });

/** The admin's payment actions on her Details (B7b, SYE-75): refund, cancel now (Code of Conduct), the Business trial month. */
export type PaymentAction =
  | { action: "refund"; id: string; confirm: true; attended: boolean }
  | { action: "cancel-now" | "trial"; id: string; confirm: true }
  | { action: "end-trial"; id: string };
export const paymentActionFn = createServerFn({ method: "POST" })
  .validator(pass<PaymentAction>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./billing-actions.server")]);
    return serve((c) => m.paymentAction(c, data));
  });

export const setTierSourceFn = createServerFn({ method: "POST" })
  .validator(pass<{ id: string; source: "admin" | "payment" }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./standing.server")]);
    return serve((c) => m.setTierSource(c, data));
  });
