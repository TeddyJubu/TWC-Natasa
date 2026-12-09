import { createFileRoute } from "@tanstack/react-router";

// The admin's chat with Eve: the session cookie is checked before anything reaches the Eve service.
const handle = async ({ request, params }: { request: Request; params: { _splat?: string } }) => {
  const [{ getDb }, { actorAndSessionFrom }, { proxyEve }] = await Promise.all([
    import("@/server/db"), import("@/server/context.server"), import("@/features/eve/eve.server"),
  ]);
  // The session is kept too: Eve's tool calls for this admin are bound to it (grantEve).
  return proxyEve({ db: getDb(), ...(await actorAndSessionFrom(request.headers)) }, request, params._splat ?? "");
};

export const Route = createFileRoute("/api/eve/$")({
  server: { handlers: { GET: handle, POST: handle } },
});
