// The browser's side of tickets sold online (SYE-79): opening Stripe's page and asking how a ticket stands.
import { postApi } from "@/app/api";
import { Refusal } from "@/app/refusal";

export type TicketState = "confirming" | "confirmed" | "refunding" | "refunded" | "unknown";
/** How often the return page asks, and for how long, before it says the email will follow. */
export const TICKET_POLL_MS = 2_000;
export const TICKET_POLL_FOR_MS = 3 * 60_000;

/** Opens Stripe's page for one ticket: `{}` signed in, a visitor's `{ name, email }`. */
export async function openCheckout(uid: string, body: { name?: string; email?: string }, go: (url: string) => void = (url) => window.location.assign(url)) {
  const { url } = await postApi<{ url: string; ticket: string }>(`/api/tickets/${encodeURIComponent(uid)}/checkout`, body);
  go(url);
}

/** The ticket's state for the return page: what the server says, and "unknown" for anything it couldn't answer. */
export async function readTicket(id: string): Promise<TicketState> {
  const res = await fetch(`/api/tickets/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (!res.ok) throw new Refusal("We couldn’t check your ticket just now.", res.status, "UNAVAILABLE");
  const data = (await res.json().catch(() => null)) as { status?: unknown } | null;
  const status = data?.status;
  return status === "confirming" || status === "confirmed" || status === "refunding" || status === "refunded" ? status : "unknown";
}
