// The headshot payment (SYE-86, docs/superpowers/specs/2026-12-07-headshot-payment-design.md), on the one-off payments
// of src/features/one-off/ against the fake Stripe: paid first, written once the signed webhook says so, refunded by an admin.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { stripeWebhook } from "@/features/billing/webhook.server";
import { bookHeadshot, headshotCheckout, headshotPayment } from "@/features/events/events.server";
import { setBookingStatus } from "@/features/admin/admin.server";
import { erasePerson } from "@/server/erase-person";
import { runOneOffWork } from "@/features/one-off/purposes.server";
import { REFUND_CHECK_MS } from "@/features/one-off/one-off.server";
import { sweepTicketDetails } from "@/features/tickets/sweep.server";
import { createRefund } from "@/server/stripe.server";
import { HEADSHOT_CENTS, bookIfCovered, openHeadshotCheckout, paymentKept, refundHeadshot } from "./headshot.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const ROSA = "00000000-0000-4000-8000-000000000001";
const BEA = "00000000-0000-4000-8000-000000000002";
const AT = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-12-10T17:00:00Z");
const ASK = { preferred_date: "2026-12-20", preferred_time: "Morning", notes: "Bringing a blazer" };

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let clock: number;

const as = (id: string): Ctx => ({ db, actor: { id, email: id === ROSA ? "rosa@x.test" : "bea@x.test" } } as unknown as Ctx);
const booking = (id = ROSA) => db.prepare("select id, status, preferred_date, notes, payment_id, included_year from headshot_bookings where user_id = ?").get(id) as
  { id: string; status: string; preferred_date: string; notes: string; payment_id: string | null; included_year: string | null } | undefined;
const payments = () => db.prepare("select id, purpose, subject, context, email, name, cents, status, refund_reason from event_tickets order by rowid").all().map((r) => ({ ...r })) as
  { id: string; purpose: string; subject: string | null; context: string | null; email: string | null; name: string | null; cents: number; status: string; refund_reason: string | null }[];
const mail = () => db.prepare("select recipient, subject, body from outbox where kind = 'email' order by id").all() as { recipient: string; subject: string; body: string }[];
const audit = () => (db.prepare("select kind from audit_log where kind like 'headshot.%' order by id").all() as { kind: string }[]).map((r) => r.kind);
const sessionOf = (id: string) => (db.prepare("select checkout_session_id from event_tickets where id = ?").get(id) as { checkout_session_id: string }).checkout_session_id;
const work = () => runOneOffWork(db, { env }, () => clock);
const pay = (id = ROSA, f = ASK) => openHeadshotCheckout(db, id, f, env, clock);
const lastPayment = () => payments().at(-1)!;
const sessions = () => [...fake.objects.values()].filter((o) => o.object === "checkout.session");
const intentOf = () => (db.prepare("select payment_intent_id from event_tickets order by rowid desc limit 1").get() as { payment_intent_id: string }).payment_intent_id;
/** A refund made in Stripe's dashboard: Stripe holds the refund, and tells of it with `charge.refunded`. */
async function dashboardRefund(amount: number, intent = intentOf()) {
  const made = await createRefund({ paymentIntent: intent, amount }, `dashboard-${amount}-${clock}`, { env });
  if (!made.ok) throw new Error(made.code);
  return made.data;
}

async function post(e: object) {
  const body = JSON.stringify(e);
  const res = await stripeWebhook(db, new Request("https://club.test/api/stripe/webhook", {
    method: "POST", body, headers: { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), "stripe-signature": stripeSignature(fake.webhookSecret, body, Math.floor(clock / 1000)) },
  }), env, clock);
  expect(res.status).toBe(200);
}
async function deliver() {
  for (const e of fake.events.splice(0)) await post(e);
}
/** Opens her page and pays it, with Stripe's events delivered. */
async function paid(id = ROSA, f = ASK) {
  await pay(id, f);
  fake.complete(sessionOf(lastPayment().id));
  await deliver();
  return lastPayment().id;
}
function admin() {
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('adm', 'Ada', 'ada@x.test', 1, ?, ?)`).run(AT, AT);
  db.prepare("insert into user_roles (user_id, role) values ('adm', 'admin')").run();
  return { db, actor: { id: "adm", email: "ada@x.test" } } as Ctx;
}
const paymentOf = (id = ROSA) => booking(id)?.payment_id ?? "";
const bookingId = (id = ROSA) => (db.prepare("select id from headshot_bookings where user_id = ?").get(id) as { id: string }).id;

beforeEach(async () => {
  clock = NOW;
  fake = await startFakeStripe({ now: () => clock });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  db = openDb(":memory:");
  for (const [id, email, tier, name] of [[ROSA, "rosa@x.test", "guest", "Rosa Diaz"], [BEA, "bea@x.test", "business", "Bea Biz"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, email, AT, AT);
    db.prepare("update profiles set status = 'approved', tier = ? where id = ?").run(tier, id);
  }
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await fake.stop();
});

describe("the headshot payment", () => {
  it("with payments off, a request is requested at once and nothing is asked of Stripe", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "");
    expect(bookHeadshot(as(ROSA), ASK).status).toBe("requested");
    expect(headshotPayment(as(ROSA))).toEqual({ cents: null, confirming: false });
    await expect(headshotCheckout(as(ROSA), ASK)).rejects.toMatchObject({ status: 404 });
    expect(payments()).toEqual([]);
    expect(sessions()).toEqual([]);
  });

  it("with payments on, a request opens a payment-mode Checkout for PRICE.headshot in cents, the price the server's, never the browser's", async () => {
    expect(HEADSHOT_CENTS).toBe(2000);
    expect(headshotPayment(as(ROSA)).cents).toBe(2000);
    expect(() => bookHeadshot(as(ROSA), ASK)).toThrow(expect.objectContaining({ status: 402 }));
    const { url } = await headshotCheckout(as(ROSA), { ...ASK, cents: 1, unit_amount: 50 });
    const session = fake.objects.get(sessionOf(lastPayment().id))!;
    expect(session).toMatchObject({ mode: "payment", amount_total: 2000, customer_email: "rosa@x.test", url, success_url: "https://club.test/account#headshot-paid", cancel_url: "https://club.test/account#headshot" });
    expect(session.metadata).toEqual({ twc: "club", ticket: lastPayment().id, purpose: "headshot" });
    expect(lastPayment()).toMatchObject({ purpose: "headshot", subject: ROSA, cents: 2000, status: "open" });
    expect(JSON.parse(lastPayment().context!)).toEqual(ASK);
    // Her open page is given back, with what she sends now.
    expect(await pay(ROSA, { ...ASK, notes: "Two looks" })).toEqual({ url });
    expect(payments()).toHaveLength(1);
    expect(JSON.parse(lastPayment().context!).notes).toBe("Two looks");
  });

  it("writes no booking until the signed checkout.session.completed, and one booking and one email however often it is replayed", async () => {
    await pay();
    expect(booking()).toBeUndefined();
    expect(headshotPayment(as(ROSA)).confirming).toBe(true);
    fake.complete(sessionOf(lastPayment().id));
    const events = [...fake.events];
    await deliver();
    for (const e of events) await post(e);
    expect(booking()).toMatchObject({ status: "requested", preferred_date: "2026-12-20", payment_id: lastPayment().id });
    expect(lastPayment().status).toBe("seated");
    expect(mail().filter((m) => m.subject === "Your headshot request is in")).toHaveLength(1);
    expect(mail()[0]!.body).toContain("$20");
    expect(audit()).toEqual(["headshot.paid"]);
    expect(headshotPayment(as(ROSA))).toEqual({ cents: null, confirming: false });
  });

  it("writes no booking when the session expires, and leaves an earlier paid booking as it was", async () => {
    await pay();
    fake.expire(sessionOf(lastPayment().id));
    await deliver();
    expect(booking()).toBeUndefined();
    expect(lastPayment().status).toBe("expired");
    const first = await paid();
    db.prepare("update headshot_bookings set status = 'confirmed', preferred_date = '2026-12-01'").run();
    await pay(ROSA, { ...ASK, preferred_date: "2027-01-05" });
    fake.expire(sessionOf(lastPayment().id));
    await deliver();
    expect(booking()).toMatchObject({ status: "confirmed", preferred_date: "2026-12-01", payment_id: first });
  });

  it("gives a Business member her first session of the New York year with no Checkout (headshot.included), and charges the second", async () => {
    expect(headshotPayment(as(BEA)).cents).toBeNull();
    expect(bookHeadshot(as(BEA), ASK).status).toBe("requested");
    expect(booking(BEA)).toMatchObject({ payment_id: null, included_year: "2026" });
    expect(audit()).toEqual(["headshot.included"]);
    expect(sessions()).toEqual([]);
    // Shot and past: the next session this year is paid.
    db.prepare("update headshot_bookings set status = 'confirmed', preferred_date = '2026-12-01' where user_id = ?").run(BEA);
    expect(headshotPayment(as(BEA)).cents).toBe(2000);
    expect(bookIfCovered(db, BEA, ASK, clock)).toBe(false);
    // A new New York year brings it back (midnight there, not in UTC).
    clock = Date.parse("2027-01-01T04:59:00Z");
    expect(bookIfCovered(db, BEA, ASK, clock)).toBe(false);
    clock = Date.parse("2027-01-01T05:00:00Z");
    expect(bookIfCovered(db, BEA, ASK, clock)).toBe(true);
    expect(booking(BEA)?.included_year).toBe("2027");
  });

  it("gives no free session back for a free request an admin declined: an included one is included again, an older one is paid", () => {
    expect(bookHeadshot(as(BEA), ASK).status).toBe("requested");
    db.prepare("update headshot_bookings set status = 'declined' where user_id = ?").run(BEA);
    expect(bookHeadshot(as(BEA), { ...ASK, preferred_date: "2026-12-23" })).toMatchObject({ status: "requested", payment_id: null, included_year: "2026" });
    expect(audit()).toEqual(["headshot.included", "headshot.included"]);
    // A request from before payments, declined: asking again is paid, however often she tries.
    db.prepare("insert into headshot_bookings (user_id, preferred_date, preferred_time, status) values (?, '2026-12-28', 'Evening', 'declined')").run(ROSA);
    expect(headshotPayment(as(ROSA)).cents).toBe(2000);
    expect(() => bookHeadshot(as(ROSA), ASK)).toThrow(expect.objectContaining({ status: 402 }));
    expect(booking()?.status).toBe("declined");
  });

  it("keeps a paid request's payment when she changes it, and charges again after a confirmed session has passed", async () => {
    const first = await paid();
    db.prepare("update headshot_bookings set status = 'declined'").run();
    // Her card and her email may say it is kept, only while the payment stands.
    expect(headshotPayment(as(ROSA))).toEqual({ cents: null, confirming: false, kept: true });
    expect(paymentKept(db, booking()!.id)).toBe(true);
    expect(bookHeadshot(as(ROSA), { ...ASK, preferred_date: "2026-12-22" })).toMatchObject({ status: "requested", preferred_date: "2026-12-22", payment_id: first });
    db.prepare("update headshot_bookings set status = 'confirmed'").run();
    expect(bookIfCovered(db, ROSA, ASK, clock)).toBe(true);
    db.prepare("update headshot_bookings set status = 'confirmed', preferred_date = '2026-12-09'").run();
    expect(headshotPayment(as(ROSA)).cents).toBe(2000);
    expect(() => bookHeadshot(as(ROSA), ASK)).toThrow(expect.objectContaining({ status: 402 }));
    const second = await paid(ROSA, { ...ASK, preferred_date: "2027-02-02" });
    expect(second).not.toBe(first);
    expect(booking()).toMatchObject({ status: "requested", preferred_date: "2027-02-02", payment_id: second });
    expect(payments().map((p) => p.status)).toEqual(["seated", "seated"]);
  });

  it("refuses the admin's Confirm on an unpaid request while payments are on", async () => {
    const a = admin();
    await paid();
    db.prepare("update event_tickets set status = 'refunded'").run();
    expect(() => setBookingStatus(a, { id: bookingId(), status: "confirmed" })).toThrow(expect.objectContaining({ status: 409 }));
    db.prepare("update event_tickets set status = 'seated'").run();
    setBookingStatus(a, { id: bookingId(), status: "confirmed" });
    expect(booking()?.status).toBe("confirmed");
    // A request from before payments has no payment, and stays valid.
    db.prepare("insert into headshot_bookings (user_id, preferred_date, preferred_time) values (?, '2026-12-28', 'Evening')").run(BEA);
    setBookingStatus(a, { id: bookingId(BEA), status: "confirmed" });
    expect(booking(BEA)?.status).toBe("confirmed");
  });

  it("refunds only for an admin with a reason, once for two clicks, declining the request, logging and emailing her", async () => {
    const a = admin();
    await paid();
    const id = bookingId();
    expect(() => refundHeadshot(as(ROSA), { id, payment: paymentOf(), reason: "x", confirm: true }, env, clock)).toThrow(expect.objectContaining({ status: 403 }));
    expect(() => refundHeadshot(a, { id, payment: paymentOf(), reason: "  ", confirm: true }, env, clock)).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => refundHeadshot(a, { id, payment: paymentOf(), reason: "Snowed in" }, env, clock)).toThrow(expect.objectContaining({ status: 400 }));
    refundHeadshot(a, { id, payment: paymentOf(), reason: "The studio is closed that week.", confirm: true }, env, clock);
    refundHeadshot(a, { id, payment: paymentOf(), reason: "The studio is closed that week.", confirm: true }, env, clock);
    expect(booking()?.status).toBe("declined");
    expect(lastPayment()).toMatchObject({ status: "refunding", refund_reason: "admin" });
    await work();
    await deliver();
    expect(lastPayment().status).toBe("refunded");
    expect([...fake.objects.values()].filter((o) => o.object === "refund")).toHaveLength(1);
    const sent = mail().filter((m) => m.subject === "Your headshot payment is refunded");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain("$20 headshot payment in full: The studio is closed that week.");
    expect(audit()).toEqual(["headshot.paid", "headshot.refund_asked", "headshot.refunded"]);
    // A new request after it is paid again.
    expect(headshotPayment(as(ROSA)).cents).toBe(2000);
    expect(() => refundHeadshot(a, { id, payment: paymentOf(), reason: "again", confirm: true }, env, clock)).toThrow(expect.objectContaining({ status: 409 }));
  });

  it("marks a failed refund refund_failed with an admin alert, and Refund tries again", async () => {
    const a = admin();
    await paid();
    refundHeadshot(a, { id: bookingId(), payment: paymentOf(), reason: "Studio closed", confirm: true }, env, clock);
    fake.failNext(400, "invalid_request_error");
    await work();
    expect(lastPayment().status).toBe("refund_failed");
    expect(audit()).toContain("headshot.refund_failed");
    expect(mail().some((m) => m.recipient === "ada@x.test" && m.subject === "A headshot refund didn't go through")).toBe(true);
    refundHeadshot(a, { id: bookingId(), payment: paymentOf(), reason: "Studio closed", confirm: true }, env, clock);
    expect(lastPayment().status).toBe("refunding");
    // The retry is a new refund at Stripe, under its own key, never a replay of the one that failed.
    const keys: string[] = [];
    await runOneOffWork(db, { env, refund: (input, key, options) => (keys.push(key), createRefund(input, key, options)) }, () => clock);
    expect(keys).toEqual([`headshot-refund:${lastPayment().id}:1`]);
    expect(lastPayment().status).toBe("refunded");
  });

  it("a failed refund of a session she has since replaced sends the admin to Stripe, not to the button that would refund the new one", async () => {
    const a = admin();
    const first = await paid();
    refundHeadshot(a, { id: bookingId(), payment: first, reason: "Studio closed", confirm: true }, env, clock);
    // She asks and pays again before the refund's answer comes.
    await paid(ROSA, { ...ASK, preferred_date: "2027-01-10" });
    fake.failNext(400, "invalid_request_error");
    await work();
    const failed = payments().find((p) => p.id === first)!;
    expect(failed.status).toBe("refund_failed");
    const alert = mail().find((m) => m.subject === "A headshot refund didn't go through")!;
    expect(alert.body).toContain("refund this one in Stripe's dashboard");
    expect(alert.body).toMatch(/\(payment pi_\w+\)/);
    expect(alert.body).not.toContain("Press Refund session");
  });

  it("a failed refund of a request since removed claims no newer one", async () => {
    const a = admin();
    const first = await paid();
    refundHeadshot(a, { id: bookingId(), payment: first, reason: "Studio closed", confirm: true }, env, clock);
    db.prepare("delete from headshot_bookings").run();
    fake.failNext(400, "invalid_request_error");
    await work();
    const alert = mail().find((m) => m.subject === "A headshot refund didn't go through")!;
    expect(alert.body).toContain("Refund this one in Stripe's dashboard");
    expect(alert.body).not.toMatch(/another session|newer payment|Press Refund session/);
  });

  it("refunds only the session the admin was looking at, never one she has since paid for in its place", async () => {
    const a = admin();
    const first = await paid();
    db.prepare("update headshot_bookings set status = 'confirmed', preferred_date = '2026-12-01'").run();
    await paid(ROSA, { ...ASK, preferred_date: "2027-01-10" });
    expect(() => refundHeadshot(a, { id: bookingId(), payment: first, reason: "Old session", confirm: true }, env, clock)).toThrow(expect.objectContaining({ status: 409, code: "STALE" }));
    expect(booking()?.status).toBe("requested");
    expect(payments().map((p) => p.status)).toEqual(["seated", "seated"]);
  });

  it("keeps a request whose payment was refunded in part, and records it", async () => {
    await paid();
    await dashboardRefund(500);
    await deliver();
    expect(booking()?.status).toBe("requested");
    expect(db.prepare("select json_extract(detail, '$.refunded') as cents from audit_log where kind = 'headshot.partly_refunded'").all()).toEqual([{ cents: 500 }]);
  });

  it("declines the request once Stripe's dashboard refund has gone through (charge.refunded, then the refund itself)", async () => {
    await paid();
    await dashboardRefund(2000);
    await deliver();
    // Stripe's charge total is only word of a refund: nothing changes for her until the worker has read the refund.
    expect(lastPayment()).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    expect(booking()?.status).toBe("requested");
    await work();
    await work();
    expect(booking()?.status).toBe("declined");
    expect(lastPayment()).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
    expect(mail().filter((m) => m.subject === "Your headshot payment is refunded")).toHaveLength(1);
    expect(audit()).toEqual(["headshot.paid", "headshot.refund_queued", "headshot.refunded"]);
  });

  it("keeps her request while a dashboard refund is pending, and leaves it to the admins when that refund fails", async () => {
    const a = admin();
    await paid();
    fake.refundsPending(true);
    const made = await dashboardRefund(2000);
    await deliver();
    await work();
    expect(lastPayment()).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    fake.objects.get(made.id)!.status = "failed";
    clock += REFUND_CHECK_MS;
    await work();
    expect(lastPayment()).toMatchObject({ status: "refund_failed" });
    expect(booking()?.status).toBe("requested");
    expect(mail().some((m) => m.subject === "Your headshot payment is refunded")).toBe(false);
    expect(mail().some((m) => m.subject === "A headshot refund didn't go through")).toBe(true);
    expect(audit()).toEqual(["headshot.paid", "headshot.refund_queued", "headshot.refund_failed"]);
    // The money is still the club's: her payment covers a change, and an admin may confirm it or refund it.
    expect(bookIfCovered(db, ROSA, { ...ASK, notes: "A grey blazer" }, clock)).toBe(true);
    setBookingStatus(a, { id: bookingId(), status: "confirmed" });
    expect(booking()?.status).toBe("confirmed");
  });

  it("applies a dashboard refund that arrived before its Checkout's completion", async () => {
    await pay();
    const session = fake.complete(sessionOf(lastPayment().id));
    const completed = fake.events.splice(0);
    await dashboardRefund(2000, String(session.payment_intent));
    await deliver();
    for (const e of completed) await post(e);
    expect(lastPayment()).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    await work();
    expect(lastPayment()).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
    expect(booking()?.status).toBe("declined");
    expect(headshotPayment(as(ROSA)).cents).toBe(2000);
  });

  it("ends a refund that failed here when Stripe's dashboard refunds it", async () => {
    const a = admin();
    await paid();
    refundHeadshot(a, { id: bookingId(), payment: paymentOf(), reason: "Studio closed", confirm: true }, env, clock);
    fake.failNext(400, "invalid_request_error");
    await work();
    expect(lastPayment().status).toBe("refund_failed");
    await dashboardRefund(2000);
    await deliver();
    await work();
    // Its reason stays the admin's, as a ticket's does (T3).
    expect(lastPayment()).toMatchObject({ status: "refunded", refund_reason: "admin" });
    expect(booking()?.status).toBe("declined");
  });


  it("keeps her address on a headshot payment past the tickets' 30-day sweep, which asks no calendar about it", async () => {
    await paid();
    const ended = vi.fn(async (uids: string[]) => uids);
    expect(await sweepTicketDetails(db, clock + 60 * 24 * 60 * 60_000, ended)).toBe(0);
    expect(ended).not.toHaveBeenCalled();
    expect(lastPayment().email).toBe("rosa@x.test");
  });

  it("leaves no address or request details on her payment rows after erasure", async () => {
    await paid();
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(payments()).toEqual([expect.objectContaining({ purpose: "headshot", subject: null, context: null, email: null, name: null, cents: 2000, status: "seated" })]);
    // A refund's try count is no detail of hers, and stays, so a retry after it is never a replay at Stripe.
    db.prepare("update event_tickets set context = json_object('refund_try', 2, 'notes', 'x'), email = 'rosa@x.test'").run();
    erasePerson(db, { userId: null, email: "rosa@x.test" });
    expect(JSON.parse(lastPayment().context!)).toEqual({ refund_try: 2 });
    expect(booking()).toBeUndefined();
  });
});
