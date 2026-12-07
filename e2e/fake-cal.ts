// A stand-in for Cal's API, for the browser pass (e2e/browser-pass.spec.ts): the two reads a public page makes, the
// host (`/v2/me`) and the events by period (`/v2/community-events`), and one event by uid. Every other call is a 404.
// Two events on one evening three days ahead (`month` is theirs, for the month view), so the month grid draws its chips; no cover image, nothing fetched elsewhere.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeCal = { origin: string; month: string; stop: () => Promise<void> };

const DAY = 86_400_000;

/** `more`: events beside the two, on the same evening (the member flows add a Coffee Connection, which takes a guest). */
export async function startFakeCal(now = Date.now(), more: { uid: string; title: string; hours: number }[] = []): Promise<FakeCal> {
  const start = new Date(now + 3 * DAY);
  start.setUTCHours(23, 0, 0, 0);
  const event = (uid: string, title: string, hours: number) => {
    const from = new Date(start.getTime() + hours * 3_600_000);
    return {
      uid, slug: uid, title, description: "A browser-pass event.", category: null, coverImageUrl: null,
      startTime: from.toISOString(), endTime: new Date(from.getTime() + 2 * 3_600_000).toISOString(),
      timeZone: "America/New_York", location: "The Library", capacity: null, status: "SCHEDULED",
      host: { name: "Host", username: "twc" }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
    };
  };
  const events = [event("supper-club", "Supper club with a title long enough to be cut short on its chip", 0), event("reading-room", "Reading room", 1), ...more.map((e) => event(e.uid, e.title, e.hours))];
  const ok = (data: unknown) => JSON.stringify({ status: "success", data });
  const server: Server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://cal.test");
    response.setHeader("content-type", "application/json");
    const one = /^\/v2\/community-events\/([^/]+)$/.exec(url.pathname);
    if (request.method === "GET" && url.pathname === "/v2/me") return response.end(ok({ username: "twc", name: "Host" }));
    if (request.method === "GET" && url.pathname === "/v2/community-events") {
      return response.end(ok(url.searchParams.get("period") === "upcoming" && url.searchParams.get("skip") === "0" ? events : []));
    }
    const found = one && events.find((e) => e.uid === one[1]);
    if (request.method === "GET" && found) return response.end(ok(found));
    response.statusCode = 404;
    response.end(JSON.stringify({ status: "error", error: { code: "NotFoundException", message: "Not found" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const month = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(start).slice(0, 7);
  return { origin: `http://127.0.0.1:${port}`, month, stop: () => new Promise((resolve) => server.close(() => resolve())) };
}
