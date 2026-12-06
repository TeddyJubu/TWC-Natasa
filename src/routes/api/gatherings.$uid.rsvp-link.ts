import { createFileRoute } from "@tanstack/react-router";

// "Email me my link": a guest whose address answered from another browser is sent her own link (task E-15b).
export const Route = createFileRoute("/api/gatherings/$uid/rsvp-link")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { uid: string } }) => {
        const [{ getDb }, { guestLinkAgainRequest }] = await Promise.all([import("@/server/db"), import("@/features/cal/cal.server")]);
        return guestLinkAgainRequest(request, params.uid, getDb());
      },
    },
  },
});
