import { createFileRoute } from "@tanstack/react-router";

// The outbox's deep check (audit A-06 and section 4.4, task S-14), for an outside monitor: 200 "ok", or 503 "stuck" when
// a mail has waited unsent past 15 minutes or one failed for good within a day (outboxHealth in src/server/outbox.ts).
// Status only: no count, no address. Never the deploy's health address (/healthz), so a mail outage can't fail or roll
// back a good release; open past the site PIN (site-pin.ts) so the monitor needs no cookie.
const check = async (head: boolean) => {
  const [{ getDb }, { outboxHealth }] = await Promise.all([import("@/server/db"), import("@/server/outbox")]);
  const state = outboxHealth(getDb());
  return new Response(head ? null : state, {
    status: state === "ok" ? 200 : 503,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
};

export const Route = createFileRoute("/status/mail")({
  server: {
    handlers: {
      GET: () => check(false),
      HEAD: () => check(true),
    },
  },
});
