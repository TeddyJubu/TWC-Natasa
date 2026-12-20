import { createFileRoute } from "@tanstack/react-router";

// Uploaded images (src/server/media.ts): visibility follows the old storage policies; anything else is a 404.
// Event covers (src/server/covers.ts) follow their event in Cal, and one just uploaded shows only to an admin; the roster's photos (features/roster) its rule.
export const Route = createFileRoute("/media/$")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const url = new URL(request.url);
        if (url.pathname.startsWith("/media/covers/")) {
          const [{ getDb }, { actorFrom }, { serveCover }, { coverSource }] = await Promise.all([
            import("@/server/db"), import("@/server/context.server"), import("@/server/covers"), import("@/features/cal/cal.server"),
          ]);
          const c = { db: getDb(), actor: await actorFrom(request.headers) };
          return serveCover(url, request.headers, (uid, business) => coverSource(c, uid, business));
        }
        if (url.pathname.startsWith("/media/event-covers/")) {
          const [{ getDb }, { actorFrom }, { serveUploadedCover }] = await Promise.all([
            import("@/server/db"), import("@/server/context.server"), import("@/server/covers"),
          ]);
          return serveUploadedCover(getDb(), await actorFrom(request.headers), url.pathname);
        }
        if (url.pathname.startsWith("/media/eve/")) {
          const [{ getDb }, { actorFrom }, { serveEveUpload }] = await Promise.all([
            import("@/server/db"), import("@/server/context.server"), import("@/server/eve-uploads"),
          ]);
          return serveEveUpload(getDb(), await actorFrom(request.headers), url.pathname);
        }
        if (url.pathname.startsWith("/media/roster/")) {
          const [{ getDb }, { actorFrom }, { serveRosterPhoto }] = await Promise.all([
            import("@/server/db"), import("@/server/context.server"), import("@/features/roster/roster.server"),
          ]);
          return serveRosterPhoto(getDb(), await actorFrom(request.headers), url.pathname, request.headers);
        }
        const [{ getDb }, { actorFrom }, { serveMedia }, { postReach }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/server/media"), import("@/server/reach"),
        ]);
        const db = getDb(), actor = await actorFrom(request.headers);
        return serveMedia(db, actor, url.pathname, request.headers, postReach(db, actor));
      },
    },
  },
});
