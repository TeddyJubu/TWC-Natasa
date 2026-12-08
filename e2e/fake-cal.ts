// A stand-in for Cal's API, for the browser specs (e2e/browser-pass.spec.ts, e2e/member-flows.spec.ts,
// e2e/admin-flows.spec.ts): the host (`/v2/me`), the events by period (`/v2/community-events`), one event by uid and its
// RSVPs, and the owner's writes the admin's event editor makes: create, change, cancel and RSVP, kept in memory for the
// run. Every other call is a 404. Two events on one evening three days ahead (`month` is theirs, for the month view),
// so the month grid draws its chips; no cover image, nothing fetched elsewhere.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeCal = { origin: string; month: string; stop: () => Promise<void> };
type Event = Record<string, unknown> & { uid: string; slug: string; title: string; startTime: string; endTime: string; status: string; rsvps: Record<string, unknown>[] };

const DAY = 86_400_000;
const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";

/** `more`: events beside the two, on the same evening (the member flows add a Coffee Connection, which takes a guest). */
export async function startFakeCal(now = Date.now(), more: { uid: string; title: string; hours: number }[] = []): Promise<FakeCal> {
  const start = new Date(now + 3 * DAY);
  start.setUTCHours(23, 0, 0, 0);
  const host = { name: "Host", username: "twc" };
  const event = (uid: string, title: string, hours: number): Event => {
    const from = new Date(start.getTime() + hours * 3_600_000);
    return {
      uid, slug: uid, title, description: "A browser-pass event.", category: null, coverImageUrl: null,
      startTime: from.toISOString(), endTime: new Date(from.getTime() + 2 * 3_600_000).toISOString(),
      timeZone: "America/New_York", location: "The Library", capacity: null, status: "SCHEDULED",
      host, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [], rsvps: [],
    };
  };
  const events = new Map<string, Event>([event("supper-club", "Supper club with a title long enough to be cut short on its chip", 0), event("reading-room", "Reading room", 1), ...more.map((e) => event(e.uid, e.title, e.hours))].map((e) => [e.uid, e]));
  const shown = ({ rsvps, ...e }: Event) => {
    const going = rsvps.filter((r) => r.status === "GOING").length;
    const capacity = typeof e.capacity === "number" ? e.capacity : null;
    return { ...e, goingCount: going, maybeCount: rsvps.filter((r) => r.status === "MAYBE").length, spotsLeft: capacity === null ? null : Math.max(0, capacity - going) };
  };
  const ok = (data: unknown) => JSON.stringify({ status: "success", data });
  const read = (request: import("node:http").IncomingMessage) => new Promise<Record<string, unknown>>((resolve) => {
    let text = "";
    request.on("data", (chunk) => { text += chunk; });
    request.on("end", () => { try { resolve(text ? JSON.parse(text) : {}); } catch { resolve({}); } });
  });
  const answer = async (request: import("node:http").IncomingMessage, response: import("node:http").ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://cal.test");
    const method = request.method ?? "GET";
    response.setHeader("content-type", "application/json");
    const notFound = () => { response.statusCode = 404; response.end(JSON.stringify({ status: "error", error: { code: "NotFoundException", message: "Not found" } })); };
    if (method === "GET" && url.pathname === "/v2/me") return response.end(ok({ username: "twc", name: "Host" }));
    if (url.pathname === "/v2/community-events") {
      if (method === "POST") {
        const body = await read(request);
        const uid = randomUUID();
        const title = String(body.title ?? "Event");
        const made: Event = {
          description: null, category: null, coverImageUrl: null, timeZone: "America/New_York", location: null, capacity: null,
          ...body, uid, slug: typeof body.slug === "string" && body.slug ? body.slug : slugOf(title), title,
          startTime: String(body.startTime), endTime: String(body.endTime), status: "SCHEDULED", host, attendees: [], rsvps: [],
        };
        events.set(uid, made);
        return response.end(ok(shown(made)));
      }
      if (method !== "GET") return notFound();
      const at = Date.now();
      const past = url.searchParams.get("period") === "past";
      const all = [...events.values()].filter((e) => (Date.parse(e.endTime) < at) === past).sort((a, b) => a.startTime.localeCompare(b.startTime));
      const skip = Number(url.searchParams.get("skip") ?? 0), take = Number(url.searchParams.get("take") ?? 100);
      return response.end(ok(all.slice(skip, skip + take).map(shown)));
    }
    const match = /^\/v2\/community-events\/([^/]+)(\/rsvps|\/cancel)?$/.exec(url.pathname);
    const found = match ? events.get(decodeURIComponent(match[1]!)) : undefined;
    if (!found) return notFound();
    const rest = match![2];
    if (!rest && method === "GET") return response.end(ok(shown(found)));
    if (!rest && method === "PATCH") {
      const { uid: _uid, rsvps: _rsvps, ...body } = await read(request);
      Object.assign(found, body);
      return response.end(ok(shown(found)));
    }
    if (rest === "/cancel" && method === "POST") {
      found.status = "CANCELLED";
      return response.end(ok(shown(found)));
    }
    if (rest === "/rsvps" && method === "GET") return response.end(ok(found.rsvps));
    if (rest === "/rsvps" && method === "POST") {
      const body = await read(request);
      const rsvp = { id: found.rsvps.length + 1, status: "GOING", guests: 0, createdAt: new Date().toISOString(), ...body };
      found.rsvps = [...found.rsvps.filter((r) => r.email !== body.email), rsvp];
      return response.end(ok(rsvp));
    }
    notFound();
  };
  const server: Server = createServer((request, response) => void answer(request, response));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(start).slice(0, 7);
  return { origin: `http://127.0.0.1:${port}`, month, stop: () => new Promise((resolve) => server.close(() => resolve())) };
}
