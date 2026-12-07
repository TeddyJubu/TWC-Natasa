import { createFileRoute } from "@tanstack/react-router";

// Get tickets (event tickets, SYE-79): opens Stripe's Checkout for one ticket (src/features/tickets/routes.server.ts).
// Size and the per-IP limit are checked before the body is read.
export const Route = createFileRoute("/api/tickets/$uid/checkout")({
  server: {
    handlers: {
      POST: async ({ request, params }: { request: Request; params: { uid: string } }) => {
        const [{ getDb }, { actorFrom }, { checkoutRequest }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/tickets/routes.server"),
        ]);
        return checkoutRequest(getDb(), await actorFrom(request.headers), request, params.uid);
      },
    },
  },
});
