import { createFileRoute } from "@tanstack/react-router";

// A guest's own link (/rsvp#<token>, task E-15b): reads her answer, or changes it, after this client's rate limit.
export const Route = createFileRoute("/api/gatherings/manage")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { guestRsvpRequest }] = await Promise.all([import("@/server/db"), import("@/features/cal/cal.server")]);
        return guestRsvpRequest(request, getDb());
      },
    },
  },
});
