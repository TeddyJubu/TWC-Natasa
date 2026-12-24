// Cal server functions (see src/features/members/fns.ts for the pattern). Reads for visitors return only public fields;
// everything named admin* starts with requireAdmin in cal.server.ts. Writes with a body from visitors are server routes.
import { createServerFn } from "@tanstack/react-start";
import type { ListInput, SlotsInput } from "./cal.server";

const pass = <T,>(input: unknown) => input as T;
const load = () => Promise.all([import("@/server/context.server"), import("./cal.server")]);
type Business = { business?: string };

export const calEventsFn = createServerFn()
  .validator(pass<ListInput>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    const { tab, category, month, after, q, skip, take, business } = data ?? {};
    return serve((c) => m.listPublicEvents(c.db, { tab, category, month, after, q: typeof q === "string" ? q.slice(0, 100) : undefined, skip, take, business }));
  });

/** /calendar for members: public and members-only events (requireMember in cal.server.ts). */
export const memberCalEventsFn = createServerFn()
  .validator(pass<ListInput>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    const { tab, category, month, after, q, skip, take } = data ?? {};
    return serve((c) => m.listMemberEvents(c, { tab, category, month, after, q: typeof q === "string" ? q.slice(0, 100) : undefined, skip, take }));
  });

/** Cal makes a slug of the whole title: longer than any it gives, short enough to look up. */
const SLUG_MAX = 300;

export const calEventFn = createServerFn()
  .validator(pass<{ slug: string } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.getPublicEvent(c, String(data.slug).slice(0, SLUG_MAX), data.business));
  });

export const calEventTypesFn = createServerFn()
  .validator(pass<Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve(() => m.listEventTypes(data?.business));
  });

export const calEventTypeFn = createServerFn()
  .validator(pass<{ slug: string } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve(() => m.getEventType(String(data.slug).slice(0, SLUG_MAX), data.business));
  });

export const calSlotsFn = createServerFn()
  .validator(pass<SlotsInput>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve(() => m.getSlots(data, m.requestClient()));
  });

export const calBookingFn = createServerFn()
  .validator(pass<{ uid: string; seat?: string | null } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve(() => m.getPublicBooking(data.uid, data.seat, data.business, m.requestClient()));
  });

export const adminBusinessesFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await load();
  return serve(m.adminBusinesses);
});

export const adminCalEventsFn = createServerFn()
  .validator(pass<{ tab?: "upcoming" | "past"; skip?: number; take?: number } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminEvents(c, data));
  });

export const adminCalEventFn = createServerFn()
  .validator(pass<{ uid: string } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminEvent(c, data));
  });

export const saveCalEventFn = createServerFn({ method: "POST" })
  .validator(pass<{ uid?: string; version?: number; event: unknown } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.saveAdminEvent(c, data));
  });

export const cancelCalEventFn = createServerFn({ method: "POST" })
  .validator(pass<{ uid: string; note?: string } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.cancelAdminEvent(c, data));
  });

export const adminCalRsvpsFn = createServerFn()
  .validator(pass<{ uid: string } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminRsvps(c, data));
  });

export const addCalRsvpFn = createServerFn({ method: "POST" })
  .validator(pass<{ uid: string; rsvp: unknown; /** From the waitlist: refused once she has left it. */ waitlisted?: true; /** From the waitlist: the admin said yes to going over a full event's capacity. */ over?: true } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.addAdminRsvp(c, data));
  });

export const adminCalBookingsFn = createServerFn()
  .validator(pass<{ status?: string; skip?: number } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminBookings(c, data));
  });

export const adminCalEventTypesFn = createServerFn()
  .validator(pass<Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminEventTypes(c, data));
  });

export const saveCalEventTypeFn = createServerFn({ method: "POST" })
  .validator(pass<{ eventType: unknown } & Business>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.saveEventType(c, data));
  });

/** The event page's member path: her own answer and waitlist place (requireMember in cal.server.ts). */
export const memberEventRsvpFn = createServerFn()
  .validator(pass<{ eventId: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.memberEventRsvp(c, data));
  });

export const setMemberWaitlistFn = createServerFn({ method: "POST" })
  .validator(pass<{ eventId: string; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.setMemberWaitlist(c, data));
  });

export const adminCalWaitlistFn = createServerFn()
  .validator(pass<{ uid: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    return serve((c) => m.adminWaitlist(c, data));
  });
