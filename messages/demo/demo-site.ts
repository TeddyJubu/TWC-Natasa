// A `MessagesSite` over the service's demo addresses (docs/agents/messages.md): the six made-up members, a token for
// whoever you choose to be, and a grant for whoever you choose to write to. Same origin as the service; no cookie, no site.
import { Refusal } from "@/app/refusal";
import type { MessagesSite, Person, Pick } from "@/features/messages/site";

export type DemoPerson = { id: string; number: number; name: string; area: string };

async function ask<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, body === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch { throw new Refusal("The demo can’t be reached right now.", 0, "NETWORK"); }
  const data = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!res.ok) throw new Refusal(data.error ?? "That didn’t work.", res.status, data.code ?? "FAILED");
  return data as T;
}

let known: Promise<DemoPerson[]> | null = null;
export const demoPeople = (): Promise<DemoPerson[]> => (known ??= ask<{ people: DemoPerson[] }>("/demo/people").then((r) => r.people, (e: unknown) => { known = null; throw e; }));
export const resetDemo = () => ask<{ ok: true }>("/demo/reset", {});

/** What the page asks of its site, answered by the demo; `onReport` is told when she reports a message, since nothing is sent. */
export function demoSite(as: string, onReport: (messageId: number, why: string) => void): MessagesSite {
  return {
    session: async () => ({ url: location.origin, ...(await ask<{ token: string; me: string }>("/demo/session", { as })) }),
    people: async (ids): Promise<Person[]> => (await demoPeople()).filter((p) => ids.includes(p.id)).map((p) => ({ id: p.id, name: p.name, area: p.area, slug: p.id })),
    search: async (words): Promise<Pick[]> => (await demoPeople()).filter((p) => p.id !== as && p.name.toLowerCase().includes(words.trim().toLowerCase())).slice(0, 20).map((p) => ({ number: p.number, name: p.name, area: p.area })),
    grant: (number) => ask<{ grant: string }>("/demo/grant", { as, number }),
    report: async (messageId, why) => { onReport(messageId, why); },
  };
}
