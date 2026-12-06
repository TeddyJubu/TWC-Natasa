import { createFileRoute } from "@tanstack/react-router";

// /confirm-email's two answers (src/server/confirm-email.ts): the password, or "I don't know it". No session needed.
export const Route = createFileRoute("/api/confirm-email")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getAuth }, { confirmEmailRequest }] = await Promise.all([import("@/server/auth.server"), import("@/server/confirm-email")]);
        return confirmEmailRequest(getAuth(), request);
      },
    },
  },
});
