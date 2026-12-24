import { createFileRoute } from "@tanstack/react-router";

// One group's one-click unsubscribe (TWCN-19): a mail provider's RFC 8058 POST, or the /unsubscribe page. The signed
// link is the credential; no session is read, the PIN and the CSRF check leave it open (pin-open.ts, start.ts).
export const Route = createFileRoute("/api/unsubscribe")({
  server: {
    handlers: {
      // Opened in a browser (a mail app that shows the header's link): the page, which asks before anything changes.
      GET: ({ request }: { request: Request }) => new Response(null, {
        status: 303, headers: { location: `/unsubscribe#t=${encodeURIComponent(new URL(request.url).searchParams.get("t") ?? "")}`, "cache-control": "no-store" },
      }),
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { unsubscribeRequest }] = await Promise.all([import("@/server/db"), import("@/features/notifications/prefs.server")]);
        return unsubscribeRequest(getDb(), request);
      },
    },
  },
});
