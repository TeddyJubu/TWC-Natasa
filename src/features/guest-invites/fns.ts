// Bring a guest server functions (SYE-70); each handler lazy-imports the server code and runs it through serve().
// The member's start with requireFeature/requireMember (bringGuestView answers `off` to anyone it says nothing to),
// the admin's with requireAdmin; openGuestInviteFn and acceptGuestInviteFn need no session: the link is the credential.
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;
const load = () => Promise.all([import("@/server/context.server"), import("./guest-invites.server")]);
const client = async () => (await import("@/features/cal/cal.server")).requestClient();

/** The event page's Bring a guest for whoever is reading. */
export const bringGuestFn = createServerFn()
  .validator(pass<{ eventUid: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.bringGuestView(c, data));
  });

/** Invites one guest by name and email: members whose tier has Bring a guest, and admins. */
export const inviteGuestFn = createServerFn({ method: "POST" })
  .validator(pass<{ eventUid: string; name: string; email: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.inviteGuest(c, data));
  });

/** Withdraws her waiting invitation to an event. */
export const withdrawGuestFn = createServerFn({ method: "POST" })
  .validator(pass<{ eventUid: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.withdrawGuest(c, data));
  });

/** What a guest's link opens (null when it opens nothing). */
export const openGuestInviteFn = createServerFn({ method: "POST" })
  .validator(pass<{ token: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    const from = await client();
    return serve((c) => m.openGuestInvite(c, data, from));
  });

/** The guest accepts the waiver she was shown, and is RSVP'd Going. */
export const acceptGuestInviteFn = createServerFn({ method: "POST" })
  .validator(pass<{ token: string; waiver: string; attempt?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    const from = await client();
    return serve((c) => m.acceptGuestInvite(c, data, from));
  });

/** /admin/guests: the waiver and the invitation counts. */
export const adminGuestWaiverFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await load();
  return serve(m.adminGuestWaiver);
});

/** Saves the waiver; an empty one turns Bring a guest off. */
export const setGuestWaiverFn = createServerFn({ method: "POST" })
  .validator(pass<{ body: string; was?: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.setGuestWaiver(c, data));
  });
