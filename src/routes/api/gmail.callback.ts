import { createFileRoute } from "@tanstack/react-router";

// Google's redirect after Connect Gmail on /admin/mail (design TWCN-17 §2): one-time state, the starting admin only.
export const Route = createFileRoute("/api/gmail/callback")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const [{ getDb }, { actorFrom }, { gmailCallbackRequest }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/mail/routes.server"),
        ]);
        return gmailCallbackRequest(getDb(), request, await actorFrom(request.headers));
      },
    },
  },
});
