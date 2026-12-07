import { createFileRoute } from "@tanstack/react-router";

// Stripe's webhook for membership payments (src/features/billing/webhook.server.ts): signed by Stripe, no cookie.
export const Route = createFileRoute("/api/stripe/webhook")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { stripeWebhook }] = await Promise.all([import("@/server/db"), import("@/features/billing/webhook.server")]);
        return stripeWebhook(getDb(), request);
      },
    },
  },
});
