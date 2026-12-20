import { createFileRoute } from "@tanstack/react-router";

// The changes Eve has prepared, waiting for this admin, those she can still undo, and the download cards Eve made her.
// Confirming a change is the only way any of them runs; a download card only goes when she dismisses it.
export const Route = createFileRoute("/api/eve-proposals")({
  server: {
    handlers: {
      GET: async ({ request }: { request: Request }) => {
        const [{ getDb }, { actorFrom }, { listProposals, listUndos }, { listDownloads }, { respond }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/eve/eve.server"), import("@/features/eve/ops/downloads.server"), import("@/server/request"),
        ]);
        const c = { db: getDb(), actor: await actorFrom(request.headers) };
        return respond(async () => ({ proposals: await listProposals(c), undos: listUndos(c), downloads: listDownloads(c) }));
      },
      POST: async ({ request }: { request: Request }) => {
        const [{ getDb }, { actorFrom }, { decideProposal }, { dismissDownload }, { checkSize, respond }, { DECISION_BYTES }] = await Promise.all([
          import("@/server/db"), import("@/server/context.server"), import("@/features/eve/eve.server"), import("@/features/eve/ops/downloads.server"), import("@/server/request"),
          import("@/features/eve/limits"),
        ]);
        const c = { db: getDb(), actor: await actorFrom(request.headers) };
        return respond(async () => {
          checkSize(request, DECISION_BYTES);
          const body = await request.json().catch(() => null) as { id?: unknown; decision?: unknown; seen?: unknown } | null;
          if (body?.decision === "dismiss_download") return dismissDownload(c, body.id);
          return decideProposal(c, body?.id, body?.decision, body?.seen);
        });
      },
    },
  },
});
