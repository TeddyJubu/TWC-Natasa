import { createFileRoute } from "@tanstack/react-router";

// The members' private calendar feed (src/features/calendar-feed/): open past the site PIN (pin-open.ts), since calendar
// apps send no cookie; the token in the path is the credential, checked on every request.
const feed = async (token: string, head: boolean) => {
  const [{ getDb }, { calendarFeedResponse }] = await Promise.all([import("@/server/db"), import("@/features/calendar-feed/calendar-feed.server")]);
  return calendarFeedResponse(getDb(), token, head);
};

export const Route = createFileRoute("/api/calendar/$token")({
  server: {
    handlers: {
      GET: ({ params }: { params: { token: string } }) => feed(params.token, false),
      HEAD: ({ params }: { params: { token: string } }) => feed(params.token, true),
    },
  },
});
