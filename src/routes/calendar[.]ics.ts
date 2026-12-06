import { createFileRoute } from "@tanstack/react-router";

// The club's public calendar feed (src/features/calendar-feed/, audit A-33), on the app's own origin (APP_URL).
const feed = async (head: boolean) => {
  const [{ getDb }, { publicCalendarResponse }] = await Promise.all([import("@/server/db"), import("@/features/calendar-feed/calendar-feed.server")]);
  return publicCalendarResponse(getDb(), head);
};

export const Route = createFileRoute("/calendar.ics")({
  server: {
    handlers: {
      GET: () => feed(false),
      HEAD: () => feed(true),
    },
  },
});
