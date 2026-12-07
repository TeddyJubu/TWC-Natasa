import { createFileRoute } from "@tanstack/react-router";

// Step 5 of joining: opens Stripe's Checkout to save a card (src/features/billing/setup.server.ts). Size and the per-IP
// limit are checked before the body is read.
export const Route = createFileRoute("/api/billing/setup")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { setupRequest }] = await Promise.all([import("@/server/db"), import("@/features/billing/setup-routes.server")]);
        return setupRequest(getDb(), request);
      },
    },
  },
});
