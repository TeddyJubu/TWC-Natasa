import { createFileRoute } from "@tanstack/react-router";

// One group's one-click unsubscribe (TWCN-19): a mail provider's RFC 8058 POST, or the /unsubscribe page. The signed
// link is the credential; no session is read, the PIN and the CSRF check leave it open (pin-open.ts, start.ts).
export const Route = createFileRoute("/api/unsubscribe")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { unsubscribeRequest }] = await Promise.all([import("@/server/db"), import("@/features/notifications/prefs.server")]);
        return unsubscribeRequest(getDb(), request);
      },
    },
  },
});
