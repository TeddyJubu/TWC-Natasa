// /events/propose and /events/host: the shared check, the mails, and POST /api/event-requests (storage, alert, confirmation).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Email } from "@/server/email";

const sent = vi.hoisted(() => ({ mails: [] as Email[] }));
vi.mock("@/server/email", () => ({ sendEmail: async (mail: Email) => { sent.mails.push(mail); return { sent: true }; } }));

import { inboxRequest } from "./contact.server";
import { checkEventRequest, CONSTELLATION_NAMES, EVENT_LIMITS, type EventRequest } from "./event-request";
import { inboxText } from "./inbox-kinds";
import { NOT_FROM_THE_FORM } from "./schema";
import { adminInbox } from "@/features/admin/admin.server";
import { runOutbox } from "@/server/outbox";

const idea: EventRequest = {
  kind: "event_proposal", name: "Rosa Diaz", email: "rosa@x.test", constellation: "North Brooklyn", event_type: "Workshop",
  business: "", place: "", guests: "", message: "A pottery evening.", consent: true, honeypot: "",
};
const offer: EventRequest = { ...idea, kind: "event_host", event_type: "Happy hour", business: "Diaz Café", place: "Greenpoint", guests: "about 25", message: "" };

let db: DB;
beforeAll(() => {
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('a1', 'Nat', 'admin@x.test', 1, ?, ?)`).run(now, now);
  db.prepare("insert into user_roles (user_id, role) values ('a1', 'admin')").run();
});
afterEach(() => {
  db.exec("delete from inbox_messages; delete from outbox; delete from notifications");
  sent.mails = [];
});
const send = (ip: string, body: object) => {
  const text = JSON.stringify(body);
  return inboxRequest({ db, actor: null }, new Request("http://club.test/api/event-requests", {
    method: "POST", body: text, headers: { "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(text)), "cf-connecting-ip": ip },
  }), "event");
};
const inbox = () => adminInbox({ db, actor: { id: "a1" } as never });

describe("checkEventRequest", () => {
  it("trims a good request of each kind, and knows the five constellations", () => {
    expect(CONSTELLATION_NAMES).toHaveLength(5);
    expect(checkEventRequest({ ...idea, name: " Rosa Diaz ", message: " A pottery evening.\n" })).toEqual({ value: idea });
    expect(checkEventRequest({ ...offer, business: " Diaz Café " })).toEqual({ value: offer });
  });

  it("names every problem, one per field, in the order the page asks", () => {
    const blank = { name: "", email: "nope", constellation: "", event_type: "", business: "", message: "" };
    const a = checkEventRequest({ ...blank, kind: "event_proposal" });
    expect(a).toEqual({ errors: expect.objectContaining({ message: "Please tell us your idea.", event_type: "Please choose a type of event.", constellation: "Please choose a constellation." }) });
    expect("errors" in a && Object.keys(a.errors)).toEqual(["name", "email", "constellation", "event_type", "message", "consent"]);
    const b = checkEventRequest({ ...blank, kind: "event_host" });
    expect("errors" in b && Object.keys(b.errors)).toEqual(["name", "email", "constellation", "business", "event_type", "consent"]);
  });

  it("refuses a choice the form doesn't offer, another form's type, an over-long answer and a key it never sends", () => {
    expect(checkEventRequest({ ...idea, constellation: "Staten Island" })).toHaveProperty("errors.constellation");
    expect(checkEventRequest({ ...idea, event_type: "Coffee Connection" })).toHaveProperty("errors.event_type");
    for (const f of ["business", "place", "guests"] as const) expect(checkEventRequest({ ...offer, [f]: "x".repeat(EVENT_LIMITS[f] + 1) })).toHaveProperty(`errors.${f}`);
    expect(checkEventRequest({ ...idea, business: "Diaz Café" })).toEqual({ errors: { form: NOT_FROM_THE_FORM } });
    expect(checkEventRequest({ ...idea, status: "archived" })).toEqual({ errors: { form: NOT_FROM_THE_FORM } });
    for (const kind of [undefined, "contact", "partnership"]) expect(checkEventRequest({ ...idea, kind })).toEqual({ errors: { form: NOT_FROM_THE_FORM } });
  });
});

describe("POST /api/event-requests", () => {
  it("stores an idea for the Inbox, alerts the admins by email and bell, and confirms to her without her answers", async () => {
    expect((await send("192.0.2.40", idea)).status).toBe(204);
    expect(inbox()).toMatchObject([{ kind: "event_proposal", name: "Rosa Diaz", constellation: "North Brooklyn", event_type: "Workshop", business: null, place: null, guests: null, message: "A pottery evening.", status: "new" }]);
    expect(db.prepare("select kind, link from notifications").all().map((r) => ({ ...r }))).toEqual([{ kind: "admin.event_proposal", link: "/admin/inbox" }]);
    await runOutbox(db);
    const admin = sent.mails.find((m) => m.to === "admin@x.test")!;
    expect(admin.subject).toBe("Event idea: Workshop — Rosa Diaz");
    expect(admin.text).toContain("From: Rosa Diaz <rosa@x.test>\nConstellation: North Brooklyn\nType of event: Workshop\n\nA pottery evening.\n\nReply to rosa@x.test");
    expect(admin.look).toEqual({ kind: "admin.event_proposal", constellation: "nb" });
    const hers = sent.mails.find((m) => m.to === "rosa@x.test")!;
    expect(hers.subject).toBe("We got your event idea");
    expect(hers.text).toContain("Hi Rosa,");
    expect(hers.text).not.toMatch(/pottery|\/admin/);
  });

  it("stores an offer to host, whose last question may be left blank", async () => {
    expect((await send("192.0.2.41", offer)).status).toBe(204);
    const [row] = inbox();
    expect(row).toMatchObject({ kind: "event_host", business: "Diaz Café", place: "Greenpoint", guests: "about 25", message: "" });
    expect(inboxText(row!)).toBe("Constellation: North Brooklyn\nVenue or business: Diaz Café\nAddress or neighborhood: Greenpoint\nHow many guests fit: about 25\nWould like to host: Happy hour");
    await runOutbox(db);
    expect(sent.mails.map((m) => [m.to, m.subject]).sort()).toEqual([
      ["admin@x.test", "Offer to host: Happy hour at Diaz Café — Rosa Diaz"], ["rosa@x.test", "We got your offer to host"],
    ]);
  });

  it("thanks a bot and refuses a bad request, storing and sending nothing", async () => {
    expect((await send("192.0.2.42", { ...idea, honeypot: "x" })).status).toBe(204);
    const bad = await send("192.0.2.42", { ...idea, consent: false });
    expect([bad.status, (await bad.json()).error]).toEqual([400, "Please tick the box so we can hold your details to reply."]);
    expect((await send("192.0.2.42", { ...idea, kind: "contact", topic: "Press" })).status).toBe(400);
    expect(inbox()).toEqual([]);
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
  });

  it("refuses a body over 16 KB, and more than 5 per client in 10 minutes, the two forms together", async () => {
    expect((await send("192.0.2.43", { ...idea, message: "x".repeat(17 * 1024) })).status).toBe(413);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await send("192.0.2.44", i % 2 ? idea : offer)).status);
    expect(statuses).toEqual([204, 204, 204, 204, 204, 429]);
  });
});
