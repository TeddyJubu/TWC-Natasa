// Gathering server functions (see src/features/members/fns.ts for the pattern).
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

export const eventsFn = createServerFn()
  .validator((input: unknown) => ({ from: typeof (input as { from?: unknown } | null)?.from === "string" ? (input as { from: string }).from : undefined }))
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
    return serve((c) => m.memberGatherings(c, data.from));
  });

/** Public: upcoming listed gatherings from Cal (public-safe fields only), from `from` or now. */
export const publicEventsFn = createServerFn()
  .validator((input: unknown) => {
    const from = (input as { from?: unknown } | null)?.from;
    return { from: typeof from === "string" && !Number.isNaN(Date.parse(from)) ? new Date(from).toISOString() : new Date().toISOString() };
  })
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
    return serve((c) => m.publicGatherings(c.db, data.from));
  });

export const rsvpsFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
  return serve(m.memberRsvps);
});

/** Her Going / Maybe / waitlist answers on upcoming events, in one call (her own rows only). */
export const plansFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
  return serve(m.memberPlans);
});

/** Her event passport: the events she said she was going to that are over, counted by kind. */
export const passportFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
  return serve(m.memberPassport);
});

export const setRsvpFn =createServerFn({ method: "POST" })
  .validator(pass<{ eventId: string } & ({ going: boolean } | { status: "GOING" | "MAYBE" | "NOT_GOING" })>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("@/features/cal/cal.server")]);
    return serve((c) => m.setMemberRsvp(c, data));
  });

export const bookingFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./events.server")]);
  return serve(m.booking);
});

export const headshotPaymentFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./events.server")]);
  return serve(m.headshotPayment);
});

export const headshotCheckoutFn = createServerFn({ method: "POST" })
  .validator(pass<{ preferred_date: string; preferred_time: string; notes: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./events.server")]);
    return serve((c) => m.headshotCheckout(c, data));
  });

export const bookHeadshotFn = createServerFn({ method: "POST" })
  .validator(pass<{ preferred_date: string; preferred_time: string; notes: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./events.server")]);
    return serve((c) => m.bookHeadshot(c, data));
  });
