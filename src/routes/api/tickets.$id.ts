import { createFileRoute } from "@tanstack/react-router";

// The return page's question (event tickets, SYE-79): is this ticket confirmed yet? Its state only.
export const Route = createFileRoute("/api/tickets/$id")({
  server: {
    handlers: {
      GET: async ({ request, params }: { request: Request; params: { id: string } }) => {
        const [{ getDb }, { ticketStatusRequest }] = await Promise.all([import("@/server/db"), import("@/features/tickets/routes.server")]);
        return ticketStatusRequest(getDb(), request, params.id);
      },
    },
  },
});
