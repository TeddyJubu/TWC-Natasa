import { createFileRoute } from "@tanstack/react-router";

// The body is read only after its size and the member are checked (see helpRequest in src/features/lexicon-ai/lexicon-ai.server.ts).
export const Route = createFileRoute("/api/lexicon/help")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { actorFrom }, { helpRequest }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/lexicon-ai/lexicon-ai.server"),
        ]);
        return helpRequest({ db: getDb(), actor: await actorFrom(request.headers) }, request);
      },
    },
  },
});
