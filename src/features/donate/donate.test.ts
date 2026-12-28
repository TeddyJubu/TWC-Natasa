// Donations (owner's request, 2026-12-21; docs/agents/payments.md), on the one-off payments of src/features/one-off/ against
// the fake Stripe: members only, a whole number of dollars from $5 to $1,000, open only while payments are on and from the
// first charge's day, recorded once by the signed webhook (a replay changes nothing), thanked once, logged for the admins.
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeStripe, stripeSignature, type FakeStripe } from "../../../e2e/fake-stripe";
import { MIGRATIONS_DIR, migrate, openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { erasePerson } from "@/server/erase-person";
import { createRefund } from "@/server/stripe.server";
import { stripeWebhook } from "@/features/billing/webhook.server";
import { DONATION, DONATIONS_FROM } from "@/features/billing/plans";
import { REFUND_CHECK_MS } from "@/features/one-off/one-off.server";
import { runOneOffWork } from "@/features/one-off/purposes.server";
import { sweepTicketDetails } from "@/features/tickets/sweep.server";
import { describeAudit } from "@/features/admin/activity";
import { AMOUNT_RULE, DONATIONS_OPEN_ON, parseDollars } from "./donate";
import { PAGES_PER_WINDOW, donationCents, donationCheckout, donationState, donationThanksMail, donationView } from "./donate.server";

const [KEY, HOOK] = [["MEMBERSHIP", "STRIPE", "SECRET", "KEY"], ["MEMBERSHIP", "STRIPE", "WEBHOOK", "SECRET"]].map((p) => p.join("_"));
const ROSA = "00000000-0000-4000-8000-000000000001";
const PENDING = "00000000-0000-4000-8000-000000000002";
const ADA = "00000000-0000-4000-8000-000000000003";
const AT = "2026-01-01T00:00:00.000Z";
/** Two days after the first charge's day: donations are open. */
const NOW = DONATIONS_FROM + 2 * 24 * 60 * 60_000;

let db: DB;
let fake: FakeStripe;
let env: Record<string, string>;
let clock: number;

const as = (id: string | null): Ctx => ({ db, actor: id ? { id, email: `${id}@x.test` } : null } as unknown as Ctx);
const rows = () => db.prepare("select id, purpose, subject, context, event_uid, user_id, email, name, kind, cents, status, refund_reason, checkout_session_id, payment_intent_id from event_tickets where purpose = 'donation' order by rowid").all().map((r) => ({ ...r })) as
  { id: string; purpose: string; subject: string | null; context: string | null; event_uid: string; user_id: string | null; email: string | null; name: string | null; kind: string; cents: number; status: string; refund_reason: string | null; checkout_session_id: string; payment_intent_id: string | null }[];
const last = () => rows().at(-1)!;
const mail = () => db.prepare("select recipient, subject, body from outbox where kind = 'email' order by id").all() as { recipient: string; subject: string; body: string }[];
const thanks = () => mail().filter((m) => m.subject === "Thank you for supporting The Women’s Collective");
const audit = () => (db.prepare("select kind from audit_log where kind like 'donation.%' order by id").all() as { kind: string }[]).map((r) => r.kind);
const sessions = () => [...fake.objects.values()].filter((o) => o.object === "checkout.session");
const give = (amount: unknown = 50, who: string | null = ROSA) => donationCheckout(as(who), { amount }, env, clock);
const work = () => runOneOffWork(db, { env }, () => clock);
const intentOf = () => rows().at(-1)!.payment_intent_id!;
async function dashboardRefund(amount: number) {
  const made = await createRefund({ paymentIntent: intentOf(), amount }, `dashboard-${amount}-${clock}`, { env });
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
async function paid(amount = 50) {
  await give(amount);
  fake.complete(last().checkout_session_id);
  await deliver();
  return last();
}

beforeEach(async () => {
  clock = NOW;
  fake = await startFakeStripe({ now: () => clock });
  env = { PAYMENTS_ENABLED: "true", [KEY]: fake.key, [HOOK]: fake.webhookSecret, MEMBERSHIP_STRIPE_API_URL: fake.origin, APP_URL: "https://club.test" };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  db = openDb(":memory:");
  for (const [id, email, status, name] of [[ROSA, "rosa@x.test", "approved", "Rosa Diaz"], [PENDING, "pending@x.test", "pending", "Pia Pending"], [ADA, "ada@x.test", "approved", "Ada Admin"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, email, AT, AT);
    db.prepare("update profiles set status = ?, tier = 'guest' where id = ?").run(status, id);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADA);
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await fake.stop();
});

describe("the amount", () => {
  it.each([[5, 500], [25, 2500], [50, 5000], [100, 10000], [1000, 100000]])("takes %i dollars as %i cents", (dollars, cents) => {
    expect(donationCents({ amount: dollars })).toBe(cents);
  });

  it.each([[4], [0], [-25], [1001], [25.5], [Number.NaN], [Number.POSITIVE_INFINITY], ["25"], [null], [undefined], [[25]], [{}]])("refuses %j, with the rule in words, 400 INVALID", (amount) => {
    expect(() => donationCents({ amount })).toThrow(expect.objectContaining({ status: 400, code: "INVALID", message: AMOUNT_RULE }));
  });

  it("refuses a body that is no object, and one with the amount under another name", () => {
    for (const input of [null, "25", 25, [25], { cents: 2500 }, { dollars: 25 }]) expect(() => donationCents(input)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("holds the minimum and maximum to what the payments table allows, and the suggestions to what can be given", () => {
    expect(DONATION.minDollars).toBe(5);
    expect(DONATION.maxDollars * 100).toBeLessThanOrEqual(100_000);
    expect(DONATION.minDollars * 100).toBeGreaterThanOrEqual(50);
    expect([...DONATION.suggested]).toEqual([25, 50, 100]);
    for (const n of DONATION.suggested) expect(n >= DONATION.minDollars && n <= DONATION.maxDollars).toBe(true);
  });

  it("reads what a page's field holds: whole dollars with or without a sign, a comma or .00, never cents or words", () => {
    expect([parseDollars("40"), parseDollars(" $40 "), parseDollars("1,000"), parseDollars("25.00"), parseDollars("$ 5")]).toEqual([40, 40, 1000, 25, 5]);
    for (const text of ["", "abc", "4", "1001", "12.50", "-30", "1e3", "0x20", "25 dollars"]) expect(parseDollars(text), text).toBeNull();
  });

  it("opens no page and asks nothing of Stripe for a bad amount, and takes none from the browser's own idea of cents", async () => {
    for (const amount of [4, 1001, 25.5, "25", null]) await expect(give(amount)).rejects.toMatchObject({ status: 400, code: "INVALID" });
    expect(rows()).toEqual([]);
    expect(sessions()).toEqual([]);
    await donationCheckout(as(ROSA), { amount: 25, cents: 1, unit_amount: 50 }, env, clock);
    expect(fake.objects.get(last().checkout_session_id)).toMatchObject({ amount_total: 2500 });
  });
});

describe("members only", () => {
  it("refuses a visitor (401), an account not yet approved (403) and a refusal before anything is written; an approved member and an admin may give", async () => {
    await expect(give(50, null)).rejects.toMatchObject({ status: 401 });
    await expect(give(50, PENDING)).rejects.toMatchObject({ status: 403 });
    expect(rows()).toEqual([]);
    expect(sessions()).toEqual([]);
    await give(50, ROSA);
    await give(25, ADA);
    expect(rows().map((r) => [r.user_id, r.cents])).toEqual([[ROSA, 5000], [ADA, 2500]]);
  });

  it("answers the page's question only for a member, a visitor's and a pending account's being refused", () => {
    expect(() => donationView(as(null), env, clock)).toThrow(expect.objectContaining({ status: 401 }));
    expect(() => donationView(as(PENDING), env, clock)).toThrow(expect.objectContaining({ status: 403 }));
    expect(donationView(as(ROSA), env, clock)).toEqual({ state: "open" });
    expect(donationView(as(ADA), env, clock)).toEqual({ state: "open" });
  });
});

describe("closed before it is live", () => {
  it("with payments off, nothing exists: 404, no row, no call to Stripe, and the page is told `soon` before the day and `closed` after it", async () => {
    vi.stubEnv("PAYMENTS_ENABLED", "");
    const off = { ...env, PAYMENTS_ENABLED: "" };
    await expect(donationCheckout(as(ROSA), { amount: 50 }, off, clock)).rejects.toMatchObject({ status: 404 });
    expect(rows()).toEqual([]);
    expect(sessions()).toEqual([]);
    expect(donationState(off, clock)).toBe("closed");
    expect(donationState(off, DONATIONS_FROM - 1)).toBe("soon");
  });

  it("with payments on but before the first charge's day, it is closed with the day in words (409 NOT_OPEN), up to the last second", async () => {
    expect(DONATIONS_OPEN_ON).toBe("1 January 2027");
    for (const at of [Date.parse("2026-12-21T12:00:00Z"), DONATIONS_FROM - 1]) {
      expect(donationState(env, at)).toBe("soon");
      await expect(donationCheckout(as(ROSA), { amount: 50 }, env, at)).rejects.toMatchObject({ status: 409, code: "NOT_OPEN", message: "Donations open on 1 January 2027." });
    }
    expect(rows()).toEqual([]);
    expect(sessions()).toEqual([]);
    expect(donationView(as(ROSA), env, DONATIONS_FROM - 1)).toEqual({ state: "soon" });
  });

  it("opens at midnight, New York time, on 1 January 2027, when payments are on", async () => {
    expect(new Date(DONATIONS_FROM).toISOString()).toBe("2027-01-01T05:00:00.000Z");
    expect(donationState(env, DONATIONS_FROM)).toBe("open");
    clock = DONATIONS_FROM;
    vi.setSystemTime(clock);
    const { url } = await give(50);
    expect(url).toMatch(/^https?:\/\//);
    expect(rows()).toHaveLength(1);
  });

  it("is unavailable (503), with no row, where Stripe isn't set up", async () => {
    const keyless = { ...env, [KEY]: "" };
    await expect(donationCheckout(as(ROSA), { amount: 50 }, keyless, clock)).rejects.toMatchObject({ status: 503 });
    expect(rows()).toEqual([]);
  });
});

describe("the Checkout and its page", () => {
  it("opens a payment-mode Checkout for exactly what she chose, as herself, returning to the membership page, marked as the club's", async () => {
    const { url } = await give(40);
    const session = fake.objects.get(last().checkout_session_id)!;
    expect(session).toMatchObject({
      mode: "payment", amount_total: 4000, customer_email: "rosa@x.test", url,
      success_url: "https://club.test/membership#donate-thanks", cancel_url: "https://club.test/membership#donate",
    });
    expect(session.metadata).toEqual({ twc: "club", ticket: last().id, purpose: "donation" });
    expect(last()).toMatchObject({ purpose: "donation", subject: ROSA, user_id: ROSA, kind: "member", cents: 4000, status: "open", email: "rosa@x.test", name: "Rosa Diaz" });
    expect(last().event_uid).toBe(`donation:${last().id}`);
    expect(last().context).toBeNull();
  });

  it("gives back her open page for the same amount, so a double click makes one, and opens another for a different amount", async () => {
    const { url } = await give(50);
    expect(await give(50)).toEqual({ url });
    expect(rows()).toHaveLength(1);
    expect(sessions()).toHaveLength(1);
    const other = await give(75);
    expect(other.url).not.toBe(url);
    expect(rows()).toHaveLength(2);
  });

  it("limits the pages one member opens in half an hour, and counts nobody else's against her", async () => {
    for (let i = 0; i < PAGES_PER_WINDOW; i++) await give(10 + i);
    await expect(give(99)).rejects.toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(rows()).toHaveLength(PAGES_PER_WINDOW);
    await give(25, ADA);
    clock += 31 * 60_000;
    vi.setSystemTime(clock);
    await give(99);
    expect(rows()).toHaveLength(PAGES_PER_WINDOW + 2);
  });

  it("leaves a page Stripe couldn't open expired, never paid, and says so (503)", async () => {
    fake.failNext(500, "api_error");
    await expect(give(50)).rejects.toMatchObject({ status: 503 });
    expect(last()).toMatchObject({ status: "expired" });
    expect(audit()).toEqual([]);
  });

  it("counts no page that never opened against her tries", async () => {
    for (let i = 0; i < PAGES_PER_WINDOW + 1; i++) {
      fake.failNext(500, "api_error");
      await expect(give(20 + i)).rejects.toMatchObject({ status: 503 });
    }
    expect((await give(50)).url).toBeTruthy();
  });
});

describe("the signed webhook records the gift once", () => {
  it("writes nothing until Stripe's signed checkout.session.completed: no thank-you, no audit line, no bell", async () => {
    await give(50);
    expect(last().status).toBe("open");
    expect(thanks()).toEqual([]);
    expect(audit()).toEqual([]);
  });

  it("marks it given (seated) once, however often the event is replayed: one audit line, one thank-you, one bell", async () => {
    await give(50);
    fake.complete(last().checkout_session_id);
    const events = [...fake.events];
    await deliver();
    for (const e of events) await post(e);
    for (const e of events) await post(e);
    expect(rows()).toHaveLength(1);
    expect(last()).toMatchObject({ status: "seated", cents: 5000 });
    expect(last().payment_intent_id).toMatch(/^pi_/);
    expect(audit()).toEqual(["donation.received"]);
    expect(thanks()).toHaveLength(1);
    expect(db.prepare("select count(*) as n from notifications where user_id = ? and kind = 'donation.thanks'").get(ROSA)).toEqual({ n: 1 });
  });

  it("does not record a page that expired, or one that was paid for another amount", async () => {
    await give(50);
    fake.expire(last().checkout_session_id);
    await deliver();
    expect(last().status).toBe("expired");
    expect(audit()).toEqual([]);
    await give(60);
    fake.objects.get(last().checkout_session_id)!.amount_total = 100;
    fake.complete(last().checkout_session_id);
    await deliver();
    expect(last().status).toBe("open");
    expect(audit()).toEqual(["donation.unmatched"]);
    expect(thanks()).toEqual([]);
    expect(mail().filter((m) => m.recipient === "ada@x.test" && m.subject === "A donation payment didn't match its record")).toHaveLength(1);
  });

  it("still records a payment made on a page her own list had marked expired, once", async () => {
    await give(50);
    db.prepare("update event_tickets set status = 'expired' where purpose = 'donation'").run();
    fake.complete(last().checkout_session_id);
    await deliver();
    expect(last().status).toBe("seated");
    expect(thanks()).toHaveLength(1);
  });

  it("thanks her in the club's voice, with no personal sign-off, no mention of the owner and no tax promise", async () => {
    await paid(50);
    const m = thanks()[0]!;
    expect(m.recipient).toBe("rosa@x.test");
    expect(m.body).toContain("$50 donation to The Women’s Collective");
    expect(m.body).toContain("Stripe sends your receipt");
    expect(m.body).toContain("aren’t tax-deductible");
    expect(m.body).toContain("info@thewomenscollective.club");
    expect(`${m.subject}\n${m.body}`).not.toMatch(/Nata[sš]a|with love|warmly|sincerely|best,/i);
    expect(`${m.subject}\n${m.body}`).not.toMatch(/deductible for|tax receipt|tax benefit|write-off|501/i);
    expect(donationThanksMail(2550).text).toContain("$25.50 donation");
  });

  it("logs one admin line with ids and the amount, never an address or a name, and Activity reads it as a sentence", async () => {
    const row = await paid(100);
    const entry = db.prepare("select actor_id, subject_type, subject_id, detail from audit_log where kind = 'donation.received'").get() as { actor_id: string | null; subject_type: string; subject_id: string; detail: string };
    expect(entry).toMatchObject({ actor_id: null, subject_type: "member", subject_id: ROSA });
    expect(JSON.parse(entry.detail)).toEqual({ payment: row.id, cents: 10000 });
    expect(entry.detail).not.toMatch(/@|Rosa/);
    const say = describeAudit({ kind: "donation.received", subject_type: "member", subject_id: ROSA, detail: { payment: row.id, cents: 10000 } }, (id) => (id === ROSA ? "Rosa Diaz" : null));
    expect(say).toBe("saw Rosa Diaz’s $100 donation paid at Stripe, and thanked her");
  });

  it("stores no card data: a row is the amount, her account and Stripe's ids", async () => {
    const row = await paid(50);
    const columns = (db.prepare("pragma table_info(event_tickets)").all() as { name: string }[]).map((c) => c.name);
    expect(columns.filter((c) => /card|pan|last4|brand|cvc|exp_/i.test(c))).toEqual([]);
    // The id and url fields hold the app's and Stripe's random ids, whose hex can spell "4242" by chance (the port in
    // the checkout url can too); card data would sit in a value field, and the column check above proves no card column.
    const values = Object.entries(db.prepare("select * from event_tickets where id = ?").get(row.id) as Record<string, unknown>)
      .filter(([column]) => !/^(id|event_uid|checkout_session_id|checkout_url|payment_intent_id)$/.test(column))
      .map(([, value]) => String(value));
    expect(values.join("\n")).not.toMatch(/4242|visa/i);
  });

  it("thanks nobody it can't name: erased between her page opening and its payment, the money stands with no one to write to", async () => {
    await give(50);
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    fake.complete(last().checkout_session_id);
    await deliver();
    expect(last()).toMatchObject({ status: "seated", cents: 5000, email: null, name: null, subject: null, user_id: null });
    expect(thanks()).toEqual([]);
    expect(audit()).toEqual(["donation.received"]);
  });
});

describe("refunds, which are made in Stripe's dashboard", () => {
  it("records a full dashboard refund once Stripe says it went through, with a line for the admins and no email to her", async () => {
    await paid(50);
    await dashboardRefund(5000);
    const events = [...fake.events];
    await deliver();
    expect(last()).toMatchObject({ status: "refunding", refund_reason: "dashboard" });
    await work();
    await work();
    expect(last()).toMatchObject({ status: "refunded", refund_reason: "dashboard" });
    expect(audit()).toEqual(["donation.received", "donation.refund_queued", "donation.refunded"]);
    expect(mail().filter((m) => m.recipient === "rosa@x.test")).toHaveLength(1);
    expect([...fake.objects.values()].filter((o) => o.object === "refund")).toHaveLength(1);
    // Stripe sending its events again changes nothing.
    for (const e of events) await post(e);
    await work();
    expect(last().status).toBe("refunded");
    expect(audit()).toEqual(["donation.received", "donation.refund_queued", "donation.refunded"]);
  });

  it("leaves a part refund standing, and leaves a refund that fails to the admins", async () => {
    await paid(50);
    await dashboardRefund(1000);
    await deliver();
    expect(last().status).toBe("seated");
    expect(audit().at(-1)).toBe("donation.partly_refunded");
    fake.refundsPending(true);
    const made = await dashboardRefund(4000);
    await deliver();
    await work();
    expect(last()).toMatchObject({ status: "refunding" });
    fake.objects.get(made.id)!.status = "failed";
    clock += REFUND_CHECK_MS;
    vi.setSystemTime(clock);
    await work();
    expect(last().status).toBe("refund_failed");
    expect(audit()).toContain("donation.refund_failed");
    expect(mail().some((m) => m.recipient === "ada@x.test" && m.subject === "A donation refund didn't go through")).toBe(true);
  });

  it("words each of its lines for Activity", () => {
    const say = (kind: string, detail: Record<string, unknown>) => describeAudit({ kind, subject_type: null, subject_id: null, detail }, () => null);
    expect(say("donation.refund_queued", { cents: 5000 })).toBe("saw a $50 donation refunded in Stripe, and is checking the refund went through");
    expect(say("donation.refunded", { cents: 5000 })).toBe("recorded a $50 donation as refunded in Stripe");
    expect(say("donation.refund_failed", { cents: 5000, code: "refund-failed" })).toBe("couldn’t refund a $50 donation (refund-failed)");
    expect(say("donation.unmatched", { cents: 100 })).toBe("saw a paid donation Checkout that matches no payment ($1), and told the admins");
  });
});

describe("beside the other one-off payments", () => {
  it("keeps her name and address on a donation past the tickets' 30-day sweep, which asks no calendar about it", async () => {
    await paid(50);
    const ended = vi.fn(async (uids: string[]) => uids);
    expect(await sweepTicketDetails(db, clock + 60 * 24 * 60 * 60_000, ended)).toBe(0);
    expect(ended).not.toHaveBeenCalled();
    expect(last().email).toBe("rosa@x.test");
  });

  it("leaves no name, address or account on the row after erasure, and keeps the amount and Stripe's ids", async () => {
    const row = await paid(50);
    erasePerson(db, { userId: ROSA, email: "rosa@x.test" });
    expect(rows()).toEqual([expect.objectContaining({ id: row.id, purpose: "donation", subject: null, user_id: null, context: null, email: null, name: null, cents: 5000, status: "seated", payment_intent_id: row.payment_intent_id })]);
  });

});

describe("migration: a third purpose", () => {
  const scratch: string[] = [];
  afterEach(() => void scratch.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

  it("keeps every row, its headshot booking, its indexes and its keys, and allows 'donation' and nothing else new", () => {
    const names = readdirSync(MIGRATIONS_DIR).sort();
    const mine = names.find((n) => /_donations\.sql$/.test(n))!;
    const dir = mkdtempSync(join(tmpdir(), "twc-donations-"));
    scratch.push(dir);
    for (const n of names.filter((n) => n < mine)) copyFileSync(join(MIGRATIONS_DIR, n), join(dir, n));
    const old = new DatabaseSync(":memory:");
    old.exec("pragma foreign_keys = on");
    migrate(old, dir);
    expect(() => old.prepare("insert into event_tickets (id, event_uid, kind, cents, status, created_at, expires_at, purpose) values ('d-0000000000000001', 'donation:1', 'member', 500, 'open', 1, 2, 'donation')").run()).toThrow();
    old.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Rosa', 'rosa@x.test', 1, ?, ?)`).run(AT, AT);
    const ticket = old.prepare("insert into event_tickets (id, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at, checkout_session_id, payment_intent_id, paid_at, refunded_cents) values ('t-0000000000000001', 'evt1', 'u1', 'rosa@x.test', 'Rosa', 'guest', 3000, 'seated', 10, 20, 'cs_1', 'pi_1', 15, 0)");
    ticket.run();
    old.prepare("insert into event_tickets (id, event_uid, user_id, email, name, kind, cents, status, created_at, expires_at, purpose, subject, context, refund_reason) values ('h-0000000000000001', 'headshot:h1', 'u1', 'rosa@x.test', 'Rosa', 'member', 2000, 'refunded', 11, 21, 'headshot', 'u1', '{\"refund_try\":1}', 'admin')").run();
    old.prepare("insert into headshot_bookings (user_id, preferred_date, preferred_time, payment_id) values ('u1', '2027-02-02', 'Morning', 'h-0000000000000001')").run();
    const before = old.prepare("select * from event_tickets order by id").all().map((r) => ({ ...r }));
    copyFileSync(join(MIGRATIONS_DIR, mine), join(dir, mine));
    migrate(old, dir);
    expect(old.prepare("select * from event_tickets order by id").all().map((r) => ({ ...r }))).toEqual(before);
    expect(old.prepare("pragma foreign_key_check").all()).toEqual([]);
    expect(old.prepare("select payment_id from headshot_bookings").get()).toEqual({ payment_id: "h-0000000000000001" });
    expect((old.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'event_tickets' and name not like 'sqlite_%' order by name").all() as { name: string }[]).map((r) => r.name))
      .toEqual(["event_tickets_due", "event_tickets_live", "event_tickets_subject", "event_tickets_user"]);
    old.prepare("insert into event_tickets (id, event_uid, kind, cents, status, created_at, expires_at, purpose) values ('d-0000000000000001', 'donation:1', 'member', 500, 'open', 1, 2, 'donation')").run();
    expect(() => old.prepare("insert into event_tickets (id, event_uid, kind, cents, status, created_at, expires_at, purpose) values ('d-0000000000000002', 'donation:2', 'member', 500, 'open', 1, 2, 'gift')").run()).toThrow(/constraint/i);
    // The table's other rules are as they were: the amount's range, one session and one payment per row, a live page per address.
    expect(() => old.prepare("insert into event_tickets (id, event_uid, kind, cents, status, created_at, expires_at, purpose) values ('d-0000000000000003', 'donation:3', 'member', 100001, 'open', 1, 2, 'donation')").run()).toThrow(/constraint/i);
    expect(() => old.prepare("insert into event_tickets (id, event_uid, kind, cents, status, created_at, expires_at, checkout_session_id) values ('t-0000000000000009', 'evt9', 'guest', 3000, 'open', 1, 2, 'cs_1')").run()).toThrow(/unique/i);
    old.prepare("insert into event_tickets (id, event_uid, email, kind, cents, status, created_at, expires_at) values ('t-0000000000000007', 'evt7', 'a@x.test', 'guest', 3000, 'open', 1, 2)").run();
    expect(() => old.prepare("insert into event_tickets (id, event_uid, email, kind, cents, status, created_at, expires_at) values ('t-0000000000000008', 'evt7', 'a@x.test', 'guest', 3000, 'paid', 1, 2)").run()).toThrow(/unique/i);
    // Deleting her account still leaves the row, with no account (on delete set null).
    old.prepare(`delete from "user" where id = 'u1'`).run();
    expect(old.prepare("select user_id from event_tickets where id = 't-0000000000000001'").get()).toEqual({ user_id: null });
  });
});
