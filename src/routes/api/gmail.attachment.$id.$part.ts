import { createFileRoute } from "@tanstack/react-router";

// One attachment of a club message in admin Mail, for an admin, as a download (design TWCN-17 §6).
export const Route = createFileRoute("/api/gmail/attachment/$id/$part")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { id: string; part: string } }) => {
        const [{ getDb }, { actorFrom }, { gmailAttachmentRequest }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/mail/routes.server"),
        ]);
        return gmailAttachmentRequest(getDb(), await actorFrom(request.headers), params.id, params.part);
      },
    },
  },
});
