import { createFileRoute } from "@tanstack/react-router";

// The return page's question: has Stripe's signed event recorded this Checkout session's card yet?
export const Route = createFileRoute("/api/billing/setup-status")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const [{ getDb }, { setupStatusRequest }] = await Promise.all([import("@/server/db"), import("@/features/billing/setup-routes.server")]);
        return setupStatusRequest(getDb(), request);
      },
    },
  },
});
