import { createFileRoute } from "@tanstack/react-router";

// The body is read only after its size, the caller and her save limit are checked (see articleRequest in src/features/articles/articles.server.ts).
export const Route = createFileRoute("/api/articles")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { actorFrom }, { articleRequest }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/articles/articles.server"),
        ]);
        return articleRequest({ db: getDb(), actor: await actorFrom(request.headers) }, request);
      },
    },
  },
});
