import { createFileRoute } from "@tanstack/react-router";

// On the app's own origin (APP_URL), filled in per request (src/server/site-text.ts, audit A-20).
export const Route = createFileRoute("/llms-full.txt")({
  server: {
    handlers: {
      GET: async () => (await import("@/server/site-text")).siteTextResponse("llms-full.txt"),
    },
  },
});
