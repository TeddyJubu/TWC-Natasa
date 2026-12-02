// The members' calendar feed server functions (/account and /calendar): each starts with requireMember. The feed
// itself is GET /api/calendar/<token>.ics (src/routes/api/calendar.$token.ts), which needs no session.
import { createServerFn } from "@tanstack/react-start";

export const calendarFeedFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./calendar-feed.server")]);
  return serve(m.calendarFeedState);
});

export const mintCalendarFeedFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./calendar-feed.server")]);
  return serve(m.mintCalendarFeed);
});

export const turnOffCalendarFeedFn = createServerFn({ method: "POST" }).handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./calendar-feed.server")]);
  return serve(m.turnOffCalendarFeed);
});
