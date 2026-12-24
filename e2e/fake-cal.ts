// A stand-in for Cal's API, for the browser specs (e2e/browser-pass.spec.ts, e2e/member-flows.spec.ts,
// e2e/admin-flows.spec.ts): the host (`/v2/me`), the events by period (`/v2/community-events`), one event by uid and its
// RSVPs, and the owner's writes the admin's event editor makes: create, change, cancel and RSVP, kept in memory for the
// run; and the appointments: their types, open times and bookings (`appointments` below). Every other call is a 404. Two events on one evening three days ahead (`month` is theirs, for the month view),
// so the month grid draws its chips; no cover image, nothing fetched elsewhere.
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type FakeCal = { origin: string; month: string; stop: () => Promise<void> };
type Event = Record<string, unknown> & { uid: string; slug: string; title: string; startTime: string; endTime: string; status: string; rsvps: Record<string, unknown>[] };

const DAY = 86_400_000;
const slugOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";

type Slot = { start: string; seatsTotal?: number; seatsBooked?: number; seatsRemaining?: number };
type Booking = Record<string, unknown> & { uid: string; start: string; end: string; status: string; eventTypeId: number; attendees: Record<string, unknown>[]; guests: string[] };
const FIRST_FIELDS = [{ slug: "name", type: "name", isDefault: true, required: true }, { slug: "email", type: "email", isDefault: true, required: true }];
/** A plain 20 minutes, a group session with seats and a price, and a long one that asks every kind of question. */
const APPOINTMENT_TYPES = [
  { id: 1, slug: "intro-call", title: "Intro call", description: "A short hello.", lengthInMinutes: 20, bookingFields: FIRST_FIELDS },
  { id: 2, slug: "group-tour", title: "Group studio tour", description: "See the studio with up to seven others.", lengthInMinutes: 60, price: 25, currency: "usd", seats: { seatsPerTimeSlot: 8, showAvailabilityCount: true }, bookingFields: FIRST_FIELDS },
  {
    id: 3, slug: "portfolio-review", title: "Portfolio, pricing and proposal review for women-owned businesses", lengthInMinutes: 90,
    description: "Bring your portfolio, a price list and one proposal you aren’t sure about. We’ll read them together and leave you with notes.\n\nBest for anyone in her first two years of working for herself.",
    bookingFields: [
      ...FIRST_FIELDS,
      { slug: "business", type: "text", label: "What is the name of your business, or the one you’re planning?", required: true, placeholder: "A name, or a few words" },
      { slug: "stage", type: "select", label: "Where are you now?", required: true, options: ["Just an idea", "My first year, working on it beside another job", "Two years or more"] },
      { slug: "topics", type: "multiselect", label: "What should we look at?", options: ["Portfolio", "Pricing", "Proposals", "Contracts and getting paid on time"] },
      { slug: "format", type: "radio", label: "How would you like to meet?", required: true, options: ["At the studio", "On a video call"] },
      { slug: "bring", type: "checkbox", label: "What will you bring?", options: ["Printed work", "A laptop", "Price list"] },
      { slug: "website", type: "url", label: "Your website" },
      { slug: "phone", type: "phone", label: "Phone" },
      { slug: "years", type: "number", label: "Years in business" },
      { slug: "partners", type: "multiemail", label: "Business partners’ emails" },
      { slug: "goal", type: "textarea", label: "What would make this worth your time?" },
      { slug: "agree", type: "boolean", label: "I’ll write at least a day ahead if I can’t come.", required: true },
    ],
  },
];

/**
 * The appointments: open times on Tuesdays to Saturdays for the next 40 days (none on the other days or after them,
 * Thursdays every quarter hour, the rest every hour), and bookings that take their time, move, cancel and gain guests.
 * A move gives the booking a new uid and cancels the old one, and a seated booking's people share one uid, as in Cal.
 */
function appointments(now: number) {
  const bookings = new Map<string, Booking>();
  const typeOf = (id: unknown) => APPOINTMENT_TYPES.find((t) => t.id === Number(id));
  const held = (id: unknown, start: string) => [...bookings.values()].filter((b) => b.status === "accepted" && b.eventTypeId === Number(id) && b.start === start);
  const iso = (value: unknown) => { const ms = Date.parse(String(value)); return Number.isNaN(ms) ? "" : new Date(ms).toISOString(); };
  const times = (id: unknown): Slot[] => {
    const type = typeOf(id);
    if (!type) return [];
    const out: Slot[] = [];
    const from = Math.floor(now / DAY) * DAY;
    for (let d = 1; d <= 40; d++) {
      const day = new Date(from + d * DAY);
      if (day.getUTCDay() < 2) continue;
      for (let minute = 14 * 60; minute < 22 * 60; minute += day.getUTCDay() === 4 ? 15 : 60) {
        const start = new Date(day.getTime() + minute * 60_000).toISOString();
        const seats = type.seats?.seatsPerTimeSlot;
        const booked = held(id, start).reduce((sum, b) => sum + b.attendees.length, 0);
        if (booked < (seats ?? 1)) out.push({ start, ...(seats ? { seatsTotal: seats, seatsBooked: booked, seatsRemaining: seats - booked } : {}) });
      }
    }
    return out;
  };
  const open = (id: unknown, start: string) => times(id).some((s) => s.start === start);
  const make = (id: unknown, start: string, people: Pick<Booking, "attendees" | "guests">): Booking => {
    const type = typeOf(id)!;
    const booking: Booking = {
      uid: randomUUID(), title: type.title, start, end: new Date(Date.parse(start) + type.lengthInMinutes * 60_000).toISOString(), duration: type.lengthInMinutes, status: "accepted",
      location: "The Library, 123 Court Square West, Long Island City", eventTypeId: type.id, eventType: { id: type.id, slug: type.slug }, hosts: [{ name: "Host" }], ...people,
    };
    bookings.set(booking.uid, booking);
    return booking;
  };
  /** Cal's answer: the data, or the status and message of its refusal. */
  return (method: string, url: URL, body: Record<string, unknown>): { data: unknown } | { refused: number; message: string } => {
    const missing = { refused: 404, message: "Not found" }, taken = { refused: 400, message: "no_available_users_found_error" };
    if (method === "GET" && url.pathname === "/v2/event-types") return { data: APPOINTMENT_TYPES };
    if (method === "GET" && url.pathname === "/v2/slots") {
      const [from, to] = [iso(url.searchParams.get("start")), iso(url.searchParams.get("end"))];
      const days: Record<string, Slot[]> = {};
      const key = new Intl.DateTimeFormat("en-CA", { timeZone: url.searchParams.get("timeZone") ?? "UTC" });
      for (const s of times(url.searchParams.get("eventTypeId"))) if (s.start >= from && s.start <= to) (days[key.format(Date.parse(s.start))] ??= []).push(s);
      return { data: days };
    }
    if (url.pathname === "/v2/bookings") {
      if (method === "GET") return { data: [...bookings.values()].filter((b) => (b.status === "cancelled") === (url.searchParams.get("status") === "cancelled")) };
      const start = iso(body.start);
      const type = typeOf(body.eventTypeId);
      if (method !== "POST" || !type) return missing;
      if (!open(type.id, start)) return taken;
      const attendee = { ...(body.attendee as object), bookingFieldsResponses: body.bookingFieldsResponses };
      if (!type.seats) return { data: make(type.id, start, { attendees: [attendee], guests: (body.guests as string[] | undefined) ?? [] }) };
      const seatUid = randomUUID();
      const session = held(type.id, start)[0] ?? make(type.id, start, { attendees: [], guests: [] });
      session.attendees.push({ ...attendee, seatUid });
      return { data: { ...session, seatUid } };
    }
    const [, uid, act] = /^\/v2\/bookings\/([^/]+)(?:\/(reschedule|cancel|guests))?$/.exec(url.pathname) ?? [];
    const booking = uid ? bookings.get(decodeURIComponent(uid)) : undefined;
    if (!booking) return missing;
    if (!act) return method === "GET" ? { data: booking } : missing;
    if (method !== "POST") return missing;
    if (act === "guests") {
      booking.guests.push(...(body.guests as { email: string }[]).map((g) => g.email));
      return { data: booking };
    }
    const seat = booking.attendees.filter((a) => a.seatUid && a.seatUid === body.seatUid);
    const leaves = seat.length > 0 && booking.attendees.length > 1;
    const start = iso(body.start);
    if (act === "reschedule" && !open(booking.eventTypeId, start)) return taken;
    if (leaves) booking.attendees = booking.attendees.filter((a) => !seat.includes(a));
    else Object.assign(booking, { status: "cancelled", cancellationReason: body.cancellationReason ?? null });
    if (act === "cancel") return { data: booking };
    const session = seat.length ? held(booking.eventTypeId, start)[0] : undefined;
    if (session) session.attendees.push(...seat);
    const moved = session ?? make(booking.eventTypeId, start, { attendees: seat.length ? seat : booking.attendees, guests: booking.guests });
    if (!leaves) Object.assign(booking, { rescheduledToUid: moved.uid });
    return { data: seat.length ? { ...moved, seatUid: body.seatUid } : moved };
  };
}

/** `more`: events beside the two, on the same evening (the member flows add a Coffee Connection, which takes a guest). */
export async function startFakeCal(now = Date.now(), more: { uid: string; title: string; hours: number; capacity?: number; going?: number }[] = []): Promise<FakeCal> {
  const start = new Date(now + 3 * DAY);
  start.setUTCHours(23, 0, 0, 0);
  const host = { name: "Host", username: "twc" };
  const event = (uid: string, title: string, hours: number, capacity: number | null = null, going = 0): Event => {
    const from = new Date(start.getTime() + hours * 3_600_000);
    return {
      uid, slug: uid, title, description: "A browser-pass event.", category: null, coverImageUrl: null,
      startTime: from.toISOString(), endTime: new Date(from.getTime() + 2 * 3_600_000).toISOString(),
      timeZone: "America/New_York", location: "The Library", capacity, status: "SCHEDULED",
      host, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
      rsvps: Array.from({ length: going }, (_, i) => ({ id: i + 1, uid: randomUUID(), name: `Guest ${i + 1}`, email: `guest-${i + 1}@cal.test`, status: "GOING", plusOnes: 0, note: null, createdAt: new Date(now).toISOString() })),
    };
  };
  const events = new Map<string, Event>([event("supper-club", "Supper club with a title long enough to be cut short on its chip", 0), event("reading-room", "Reading room", 1), ...more.map((e) => event(e.uid, e.title, e.hours, e.capacity ?? null, e.going))].map((e) => [e.uid, e]));
  const appointment = appointments(now);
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
    if (/^\/v2\/(event-types$|slots$|bookings(\/|$))/.test(url.pathname)) {
      const answered = appointment(method, url, await read(request));
      if ("data" in answered) return response.end(ok(answered.data));
      response.statusCode = answered.refused;
      return response.end(JSON.stringify({ status: "error", error: { message: answered.message } }));
    }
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
    // Cal's public RSVP endpoint (its web app, CAL_WEB_URL), which a visitor's RSVP is proxied to: one answer per
    // email, kept beside the owner's list, and a 409 EVENT_FULL for a Going past the event's capacity.
    const publicRsvp = /^\/api\/community-events\/([^/]+)\/rsvp$/.exec(url.pathname);
    if (publicRsvp && method === "POST") {
      const e = events.get(decodeURIComponent(publicRsvp[1]!));
      if (!e) return notFound();
      const body = await read(request);
      const email = String(body.email ?? "").toLowerCase();
      const others = e.rsvps.filter((r) => r.email !== email);
      const going = others.filter((r) => r.status === "GOING").reduce((n, r) => n + 1 + Number(r.plusOnes ?? 0), 0);
      if (body.status === "GOING" && typeof e.capacity === "number" && going + 1 + Number(body.plusOnes ?? 0) > e.capacity) {
        response.statusCode = 409;
        return response.end(JSON.stringify({ error: "EVENT_FULL" }));
      }
      const uid = e.rsvps.find((r) => r.email === email)?.uid ?? randomUUID();
      const rsvp = { id: e.rsvps.length + 1, uid, name: body.name, email, status: body.status, plusOnes: Number(body.plusOnes ?? 0), note: body.note ?? null, createdAt: new Date().toISOString() };
      e.rsvps = [...others, rsvp];
      return response.end(JSON.stringify({ data: { uid, status: body.status, plusOnes: Number(body.plusOnes ?? 0) } }));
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
      const rsvp = { id: found.rsvps.length + 1, status: "GOING", plusOnes: 0, createdAt: new Date().toISOString(), ...body };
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
