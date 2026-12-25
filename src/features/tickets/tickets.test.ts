// Tickets sold online (SYE-79): the price the server picks, Checkout opened in payment mode for it, the seats still in
// someone's checkout counted against Cal's, the seat written only after Stripe's signed event, and a ticket that can't
// become a seat refunded in full. Against the Stripe stand-in (e2e/fake-stripe.ts); Cal's two calls are stubbed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import { CalError, type RawEvent } from "@/features/cal/cal.server";
import { setAccess } from "@/features/cal/event-settings.server";
import { replayHeldEvents, stripeWebhook } from "@/features/billing/webhook.server";
import { createRefund } from "@/server/stripe.server";
import { CHECKOUT_MS, EXPIRY_MARGIN_MS, REFUND_CHECK_FOR_MS, REFUND_CHECK_MS, TICKET_MAX_TRIES, TICKET_RETRY_MS, adminRefundTicket, adminTickets, openTicketCheckout, runTicketWork, ticketPrice, ticketStatus } from "./tickets.server";
import { closeMemberPages, closeTicketPages, expireTicketCheckouts, refundEventTickets } from "./queue.server";
import { HOLDS_PER_EVENT, checkoutRequest } from "./routes.server";

const fresh = vi.hoisted(() => ({ event: null as unknown, answer: null as string | null, read: () => {} }));
vi.mock("@/features/cal/cal.server", async (orig) => ({
  ...(await orig<object>()),
  ticketEvent: vi.fn(async () => { fresh.read(); return fresh.event; }),
  rsvpAnswer: vi.fn(async () => fresh.answer),
}));

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const ROSA = "00000000-0000-4000-8000-000000000001";
const GUESTY = "00000000-0000-4000-8000-000000000002";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T12:00:00Z");
const rosa = { id: ROSA, email: "rosa@x.test" };

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let clock: number;

const event = (over: Partial<RawEvent> = {}): RawEvent => ({
  uid: "panel", slug: "money-panel", title: "Money panel", description: null, category: null, coverImageUrl: null,
  startTime: "2026-12-20T23:00:00Z", endTime: "2026-12-21T01:00:00Z", timeZone: "America/New_York", location: "The Library",
  capacity: 20, status: "SCHEDULED", host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: 20, attendees: [], ...over,
});
const one = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const tickets = () => db.prepare("select id, kind, cents, status, email, refund_reason from event_tickets order by rowid").all().map((r) => ({ ...r }));
const outbox = () => db.prepare("select recipient, subject, body from outbox order by id").all() as { recipient: string; subject: string; body: string }[];
const audit = () => (db.prepare("select kind from audit_log where kind like 'ticket.%' order by id").all() as { kind: string }[]).map((r) => r.kind);

beforeEach(async () => {
  clock = NOW;
  // The checkout asks Stripe for its 30 minutes from the later of its own clock and the wall clock, so the wall clock is held at NOW too.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  fake = await startFakeStripe({ now: () => clock });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  db = openDb(":memory:");
  for (const [id, email, tier] of [[ROSA, "rosa@x.test", "member"], [GUESTY, "gina@x.test", "guest"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, id === ROSA ? "Rosa Diaz" : "Gina", email, AT, AT);
    db.prepare("update profiles set status = 'approved', tier = ? where id = ?").run(tier, id);
  }
  setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500, online: true });
  fresh.event = event();
  fresh.answer = null;
  fresh.read = () => {};
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await fake.stop();
});

/** Posts Stripe's events as Stripe does, signed. */
async function deliver() {
  for (const e of fake.events.splice(0)) {
    const body = JSON.stringify(e);
    const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
      method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(clock / 1000)) },
    }), env, clock);
    expect(res.status).toBe(200);
  }
}
const buy = (actor: { id: string; email: string } | null = null, input: object = { name: "Vera Visitor", email: "Vera@X.test" }) => openTicketCheckout(db, actor, "panel", input, env, clock);
const sessionOf = (ticket: string) => one<{ checkout_session_id: string }>("select checkout_session_id from event_tickets where id = ?", ticket).checkout_session_id;
const seat = vi.fn(async (..._args: unknown[]) => fresh.event as RawEvent);
const work = () => runTicketWork(db, { seat, env }, () => clock);
function admin() {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`).run(AT, AT);
  db.prepare("insert into user_roles (user_id, role) values ('adm', 'admin')").run();
}

describe("the price", () => {
  it("is the member price for an approved member of a paid tier, and the guest price for anyone else", () => {
    expect(ticketPrice(db, "panel", rosa)).toEqual({ kind: "member", cents: 3000 });
    expect(ticketPrice(db, "panel", { id: GUESTY, email: "gina@x.test" })).toEqual({ kind: "guest", cents: 4500 });
    expect(ticketPrice(db, "panel", null)).toEqual({ kind: "guest", cents: 4500 });
    db.prepare("update profiles set status = 'pending' where id = ?").run(ROSA);
    expect(ticketPrice(db, "panel", rosa)).toEqual({ kind: "guest", cents: 4500 });
  });

  it("sells nothing on an event that isn't sold online, and no guest ticket where there is no guest price", async () => {
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: null, memberCents: 3000, online: true });
    expect(ticketPrice(db, "panel", null)).toBeNull();
    await expect(buy()).rejects.toMatchObject({ status: 409, code: "NOT_ON_SALE", message: "Tickets to this event are for members." });
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$30", guestPrice: "$45", memberCents: 3000, guestCents: 4500 });
    await expect(buy(rosa)).rejects.toMatchObject({ status: 409, code: "NOT_ON_SALE" });
    expect(tickets()).toEqual([]);
  });
});

describe("Get tickets", () => {
  it("opens Stripe's Checkout in payment mode at the server's price, card only, for 30 minutes, and charges nothing yet", async () => {
    const { url, ticket } = await buy(rosa, { name: "Someone Else", email: "else@x.test" });
    const session = fake.objects.get(sessionOf(ticket))!;
    expect(url).toBe(session.url);
    expect(session).toMatchObject({ mode: "payment", amount_total: 3000, currency: "usd", customer_email: "rosa@x.test", payment_status: "unpaid", metadata: { ticket, event: "panel" } });
    expect(session.expires_at).toBe(Math.ceil((NOW + CHECKOUT_MS + EXPIRY_MARGIN_MS) / 1000));
    expect(session.success_url).toBe(`https://club.test/events/money-panel?ticket=${ticket}`);
    expect(tickets()).toEqual([{ id: ticket, kind: "member", cents: 3000, status: "open", email: "rosa@x.test", refund_reason: null }]);
    expect(ticketStatus(db, ticket)).toBe("confirming");
  });

  it("is off while payments are off, and asks a visitor for her name and address", async () => {
    await expect(openTicketCheckout(db, null, "panel", {}, { ...env, PAYMENTS_ENABLED: "" }, clock)).rejects.toMatchObject({ status: 404 });
    await expect(buy(null, { email: "v@x.test" })).rejects.toMatchObject({ status: 400, message: "Please give your name." });
    await expect(buy(null, { name: "V", email: "not an address" })).rejects.toMatchObject({ status: 400 });
    expect(tickets()).toEqual([]);
  });

  it("gives the same page back while hers is open, and refuses a second ticket once she has one", async () => {
    const first = await buy();
    expect(await buy(null, { name: "Vera", email: "vera@x.test" })).toEqual(first);
    fake.complete(sessionOf(first.ticket));
    await deliver();
    await expect(buy()).rejects.toMatchObject({ status: 409, code: "TICKET_EXISTS" });
  });

  it("opens a new page at the new price when the price changed while hers was open, and closes the old one", async () => {
    const first = await buy(rosa);
    const old = sessionOf(first.ticket);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: "$20", guestPrice: "$45", memberCents: 2000, guestCents: 4500, online: true });
    const second = await buy(rosa);
    expect(second.ticket).not.toBe(first.ticket);
    expect(tickets().map((t) => [t.cents, t.status])).toEqual([[3000, "expired"], [2000, "open"]]);
    expect(fake.objects.get(old)).toMatchObject({ status: "expired" });
    expect(await buy(rosa)).toEqual(second);
  });

  it("closes a signed-in buyer's old page when a members' price is taken off meanwhile, and sells at the new one", async () => {
    const first = await buy(rosa);
    setAccess(db, "panel", { kind: "ticketed", memberPrice: null, guestPrice: "$45", guestCents: 4500, online: true });
    const second = await buy(rosa);
    expect(second.ticket).not.toBe(first.ticket);
    expect(tickets().map((t) => [t.cents, t.status])).toEqual([[3000, "expired"], [4500, "open"]]);
    expect(fake.objects.get(sessionOf(first.ticket))).toMatchObject({ status: "expired" });
  });

  it("counts the tickets still in someone's checkout against Cal's spots, until their 30 minutes are up", async () => {
    fresh.event = event({ spotsLeft: 1 });
    await buy();
    await expect(buy(null, { name: "Wanda", email: "wanda@x.test" })).rejects.toMatchObject({ status: 409, code: "IN_CHECKOUT" });
    clock += CHECKOUT_MS + EXPIRY_MARGIN_MS;
    await buy(null, { name: "Wanda", email: "wanda@x.test" });
    expect(tickets().map((t) => t.status)).toEqual(["expired", "open"]);
    fresh.event = event({ spotsLeft: 0 });
    await expect(buy(null, { name: "Xena", email: "xena@x.test" })).rejects.toMatchObject({ status: 409, code: "EVENT_FULL" });
  });

  it("counts a paid ticket still waiting for its Cal seat against the spots too", async () => {
    fresh.event = event({ spotsLeft: 1 });
    const { ticket } = await buy();
    fake.complete(sessionOf(ticket));
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "paid" });
    await expect(buy(null, { name: "Wanda", email: "wanda@x.test" })).rejects.toMatchObject({ status: 409, code: "IN_CHECKOUT" });
  });

  it("asks Stripe for its 30 minutes from when the request leaves, after a slow read of the event", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(clock);
      fresh.read = () => { clock += 2_500; vi.setSystemTime(clock); };
      const { ticket } = await buy();
      expect(fake.objects.get(sessionOf(ticket))!.expires_at).toBe(Math.ceil((clock + CHECKOUT_MS + EXPIRY_MARGIN_MS) / 1000));
      expect(one<{ expires_at: number }>("select expires_at from event_tickets where id = ?", ticket).expires_at).toBe(Math.ceil((clock + CHECKOUT_MS + EXPIRY_MARGIN_MS) / 1000) * 1000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a signed-in buyer a second ticket even once the 30-day sweep has cleared her first one's address", async () => {
    const { ticket } = await buy(rosa);
    fake.complete(sessionOf(ticket));
    await deliver();
    db.prepare("update event_tickets set email = null, name = null").run();
    await expect(buy(rosa)).rejects.toMatchObject({ status: 409, code: "TICKET_EXISTS" });
  });

  it("gives an open page back only to the buyer who opened it, never to someone who types her address", async () => {
    const mine = await buy(rosa);
    await expect(buy(null, { name: "Not Rosa", email: "rosa@x.test" })).rejects.toMatchObject({ status: 409, code: "IN_CHECKOUT" });
    expect(await buy(rosa)).toEqual(mine);
  });

  it("won't sell a visitor a ticket over an answer her address already has on the event; a member buys as herself", async () => {
    fresh.answer = "NOT_GOING";
    await expect(buy()).rejects.toMatchObject({ status: 409, code: "RSVP_EXISTS" });
    expect(tickets()).toEqual([]);
    await buy(rosa);
    expect(tickets()).toHaveLength(1);
  });

  it("sells a visitor a ticket again after hers was refunded, whose seat the site turned to Can't go", async () => {
    const { ticket } = await buy();
    db.prepare("update event_tickets set status = 'refunded' where id = ?").run(ticket);
    fresh.answer = "MAYBE";
    await expect(buy()).rejects.toMatchObject({ code: "RSVP_EXISTS" });
    fresh.answer = "NOT_GOING";
    const again = await buy();
    expect(again.ticket).not.toBe(ticket);
    fake.complete(sessionOf(again.ticket));
    await deliver();
    await work();
    // Her Can't go may be written over this once: `typed` is off.
    expect(seat).toHaveBeenCalledWith(db, "panel", { name: "Vera Visitor", email: "vera@x.test" }, true, false);
  });

  it("leaves no ticket holding a seat when Stripe can't open the page", async () => {
    fake.failNext(500);
    await expect(buy()).rejects.toMatchObject({ status: 503 });
    expect(tickets().map((t) => t.status)).toEqual(["expired"]);
    await buy();
  });

  it("lets one client hold at most HOLDS_PER_EVENT seats of an event in checkout, whatever addresses she types", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: clock });
    const post = (ip: string, email: string, uid = "panel") => {
      const body = JSON.stringify({ name: "Vera Visitor", email });
      return checkoutRequest(db, null, new Request(`https://club.test/api/tickets/${uid}/checkout`, {
        method: "POST", body, headers: { "content-type": "application/json", "content-length": String(body.length), "cf-connecting-ip": ip },
      }), uid);
    };
    const signedIn = (ip: string) => checkoutRequest(db, rosa, new Request("https://club.test/api/tickets/panel/checkout", {
      method: "POST", body: "{}", headers: { "content-type": "application/json", "content-length": "2", "cf-connecting-ip": ip },
    }), "panel");
    expect((await signedIn("203.0.113.7")).status).toBe(200);
    // Her own page, given back again, holds no new seat and counts nothing.
    for (let i = 0; i < 4; i++) expect((await signedIn("203.0.113.7")).status).toBe(200);
    for (let i = 1; i < HOLDS_PER_EVENT; i++) expect((await post("203.0.113.7", `v${i}@x.test`)).status).toBe(200);
    const refused = await post("203.0.113.7", "another@x.test");
    expect(refused.status).toBe(429);
    expect(tickets()).toHaveLength(HOLDS_PER_EVENT);
    expect((await post("203.0.113.8", "another@x.test")).status).toBe(200);
    expect((await post("203.0.113.9", "x@x.test", "../panel")).status).toBe(404);
    vi.useRealTimers();
  });
});

describe("a page that opens nothing", () => {
  it("gives a client's hold back when Stripe can't open the page, so failures never use up her tries", async () => {
    const post = (email: string) => {
      const body = JSON.stringify({ name: "Vera Visitor", email });
      return checkoutRequest(db, null, new Request("https://club.test/api/tickets/panel/checkout", {
        method: "POST", body, headers: { "content-type": "application/json", "content-length": String(body.length), "cf-connecting-ip": "203.0.113.77" },
      }), "panel");
    };
    for (let i = 0; i < HOLDS_PER_EVENT + 1; i++) {
      fake.failNext(500);
      expect((await post(`v${i}@x.test`)).status).toBe(503);
    }
    expect((await post("vera@x.test")).status).toBe(200);
  });

  it("sells under the name she gives the second time, on the page she already has", async () => {
    await buy(null, { name: "Wnada", email: "wanda@x.test" }).catch(() => undefined);
    const held = one<{ name: string }>("select name from event_tickets where email = 'wanda@x.test'");
    expect(held.name).toBe("Wnada");
    await buy(rosa);
    db.prepare("update event_tickets set name = 'Old Name' where user_id = ?").run(ROSA);
    await buy(rosa);
    expect(one<{ name: string }>("select name from event_tickets where user_id = ?", ROSA).name).toBe("Rosa Diaz");
  });
});

describe("paying", () => {
  it("marks it paid only from Stripe's signed event, once, and an expired page frees its seat", async () => {
    const { ticket } = await buy();
    expect(ticketStatus(db, ticket)).toBe("confirming");
    fake.complete(sessionOf(ticket));
    const [paid] = fake.events;
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "paid" });
    expect(audit()).toEqual(["ticket.paid"]);
    fake.events.push(paid);
    await deliver();
    expect(audit()).toEqual(["ticket.paid"]);

    const other = await buy(null, { name: "Wanda", email: "wanda@x.test" });
    fake.expire(sessionOf(other.ticket));
    await deliver();
    expect(tickets().map((t) => t.status)).toEqual(["paid", "expired"]);
  });

  it("doesn't take a paid session whose amount isn't the ticket's, but logs it and tells the admins; a declined card leaves it open", async () => {
    admin();
    const { ticket } = await buy();
    fake.complete(sessionOf(ticket), { declined: true });
    expect(fake.events).toEqual([]);
    fake.objects.get(sessionOf(ticket))!.amount_total = 100;
    fake.complete(sessionOf(ticket));
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "open" });
    expect(audit()).toEqual(["ticket.unmatched"]);
    expect(outbox()).toEqual([expect.objectContaining({ recipient: "ada@x.test", subject: "A ticket payment didn't match its ticket" })]);
    expect(outbox()[0]!.body).toContain(ticket);
    expect(outbox()[0]!.body).not.toContain("vera@x.test");
  });

  it("marks its Checkout as the club's, with the club on her card statement, and says nothing of another business's (TWCN-18)", async () => {
    admin();
    const { ticket } = await buy();
    expect(fake.objects.get(sessionOf(ticket))).toMatchObject({ metadata: { twc: "club", ticket }, intent_metadata: { twc: "club", ticket }, statement_descriptor_suffix: "TWC CLUB" });
    const foreign = { id: "cs_other", object: "checkout.session", mode: "payment", payment_status: "paid", payment_intent: "pi_other", amount_total: 999, metadata: { ticket: "x".repeat(16) } };
    fake.events.push({ id: "evt_other_paid", type: "checkout.session.completed", created: Math.floor(clock / 1000), data: { object: foreign } });
    await deliver();
    expect(audit()).toEqual([]);
    expect(outbox()).toEqual([]);
    // Marked as the club's with no ticket here (a restore from before it was opened): the admins are told.
    const orphan = { ...foreign, id: "cs_orphan", payment_intent: "pi_orphan", metadata: { twc: "club", ticket: "y".repeat(16) } };
    fake.events.push({ id: "evt_orphan_paid", type: "checkout.session.completed", created: Math.floor(clock / 1000), data: { object: orphan } });
    await deliver();
    expect(audit()).toEqual(["ticket.unmatched"]);
    expect(outbox()).toEqual([expect.objectContaining({ recipient: "ada@x.test", subject: "A ticket payment didn't match its ticket" })]);
  });

  it("takes a late payment as her ticket when the page she opened after it has run out, before Stripe says so", async () => {
    const first = await buy();
    clock += CHECKOUT_MS + EXPIRY_MARGIN_MS;
    const second = await buy();
    clock += CHECKOUT_MS + EXPIRY_MARGIN_MS;
    fake.complete(sessionOf(first.ticket));
    await deliver();
    expect(tickets()).toEqual([
      expect.objectContaining({ id: first.ticket, status: "paid", refund_reason: null }),
      expect.objectContaining({ id: second.ticket, status: "expired" }),
    ]);
  });

  it("refunds a payment that lands after its page expired and she opened another, and keeps the other", async () => {
    const first = await buy();
    clock += CHECKOUT_MS + EXPIRY_MARGIN_MS;
    const second = await buy();
    expect(tickets().map((t) => t.status)).toEqual(["expired", "open"]);
    fake.complete(sessionOf(first.ticket));
    await deliver();
    expect(tickets()).toEqual([
      expect.objectContaining({ id: first.ticket, status: "refunding", refund_reason: "duplicate" }),
      expect.objectContaining({ id: second.ticket, status: "open" }),
    ]);
    expect(audit()).toEqual(["ticket.paid", "ticket.duplicate"]);
    await work();
    expect(seat).not.toHaveBeenCalled();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().at(-1)!.body).toContain("you had already paid for this event on another payment page");
    fake.complete(sessionOf(second.ticket));
    await deliver();
    expect(tickets()[1]).toMatchObject({ status: "paid" });
  });
});

describe("the seat", () => {
  async function paid(actor: { id: string; email: string } | null = null) {
    const { ticket } = await buy(actor);
    fake.complete(sessionOf(ticket));
    await deliver();
    return ticket;
  }

  it("writes her Cal answer Going after payment, and tells her, a guest with her link to change it", async () => {
    const ticket = await paid();
    await work();
    expect(seat).toHaveBeenCalledWith(db, "panel", { name: "Vera Visitor", email: "vera@x.test" }, true, true);
    expect(tickets()[0]).toMatchObject({ status: "seated" });
    expect(ticketStatus(db, ticket)).toBe("confirmed");
    const [mail] = outbox();
    expect(mail).toMatchObject({ recipient: "vera@x.test", subject: "Your ticket: Money panel" });
    expect(mail.body).toContain("Paid: $45, a guest ticket.");
    expect(mail.body).not.toMatch(/4242|card number|cvc/i);
    expect(audit()).toEqual(["ticket.paid", "ticket.seated"]);
    await work();
    expect(seat).toHaveBeenCalledTimes(1);
  });

  it("refunds in full, and says why, when Cal answers that the event filled up meanwhile", async () => {
    seat.mockRejectedValueOnce(new CalError("This event is full.", 409, "EVENT_FULL"));
    const ticket = await paid(rosa);
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "event_full" });
    expect(ticketStatus(db, ticket)).toBe("refunding");
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(ticketStatus(db, ticket)).toBe("refunded");
    const intent = fake.objects.get(one<{ payment_intent_id: string }>("select payment_intent_id from event_tickets").payment_intent_id)!;
    expect(intent.amount_refunded).toBe(3000);
    expect(outbox().at(-1)).toMatchObject({ recipient: "rosa@x.test", subject: "Your ticket was refunded" });
    expect(outbox().at(-1)!.body).toContain("We refunded your $30 ticket in full: the event filled up while you were paying.");
    expect(audit()).toEqual(["ticket.paid", "ticket.seat_failed", "ticket.refunded"]);
  });

  it("tries Cal again with backoff when it can't be reached, and refunds after the last try", async () => {
    seat.mockRejectedValue(new CalError("The calendar is unavailable.", 503, "UNAVAILABLE"));
    await paid();
    for (let i = 0; i < TICKET_MAX_TRIES - 1; i++) {
      await work();
      expect(tickets()[0]).toMatchObject({ status: "paid" });
      await work();
      expect(seat).toHaveBeenCalledTimes(i + 1);
      clock += TICKET_RETRY_MS[Math.min(i, TICKET_RETRY_MS.length - 1)];
    }
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "seat_failed" });
    seat.mockReset();
  });

  it("keeps trying, and tells the admins once, when Cal refuses the club's key, and refunds only after the last try", async () => {
    admin();
    seat.mockRejectedValue(new CalError("The calendar refused that request.", 403, "FORBIDDEN"));
    await paid();
    await paid(rosa);
    await work();
    expect(tickets().map((t) => t.status)).toEqual(["paid", "paid"]);
    expect(outbox().filter((m) => m.recipient === "ada@x.test").map((m) => m.subject)).toEqual(["Cal refused a paid ticket's RSVP"]);
    for (let i = 1; i < TICKET_MAX_TRIES; i++) {
      clock += TICKET_RETRY_MS[Math.min(i - 1, TICKET_RETRY_MS.length - 1)];
      await work();
    }
    expect(tickets().map((t) => [t.status, t.refund_reason])).toEqual([["refunding", "seat_failed"], ["refunding", "seat_failed"]]);
    expect(outbox().filter((m) => m.recipient === "ada@x.test")).toHaveLength(1);
    seat.mockReset();
  });

  it("treats a signed-in Guest-tier buyer's address as her own: guest price and link, but never the typed-address guard", async () => {
    await paid({ id: GUESTY, email: "gina@x.test" });
    await work();
    expect(seat).toHaveBeenCalledWith(db, "panel", { name: "Gina", email: "gina@x.test" }, true, false);
    expect(tickets()[0]).toMatchObject({ kind: "guest", status: "seated" });
  });

  it("sends nothing to an address erased while Cal was writing her seat", async () => {
    await paid();
    seat.mockImplementationOnce(async () => {
      db.prepare("update event_tickets set email = null, name = null").run();
      return fresh.event as RawEvent;
    });
    await work();
    expect(tickets()[0]).toMatchObject({ status: "seated", email: null });
    expect(outbox()).toEqual([]);
  });

  it("refunds a guest whose typed address already had another answer by the time she paid", async () => {
    seat.mockRejectedValueOnce(new CalError("This address has already answered for this event.", 409, "RSVP_TAKEN"));
    await paid();
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "seat_failed" });
  });

  it("calls a refund done only when Stripe says it succeeded, reading a pending one again by its id", async () => {
    fake.refundsPending(true);
    seat.mockRejectedValueOnce(new CalError("This event is full.", 409, "EVENT_FULL"));
    await paid();
    await work();
    await work();
    const pending = one<{ status: string; refund_id: string }>("select status, refund_id from event_tickets");
    expect(pending.status).toBe("refunding");
    expect(fake.objects.get(pending.refund_id)).toMatchObject({ status: "pending" });
    expect(outbox()).toEqual([]);
    clock += REFUND_CHECK_MS;
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunding" });
    fake.objects.get(pending.refund_id)!.status = "succeeded";
    clock += REFUND_CHECK_MS;
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().at(-1)).toMatchObject({ subject: "Your ticket was refunded" });
    const intent = fake.objects.get(one<{ payment_intent_id: string }>("select payment_intent_id from event_tickets").payment_intent_id)!;
    expect(intent.amount_refunded).toBe(4500);
  });

  it("tells the admins when a pending refund fails, or is still pending after 46 days (TIX-4: past Stripe's own 45)", async () => {
    admin();
    fake.refundsPending(true);
    seat.mockRejectedValue(new CalError("This event is full.", 409, "EVENT_FULL"));
    await paid();
    await paid(rosa);
    await work();
    await work();
    const [a, b] = db.prepare("select refund_id from event_tickets order by rowid").all() as { refund_id: string }[];
    fake.objects.get(a!.refund_id)!.status = "failed";
    clock += REFUND_CHECK_FOR_MS;
    await work();
    expect(tickets().map((x) => x.status)).toEqual(["refund_failed", "refund_failed"]);
    expect(tickets().map((x) => ticketStatus(db, x.id as string))).toEqual(["refunding", "refunding"]);
    expect(b!.refund_id).toBeTruthy();
    expect(outbox().filter((m) => m.recipient === "ada@x.test").map((m) => m.subject)).toEqual(["A ticket refund didn't go through", "A ticket refund didn't go through"]);
    expect(outbox().some((m) => m.subject === "Your ticket was refunded")).toBe(false);
    seat.mockReset();
  });

  it("tells the admins, and keeps the ticket, when Stripe refuses the refund", async () => {
    admin();
    seat.mockRejectedValueOnce(new CalError("This event has been cancelled or has ended.", 400, "BAD_REQUEST"));
    await paid();
    await work();
    fake.failNext(400, "invalid_request_error");
    await work();
    expect(tickets()[0]).toMatchObject({ status: "refund_failed", refund_reason: "seat_failed" });
    expect(outbox().map((m) => m.recipient)).toContain("ada@x.test");
    expect(audit()).toEqual(["ticket.paid", "ticket.seat_failed", "ticket.refund_failed"]);
  });
});

describe("refunds after the seat (slice T3)", () => {
  const release = vi.fn(async (_db: DB, _event: string, _email: string) => {});
  const released = () => release.mock.calls.map((c) => c.slice(1));
  const run = () => runTicketWork(db, { seat, release, env }, () => clock);
  const intentOf = () => one<{ payment_intent_id: string }>("select payment_intent_id from event_tickets").payment_intent_id;
  const as = (id: string) => ({ db, actor: { id, email: `${id}@x.test` } }) as unknown as Parameters<typeof adminRefundTicket>[0];
  async function seated(actor: { id: string; email: string } | null = rosa) {
    const { ticket } = await buy(actor);
    fake.complete(sessionOf(ticket));
    await deliver();
    await run();
    return ticket;
  }
  /** A refund made in Stripe's dashboard, as Stripe tells of it. */
  async function dashboardRefund(amount: number, intent = intentOf()) {
    const made = await createRefund({ paymentIntent: intent, amount }, `dashboard-${amount}-${clock}`, { env });
    if (!made.ok) throw new Error(made.code);
    return made.data;
  }
  beforeEach(() => {
    release.mockReset().mockResolvedValue(undefined);
    seat.mockReset().mockImplementation(async () => fresh.event as RawEvent);
  });

  it("takes a full refund made in Stripe's dashboard: refunded, she is told, and her seat is given back once", async () => {
    const ticket = await seated();
    await dashboardRefund(3000);
    await deliver();
    // Stripe's charge total is only word of a refund: the worker reads the refund itself before anything follows.
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    expect(outbox().some((m) => m.subject === "Your ticket was refunded")).toBe(false);
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
    expect(ticketStatus(db, ticket)).toBe("refunded");
    expect(outbox().at(-1)).toMatchObject({ recipient: "rosa@x.test", subject: "Your ticket was refunded" });
    expect(outbox().at(-1)!.body).toContain("We refunded your $30 ticket in full: the club refunded it.");
    await run();
    await run();
    expect(released()).toEqual([["panel", "rosa@x.test"]]);
    expect(audit()).toEqual(["ticket.paid", "ticket.seated", "ticket.refund_queued", "ticket.refunded"]);
  });

  it("checks a ticket again when the admins replace a dashboard refund that couldn't be confirmed, with the same total", async () => {
    admin();
    await seated();
    fake.refundsPending(true);
    const first = await dashboardRefund(3000);
    await deliver();
    await runTicketWork(db, { seat, release, env, listRefunds: async () => ({ ok: false, code: "auth", status: 401 }) }, () => clock);
    expect(tickets()[0]).toMatchObject({ status: "refund_failed" });
    // Stripe's pending refund failed; the admins refund it again in the dashboard, and Stripe reports $30 again.
    fake.objects.get(first.id)!.status = "failed";
    fake.objects.get(intentOf())!.amount_refunded = 0;
    fake.refundsPending(false);
    clock += 60_000;
    await dashboardRefund(3000);
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().at(-1)).toMatchObject({ recipient: "rosa@x.test", subject: "Your ticket was refunded" });
    await run();
    expect(released()).toEqual([["panel", "rosa@x.test"]]);
  });

  it("waits on a dashboard refund Stripe has pending, and leaves the ticket to the admins when it fails", async () => {
    admin();
    const ticket = await seated();
    fake.refundsPending(true);
    const made = await dashboardRefund(3000);
    await deliver();
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    expect(release).not.toHaveBeenCalled();
    fake.objects.get(made.id)!.status = "failed";
    clock += REFUND_CHECK_MS;
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refund_failed" });
    // Nothing came back to her, so her ticket and seat stand.
    expect(ticketStatus(db, ticket)).toBe("confirmed");
    expect(release).not.toHaveBeenCalled();
    expect(outbox().some((m) => m.subject === "Your ticket was refunded")).toBe(false);
    expect(outbox().filter((m) => m.recipient === "ada@x.test").map((m) => m.subject)).toEqual(["A ticket refund didn't go through"]);
  });

  it("gives back a seat only after a seat being written as the dashboard refund lands, never before it", async () => {
    const { ticket } = await buy(rosa);
    fake.complete(sessionOf(ticket));
    await deliver();
    seat.mockImplementationOnce(async () => {
      await dashboardRefund(3000);
      await deliver();
      await run();
      expect(release).not.toHaveBeenCalled();
      return fresh.event as RawEvent;
    });
    await run();
    expect(release).not.toHaveBeenCalled();
    // Her seat is written by then, so the lease is given up at once: no waiting it out (one pass reads the refund).
    await run();
    await run();
    expect(released()).toEqual([["panel", "rosa@x.test"]]);
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
  });

  it("never takes Stripe's word on a charge for the worker's own refund still pending, even with its answer lost", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    fake.refundsPending(true);
    const lost: typeof createRefund = async (...args) => {
      await createRefund(...args);
      return { ok: false, code: "timeout", status: 0 };
    };
    await runTicketWork(db, { seat, release, refund: lost, env }, () => clock);
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refunding" });
    clock += TICKET_RETRY_MS[0];
    await run();
    // Asked again under the same key, Stripe gives back the same refund, still pending: the ticket waits on it.
    expect(tickets()[0]).toMatchObject({ status: "refunding" });
    expect(one<{ refund_id: string | null }>("select refund_id from event_tickets").refund_id).toBeTruthy();
    expect(release).not.toHaveBeenCalled();
    expect(outbox().some((m) => m.subject === "Your ticket was refunded")).toBe(false);
  });

  it("leaves her answer alone when a ticket she paid for after a refund holds it", async () => {
    await seated();
    await dashboardRefund(3000);
    await deliver();
    const { ticket } = await buy(rosa);
    fake.complete(sessionOf(ticket));
    await deliver();
    await run();
    expect(release).not.toHaveBeenCalled();
    expect(tickets().map((t) => t.status)).toEqual(["refunded", "seated"]);
    await run();
    expect(release).not.toHaveBeenCalled();
  });

  it("leaves a ticket partly refunded in the dashboard standing, logged, with her seat", async () => {
    await seated();
    await dashboardRefund(1000);
    await deliver();
    await run();
    expect(tickets()[0]).toMatchObject({ status: "seated" });
    expect(release).not.toHaveBeenCalled();
    expect(audit()).toEqual(["ticket.paid", "ticket.seated", "ticket.partly_refunded"]);
  });

  it("leaves Stripe's word on a refund the worker asked for to the worker: no second mail, and no seat to free", async () => {
    seat.mockRejectedValueOnce(new CalError("This event is full.", 409, "EVENT_FULL"));
    await seated();
    await run();
    await deliver();
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "event_full" });
    expect(outbox().filter((m) => m.subject === "Your ticket was refunded")).toHaveLength(1);
    expect(release).not.toHaveBeenCalled();
    expect(audit()).toEqual(["ticket.paid", "ticket.seat_failed", "ticket.refunded"]);
  });

  it("Refund ticket: an admin's, with a reason, refunds in full, gives her seat back and tells her", async () => {
    admin();
    const ticket = await seated();
    expect(() => adminRefundTicket(as(ROSA), { ticket, why: "host" })).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => adminRefundTicket(as("adm"), { ticket, why: "because" })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => adminRefundTicket(as("adm"), { ticket: "nope", why: "host" })).toThrow(expect.objectContaining({ status: 404 }));
    expect(adminTickets(as("adm"), { uid: "panel" })).toMatchObject([{ id: ticket, name: "Rosa Diaz", email: "rosa@x.test", cents: 3000, status: "seated" }]);
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "admin" });
    expect(() => adminRefundTicket(as("adm"), { ticket, why: "host" })).toThrow(expect.objectContaining({ status: 409 }));
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(fake.objects.get(intentOf())!.amount_refunded).toBe(3000);
    await run();
    expect(released()).toEqual([["panel", "rosa@x.test"]]);
    expect(outbox().at(-1)!.body).toContain("We refunded your $30 ticket in full: the club refunded it.");
    const queued = db.prepare("select actor_id, detail from audit_log where kind = 'ticket.refund_queued'").get() as { actor_id: string; detail: string };
    expect([queued.actor_id, JSON.parse(queued.detail)]).toEqual(["adm", { ticket, cents: 3000, reason: "admin", why: "host" }]);
    expect(() => adminTickets(as(ROSA), { uid: "panel" })).toThrow(expect.objectContaining({ status: 403 }));
  });

  it("takes a dashboard refund made while an admin's waited as done, when Stripe then refuses hers (TIX-2)", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await dashboardRefund(3000);
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "admin" });
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(fake.objects.get(intentOf())!.amount_refunded).toBe(3000);
    await run();
    expect(released()).toEqual([["panel", "rosa@x.test"]]);
    expect(outbox().filter((m) => m.subject === "Your ticket was refunded")).toHaveLength(1);
    expect(outbox().some((m) => m.subject === "A ticket refund didn't go through")).toBe(false);
    expect(audit()).not.toContain("ticket.refund_failed");
  });

  it("puts a refunded ticket back to the admins when Stripe's refund fails afterwards (TIX-3)", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await run();
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    const refund = one<{ refund_id: string }>("select refund_id from event_tickets").refund_id;
    // Marked as the club's, so a shared account's other business never sets off the club's alert.
    expect(fake.objects.get(refund)!.metadata).toEqual({ twc: "club" });
    fake.events.splice(0);
    fake.objects.get(refund)!.status = "failed";
    fake.events.push({ id: "evt_refund_failed", type: "refund.failed", created: Math.floor(clock / 1000), data: { object: { id: refund, object: "refund", status: "failed", amount: 3000, payment_intent: intentOf() } } });
    await deliver();
    expect(one("select status, refunded_cents, last_error from event_tickets")).toEqual({ status: "refund_failed", refunded_cents: 0, last_error: "refund-failed-later" });
    expect(outbox().filter((m) => m.subject === "A ticket refund didn't go through")).toEqual([expect.objectContaining({ recipient: "ada@x.test" })]);
    expect(outbox().at(-1)!.body).toContain(`(refund-failed-later)`);
    expect(audit().at(-1)).toBe("ticket.refund_failed");
    expect(ticketStatus(db, ticket)).not.toBe("refunded");
  });

  it("holds no place for a ticket whose dashboard refund was done, and her seat given back, before it failed", async () => {
    admin();
    const ticket = await seated();
    const made = await dashboardRefund(3000);
    await deliver();
    await run();
    await run();
    expect(released()).toHaveLength(1);
    refundFailed(made.id, 3000);
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refund_failed", refund_reason: "dashboard" });
    expect(ticketStatus(db, ticket)).toBe("refunding");
    // She can buy again, and that ticket's refund gives its own seat back.
    const { ticket: second } = await buy(rosa);
    fake.complete(sessionOf(second));
    await deliver();
    await run();
    expect(tickets()[1]).toMatchObject({ status: "seated" });
    adminRefundTicket(as("adm"), { ticket: second, why: "host" }, clock);
    await run();
    await run();
    expect(released()).toHaveLength(2);
    // The first one's money is still owed, so a cancel asks for it.
    expect(refundEventTickets(db, "panel", null, clock).queued).toEqual({ tickets: 1, cents: 3000 });
  });

  /** Stripe telling of a refund that failed after it was called done. */
  function refundFailed(refund: string, amount: number) {
    fake.objects.get(refund)!.status = "failed";
    fake.events.push({ id: `evt_failed_${refund}`, type: "refund.failed", created: Math.floor(clock / 1000), data: { object: { id: refund, object: "refund", status: "failed", amount, payment_intent: intentOf() } } });
  }

  it("takes a part refunded in the dashboard that failed back off the ticket, tells the admins, and refunds it all later", async () => {
    admin();
    const ticket = await seated();
    const part = await dashboardRefund(1000);
    await deliver();
    expect(one("select status, refunded_cents from event_tickets")).toEqual({ status: "seated", refunded_cents: 1000 });
    refundFailed(part.id, 1000);
    await deliver();
    expect(one("select status, refunded_cents from event_tickets")).toEqual({ status: "seated", refunded_cents: 0 });
    expect(outbox().at(-1)).toMatchObject({ recipient: "ada@x.test", subject: "A refund didn't go through after all", body: expect.stringContaining("A $10 refund (an event ticket) made in Stripe's dashboard has failed") });
    fake.objects.get(intentOf())!.amount_refunded = 0; // Stripe takes it back off the payment too
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await run();
    expect(one("select status, refunded_cents from event_tickets")).toEqual({ status: "refunded", refunded_cents: 3000 });
    expect(fake.objects.get(intentOf())!.amount_refunded).toBe(3000);
  });

  it("lets an admin refund a ticket whose dashboard refund failed", async () => {
    admin();
    const ticket = await seated();
    db.prepare("update event_tickets set status = 'refund_failed', refund_reason = 'dashboard'").run();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "admin" });
  });

  it("keeps a ticket refunded when its first refund fails after a replacement went through", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    const first = one<{ refund_id: string }>("select refund_id from event_tickets").refund_id;
    fake.objects.set("re_replacement", { id: "re_replacement", object: "refund", status: "succeeded", amount: 3000, payment_intent: intentOf() });
    fake.events.splice(0);
    refundFailed(first, 3000);
    await deliver();
    expect(one("select status, refunded_cents, last_error from event_tickets")).toEqual({ status: "refunded", refunded_cents: 3000, last_error: null });
    expect(outbox().some((m) => m.subject === "A ticket refund didn't go through")).toBe(false);
  });

  it("puts back the whole of a ticket refunded in two parts when both fail afterwards", async () => {
    admin();
    await seated();
    const parts = [await dashboardRefund(1000), await dashboardRefund(2000)];
    await deliver();
    await run();
    expect(one("select status, refunded_cents from event_tickets")).toEqual({ status: "refunded", refunded_cents: 3000 });
    fake.events.splice(0);
    refundFailed(parts[0].id, 1000);
    refundFailed(parts[1].id, 2000);
    await deliver();
    // Stripe's own refunds say none of the $30 went back, so an admin's refund asks for all of it.
    expect(one("select status, refunded_cents, last_error from event_tickets")).toEqual({ status: "refund_failed", refunded_cents: 0, last_error: "refund-failed-later" });
  });

  it("checks a pending replacement refund held with the first refund's failure while payments were off", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    const first = one<{ refund_id: string }>("select refund_id from event_tickets").refund_id;
    fake.events.splice(0);
    // Payments off: the first refund fails, then an admin replaces it in the Dashboard and Stripe has it pending.
    const off = { ...env, PAYMENTS_ENABLED: "" };
    refundFailed(first, 3000);
    fake.objects.get(intentOf())!.amount_refunded = 0;
    fake.refundsPending(true);
    const replacement = await dashboardRefund(3000);
    fake.refundsPending(false);
    const held = [...fake.events];
    for (const e of fake.events.splice(0)) {
      const body = JSON.stringify(e);
      const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
        method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(clock / 1000)) },
      }), off, clock);
      expect(res.status).toBe(200);
      clock += 1000;
    }
    fake.events.push(...held);
    expect(await replayHeldEvents(db, { env, now: () => clock })).toBe(true);
    expect(one("select status from event_tickets")).toEqual({ status: "refunding" });
    fake.objects.get(replacement.id)!.status = "succeeded";
    clock += REFUND_CHECK_MS;
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
  });

  it("only reads a pending dashboard refund again, never asks Stripe for another beside it", async () => {
    admin();
    const ticket = await seated();
    adminRefundTicket(as("adm"), { ticket, why: "host" }, clock);
    fake.refundsPending(true);
    const made = await dashboardRefund(3000);
    fake.refundsPending(false);
    await run();
    expect(one("select status, last_error from event_tickets")).toEqual({ status: "refunding", last_error: "refund-pending" });
    const asked = () => fake.requests.filter((r) => r.method === "POST" && r.path === "/v1/refunds").length;
    const before = asked();
    // The dashboard refund fails and Stripe gives the money back to the charge: the worker reads, and asks nothing.
    fake.objects.get(made.id)!.status = "failed";
    fake.objects.get(intentOf())!.amount_refunded = 0;
    clock += REFUND_CHECK_MS;
    await run();
    expect(asked()).toBe(before);
    expect(tickets()[0]).toMatchObject({ status: "refund_failed" });
  });

  it("tries Cal again to free a refunded ticket's seat, and tells the admins after the last try", async () => {
    admin();
    release.mockRejectedValue(new CalError("The calendar is unavailable.", 503, "UNAVAILABLE"));
    await seated();
    await dashboardRefund(3000);
    await deliver();
    await run();
    for (let i = 0; i < TICKET_MAX_TRIES; i++) {
      await run();
      clock += TICKET_RETRY_MS[Math.min(i, TICKET_RETRY_MS.length - 1)];
    }
    await run();
    expect(release).toHaveBeenCalledTimes(TICKET_MAX_TRIES);
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().filter((m) => m.recipient === "ada@x.test").map((m) => m.subject)).toEqual(["A refunded ticket still holds a seat"]);
    expect(audit()).toEqual(["ticket.paid", "ticket.seated", "ticket.refund_queued", "ticket.refunded", "ticket.release_failed"]);
  });

  it("refunds a cancelled event's tickets with no second mail and no seat to free; an open page holds nothing", async () => {
    await seated();
    await buy();
    refundEventTickets(db, "panel", null, clock);
    expect(tickets().map((t) => [t.status, t.refund_reason])).toEqual([["refunding", "event_cancelled"], ["expired", null]]);
    await run();
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().some((m) => m.subject === "Your ticket was refunded")).toBe(false);
    expect(release).not.toHaveBeenCalled();
  });

  it("asks for the money again when a dashboard refund had failed: she still held her ticket", async () => {
    await seated();
    fake.refundsPending(true);
    const made = await dashboardRefund(3000);
    await deliver();
    await run();
    fake.objects.get(made.id)!.status = "failed";
    clock += REFUND_CHECK_MS;
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refund_failed", refund_reason: "dashboard" });
    // Her ticket stands meanwhile: the return page says so, and she can't be sold a second one.
    expect(ticketStatus(db, tickets()[0]!.id)).toBe("confirmed");
    await expect(buy(rosa)).rejects.toMatchObject({ code: "TICKET_EXISTS" });
    const { told, queued } = refundEventTickets(db, "panel", null, clock);
    expect(told.get("rosa@x.test")).toEqual({ name: "Rosa Diaz", cents: 3000, price: 3000, tickets: 1 });
    expect(queued).toEqual({ tickets: 1, cents: 3000 });
    // Asked for afresh, not read off the dashboard's old refund.
    expect(one("select status, refund_reason, refund_id, refund_asked_at from event_tickets")).toEqual({ status: "refunding", refund_reason: "event_cancelled", refund_id: null, refund_asked_at: null });
  });

  it("refunds only what Stripe's dashboard left, after a partial refund, and says that amount in the cancel", async () => {
    await seated();
    await dashboardRefund(1000);
    await deliver();
    const { told } = refundEventTickets(db, "panel", null, clock);
    expect(told.get("rosa@x.test")).toEqual({ name: "Rosa Diaz", cents: 2000, price: 3000, tickets: 1 });
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "event_cancelled" });
    // The worker asked Stripe only for the $20 the dashboard left: $30 in all.
    expect(fake.objects.get(intentOf())!.amount_refunded).toBe(3000);
    expect(audit()).toEqual(["ticket.paid", "ticket.seated", "ticket.partly_refunded", "ticket.refund_queued", "ticket.refunded"]);
  });

  it("applies a dashboard refund Stripe tells of before the paid Checkout, and never seats that ticket", async () => {
    const { ticket } = await buy(rosa);
    fake.complete(sessionOf(ticket));
    const intent = String(fake.objects.get(sessionOf(ticket))!.payment_intent);
    await dashboardRefund(3000, intent);
    fake.events.unshift(fake.events.pop()!);
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    expect(db.prepare("select count(*) as n from stripe_refunds_seen").get()).toEqual({ n: 0 });
    await run();
    expect(tickets()[0]).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
    expect(seat).not.toHaveBeenCalled();
    expect(audit()).toEqual(["ticket.paid", "ticket.refund_queued", "ticket.refunded"]);
    // A membership payment's refund is kept for a while too, and changes no ticket.
    fake.events.push({ id: "evt_member", type: "charge.refunded", created: 1, data: { object: { id: "ch_m", object: "charge", payment_intent: "pi_member", amount_refunded: 900 } } });
    await deliver();
    expect(tickets()).toHaveLength(1);
  });

  it("refunds only the rest of a cancelled event's ticket when its partial refund was held ahead of its Checkout", async () => {
    const { ticket } = await buy(rosa);
    refundEventTickets(db, "panel", null, clock);
    // Payments off: she pays on the page still open, then an admin returns $10 in Stripe, which Stripe tells first.
    fake.complete(sessionOf(ticket));
    const intent = String(fake.objects.get(sessionOf(ticket))!.payment_intent);
    await dashboardRefund(1000, intent);
    fake.events.unshift(fake.events.pop()!);
    const held = [...fake.events];
    const off = { ...env, PAYMENTS_ENABLED: "" };
    for (const e of fake.events.splice(0)) {
      const body = JSON.stringify(e);
      const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
        method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(clock / 1000)) },
      }), off, clock);
      expect(res.status).toBe(200);
      clock += 1000;
    }
    fake.events.push(...held);
    expect(await replayHeldEvents(db, { env, now: () => clock })).toBe(true);
    await run();
    await run();
    // The worker asked Stripe only for the $20 left: $30 back in all.
    expect(fake.objects.get(intent)!.amount_refunded).toBe(3000);
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
  });

  it("refunds a payment made on a page closed because the event was hidden from her, and tells her once, never seating her", async () => {
    const ticket = (await buy()).ticket;
    expect(closeTicketPages(db, "panel", "guest", clock)).toEqual([sessionOf(ticket)]);
    fake.complete(sessionOf(ticket));
    await deliver();
    expect(tickets()[0]).toMatchObject({ status: "refunding", refund_reason: "seat_failed" });
    await run();
    expect(seat).not.toHaveBeenCalled();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
    expect(outbox().map((m) => (m as { subject: string }).subject).filter((s) => /ticket/i.test(s))).toEqual(["Your ticket was refunded"]);
  });

  it("closes a declined member's open page for a members-only event, and leaves her others", async () => {
    await buy(rosa);
    const page = tickets()[0]!.id as string;
    db.prepare("update event_tickets set user_id = ? where id = ?").run(ROSA, page);
    expect(closeMemberPages(db, ROSA, clock)).toEqual([]); // open to guests: she may still come
    db.prepare("insert into event_settings (event_uid, members_only) values ('panel', 1) on conflict (event_uid) do update set members_only = 1").run();
    expect(closeMemberPages(db, GUESTY, clock)).toEqual([]);
    expect(closeMemberPages(db, ROSA, clock)).toEqual([sessionOf(page)]);
    fake.complete(sessionOf(page));
    await deliver();
    await run();
    expect(seat).not.toHaveBeenCalled();
    expect(tickets()[0]).toMatchObject({ status: "refunded" });
  });

  it("closes a cancelled event's open payment pages at Stripe, and refunds one paid before it closed, telling her", async () => {
    const first = (await buy()).ticket;
    const second = (await buy(rosa)).ticket;
    const { sessions } = refundEventTickets(db, "panel", null, clock);
    expect(sessions).toEqual([sessionOf(first), sessionOf(second)]);
    fake.complete(sessionOf(second));
    await expireTicketCheckouts(sessions, env);
    expect(fake.objects.get(sessionOf(first))!.status).toBe("expired");
    await deliver();
    expect(tickets().map((t) => [t.status, t.refund_reason])).toEqual([["expired", null], ["refunding", "event_cancelled"]]);
    expect(outbox().at(-1)).toMatchObject({ recipient: "rosa@x.test", subject: "The event was cancelled: your ticket is refunded" });
    await run();
    expect(seat).not.toHaveBeenCalled();
    expect(tickets()[1]).toMatchObject({ status: "refunded" });
    expect(outbox().filter((m) => m.recipient === "rosa@x.test")).toHaveLength(1);
  });
});
