// The outbox (migration 0035, audit section 4.4, task S-14): a row written in the caller's transaction, one worker that
// claims, sends, retries and records, the caps per recipient and in total, a claim taken back after a stopped worker,
// retention, and the deep check's reading. Every send here is a fake; nothing reaches the mail provider.
import { afterEach, describe, expect, it, vi } from "vitest";
import { beforeAccountDelete } from "./account-delete";
import { openDb, tx, type DB } from "./db";
import type { Email, EmailResult } from "./email";
import { CONFIRMATION, enqueueEmail, enqueueSubscription, enqueueUnsubscribe, KEEP_MS, retireEmails, LEASE_MS, MAX_ATTEMPTS, outboxHealth, RETRY_AFTER_MS, runOutbox, STUCK_MS, type OutboxCaps } from "./outbox";

const T0 = Date.UTC(2026, 11, 6, 12);
const CAPS: OutboxCaps = { perRecipientDay: 10, perHour: 200 };
const mail = (to = "Ana@Example.com", subject = "Hello") => ({ to, subject, text: "A line." });
const row = (db: DB, id: number) => db.prepare("select status, attempts, next_at, claimed_at, last_error, recipient from outbox where id = ?").get(id) as
  { status: string; attempts: number; next_at: number; claimed_at: number | null; last_error: string | null; recipient: string } | undefined;
const audit = (db: DB) => db.prepare("select kind, subject_id, detail from audit_log order by id").all();

/** A fake provider that records what it was given and answers with `result`. */
function provider(result: EmailResult = { sent: true }) {
  const sent: Email[] = [];
  const send = vi.fn(async (email: Email) => {
    sent.push(email);
    return result;
  });
  return { sent, send };
}
const run = (db: DB, send: (e: Email) => Promise<EmailResult>, at: number, caps = CAPS) =>
  runOutbox(db, { send, now: () => at, caps, production: true });

afterEach(() => vi.restoreAllMocks());

describe("enqueueEmail", () => {
  it("stores a row only with the change it announces: a rolled-back transaction leaves none", () => {
    const db = openDb(":memory:");
    tx(db, () => enqueueEmail(db, mail("one@x.test"), T0), "rollback");
    expect(db.prepare("select count(*) as n from outbox").get()).toEqual({ n: 0 });
    const id = tx(db, () => enqueueEmail(db, mail(" Two@X.test "), T0));
    expect(row(db, id)).toMatchObject({ status: "pending", attempts: 0, next_at: T0, recipient: "two@x.test" });
  });
});

describe("retireEmails (migration 0036)", () => {
  it("deletes only the topic's unsent rows, all of them or one address's, and never one already sent", async () => {
    const db = openDb(":memory:");
    const sent = enqueueEmail(db, { ...mail("ana@x.test"), topic: "event:e1" }, T0);
    await run(db, provider().send, T0);
    const ana = enqueueEmail(db, { ...mail("Ana@X.test"), topic: "event:e1" }, T0);
    const bea = enqueueEmail(db, { ...mail("bea@x.test"), topic: "event:e1" }, T0);
    const other = enqueueEmail(db, { ...mail("ana@x.test"), topic: "event:e2" }, T0);
    const plain = enqueueEmail(db, mail("ana@x.test"), T0);
    expect(retireEmails(db, "event:e1", " ANA@x.test ")).toBe(1);
    expect(row(db, ana)).toBeUndefined();
    expect(retireEmails(db, "event:e1")).toBe(1);
    expect(row(db, bea)).toBeUndefined();
    expect([row(db, sent)?.status, row(db, other)?.status, row(db, plain)?.status]).toEqual(["sent", "pending", "pending"]);
  });

  it("takes a row being sent too: its failure is never retried, and its settle finds nothing to record", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, { ...mail(), topic: "event:e1" }, T0);
    const send = vi.fn(async () => {
      retireEmails(db, "event:e1");
      return { sent: false, reason: "send-failed" } as EmailResult;
    });
    await run(db, send, T0);
    expect(row(db, id)).toBeUndefined();
    await run(db, send, T0 + 86_400_000);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("the worker", () => {
  it("sends a due row once and records it sent", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    const { sent, send } = provider();
    await run(db, send, T0);
    await run(db, send, T0 + 1000);
    expect(sent).toEqual([{ to: "ana@example.com", subject: "Hello", text: "A line." }]);
    expect(row(db, id)).toMatchObject({ status: "sent", attempts: 1, claimed_at: null, last_error: null });
  });

  it("retries a failed send after a growing pause, then marks it failed for good, with an audit row and no address", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    const { send } = provider({ sent: false, reason: "send-failed" });
    let at = T0;
    await run(db, send, at);
    expect(row(db, id)).toMatchObject({ status: "pending", attempts: 1, next_at: at + RETRY_AFTER_MS[0], last_error: "send-failed" });
    // Not due yet: nothing is sent before the pause is over.
    await run(db, send, at + RETRY_AFTER_MS[0] - 1);
    expect(send).toHaveBeenCalledTimes(1);
    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      // The pause after each failed try is the schedule's, growing.
      expect(row(db, id)!.next_at).toBe(at + RETRY_AFTER_MS[attempt - 1]);
      at = row(db, id)!.next_at;
      await run(db, send, at);
    }
    expect(send).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(row(db, id)).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, last_error: "send-failed" });
    expect(audit(db)).toEqual([{ kind: "outbox.failed", subject_id: String(id), detail: JSON.stringify({ attempts: MAX_ATTEMPTS, code: "send-failed" }) }]);
    expect(JSON.stringify(audit(db))).not.toContain("example.com");
    await run(db, send, at + 10 * 86_400_000);
    expect(send).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  });

  it("fails a mail refused for its address (suppressed) at once, with its audit row, and never tries it again", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    const { send } = provider({ sent: false, reason: "suppressed" });
    await run(db, send, T0);
    expect(row(db, id)).toMatchObject({ status: "failed", attempts: 1, claimed_at: null, last_error: "suppressed" });
    expect(audit(db)).toEqual([{ kind: "outbox.failed", subject_id: String(id), detail: JSON.stringify({ attempts: 1, code: "suppressed" }) }]);
    await run(db, send, T0 + 10 * 86_400_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("takes a provider that throws as a failed send, to retry", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    await run(db, async () => { throw new Error("boom"); }, T0);
    expect(row(db, id)).toMatchObject({ status: "pending", attempts: 1, last_error: "send-failed" });
  });

  it("in production, keeps a mail it couldn't send for lack of settings; elsewhere the console print is its delivery", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    const { send } = provider({ sent: false, reason: "not-configured" });
    await run(db, send, T0);
    expect(row(db, id)).toMatchObject({ status: "pending", last_error: "not-configured" });
    const dev = enqueueEmail(db, mail("b@x.test"), T0);
    await runOutbox(db, { send, now: () => T0, caps: CAPS, production: false });
    expect(row(db, dev)).toMatchObject({ status: "sent" });
  });

  it("caps one address at its day's mails: the rest are capped, never sent, while others still go", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perRecipientDay: 2 };
    const ids = [1, 2, 3].map(() => enqueueEmail(db, mail(), T0));
    const other = enqueueEmail(db, mail("bea@x.test"), T0);
    const { sent, send } = provider();
    await run(db, send, T0, caps);
    expect(ids.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "capped"]);
    expect(row(db, ids[2])!.last_error).toBe("recipient-cap");
    expect(row(db, other)!.status).toBe("sent");
    expect(sent.map((m) => m.to)).toEqual(["ana@example.com", "ana@example.com", "bea@x.test"]);
    expect(audit(db)).toEqual([{ kind: "outbox.capped", subject_id: String(ids[2]), detail: JSON.stringify({ cap: 2 }) }]);
    // A day later she can be written to again.
    const later = enqueueEmail(db, mail("ANA@example.com"), T0 + 86_400_001);
    await run(db, send, T0 + 86_400_001, caps);
    expect(row(db, later)!.status).toBe("sent");
  });

  it("holds the rest back when the hour's total is reached, without counting an attempt, and sends them when there is room", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perHour: 2 };
    const ids = ["a", "b", "c"].map((n) => enqueueEmail(db, mail(`${n}@x.test`), T0));
    const { send } = provider();
    await run(db, send, T0, caps);
    expect(ids.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "pending"]);
    expect(row(db, ids[2])).toMatchObject({ attempts: 0, next_at: T0 + 60_000 });
    await run(db, send, T0 + 60_000, caps);
    expect(row(db, ids[2])!.status).toBe("pending");
    await run(db, send, T0 + 60 * 60_000 + 1, caps);
    expect(row(db, ids[2])!.status).toBe("sent");
  });

  it("a newsletter subscribe (0040) goes to Beehiiv's sender, outside both caps, and never counts towards them", async () => {
    const db = openDb(":memory:");
    const caps = { perRecipientDay: 1, perHour: 1 };
    const utm = { source: "s", medium: "m", campaign: "c" };
    const first = enqueueEmail(db, mail("ana@x.test"), T0);
    const subs = [enqueueSubscription(db, "Ana@X.test", { utm, quiet: false }, T0), enqueueSubscription(db, "bo@x.test", { utm, quiet: true }, T0)];
    const second = enqueueEmail(db, mail("cy@x.test"), T0);
    const { sent, send } = provider();
    const subscribe = vi.fn(async () => ({ sent: true }) as const);
    await runOutbox(db, { send, subscribe, now: () => T0, caps, production: true });
    expect(subscribe.mock.calls).toEqual([["ana@x.test", { utm, quiet: false }], ["bo@x.test", { utm, quiet: true }]]);
    expect(sent.map((m) => m.to)).toEqual(["ana@x.test"]);
    expect([first, ...subs, second].map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "sent", "pending"]);
  });

  it("a newsletter row behind a mail held back by the hour's total still goes", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perHour: 1 };
    enqueueEmail(db, mail("a@x.test"), T0);
    const held = enqueueEmail(db, mail("b@x.test"), T0);
    const sub = enqueueSubscription(db, "c@x.test", { utm: { source: "s", medium: "m", campaign: "c" }, quiet: false }, T0);
    const subscribe = vi.fn(async () => ({ sent: true }) as const);
    await runOutbox(db, { send: provider().send, subscribe, now: () => T0, caps, production: true });
    expect([row(db, held)!.status, row(db, sub)!.status]).toEqual(["pending", "sent"]);
  });

  it("drops no money or system alert to the admins, gives the others a larger cap, and leaves an admin's own mail alone", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perRecipientDay: 1 };
    const alert = (kind: string) => enqueueEmail(db, { ...mail("inbox@x.test"), look: { kind } as Email["look"] }, T0);
    const applications = [1, 2, 3, 4, 5, 6].map(() => alert("admin.application"));
    const money = [alert("admin.money"), alert("admin.system")];
    const own = enqueueEmail(db, { ...mail("inbox@x.test", "Moved"), topic: "event:e1" }, T0);
    await run(db, provider().send, T0, caps);
    expect(applications.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "sent", "sent", "sent", "capped"]);
    expect([...money, own].map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "sent"]);
  });

  it("a stranger's form confirmations to an address never use up her day's cap for other mail, and are capped themselves", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perRecipientDay: 2 };
    const confirmations = [1, 2, 3].map(() => enqueueEmail(db, { ...mail("ana@x.test"), topic: CONFIRMATION }, T0));
    const event = enqueueEmail(db, { ...mail("ana@x.test", "Moved"), topic: "event:e1" }, T0);
    await run(db, provider().send, T0, caps);
    expect(confirmations.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "capped"]);
    expect(row(db, event)!.status).toBe("sent");
  });

  it("introductions to an address never use up her day's cap for other mail, and are capped themselves (SYE-59)", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perRecipientDay: 2 };
    const intros = [1, 2, 3].map((n) => enqueueEmail(db, { ...mail("ana@x.test"), topic: `introduction:${n}` }, T0));
    const event = enqueueEmail(db, { ...mail("ana@x.test", "Moved"), topic: "event:e1" }, T0);
    await run(db, provider().send, T0, caps);
    expect(intros.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "capped"]);
    expect(row(db, event)!.status).toBe("sent");
  });

  it("lead-form mail to an address never uses up her day's cap for other mail, and is capped itself (SYE-78)", async () => {
    const db = openDb(":memory:");
    const caps = { ...CAPS, perRecipientDay: 2 };
    const leads = [1, 2, 3].map((n) => enqueueEmail(db, { ...mail("ana@x.test"), topic: `lead:${n}` }, T0));
    const event = enqueueEmail(db, { ...mail("ana@x.test", "Moved"), topic: "event:e1" }, T0);
    await run(db, provider().send, T0, caps);
    expect(leads.map((id) => row(db, id)!.status)).toEqual(["sent", "sent", "capped"]);
    expect(row(db, event)!.status).toBe("sent");
  });

  it("two runs at once never send one row twice", async () => {
    const db = openDb(":memory:");
    const ids = ["a", "b", "c"].map((n) => enqueueEmail(db, mail(`${n}@x.test`), T0));
    const { sent, send } = provider();
    const slow = async (email: Email) => {
      await new Promise((r) => setTimeout(r, 5));
      return send(email);
    };
    await Promise.all([run(db, slow, T0), run(db, slow, T0)]);
    expect(sent.map((m) => m.to).sort()).toEqual(["a@x.test", "b@x.test", "c@x.test"]);
    expect(ids.every((id) => row(db, id)!.status === "sent")).toBe(true);
  });
});

describe("an erased person's Beehiiv deletion (0041, task M-8b)", () => {
  it("goes to Beehiiv's deleter, outside both caps; once done, the row is gone", async () => {
    const db = openDb(":memory:");
    const id = enqueueUnsubscribe(db, " Ana@X.test ", T0);
    expect(row(db, id)).toMatchObject({ status: "erase_queued", recipient: "ana@x.test" });
    const { sent, send } = provider();
    const subscribe = vi.fn(async () => ({ sent: true }) as const);
    const unsubscribe = vi.fn(async () => ({ sent: true }) as const);
    await runOutbox(db, { send, subscribe, unsubscribe, now: () => T0, caps: { perRecipientDay: 1, perHour: 1 }, production: true });
    expect(unsubscribe.mock.calls).toEqual([["ana@x.test"]]);
    expect([sent.length, subscribe.mock.calls.length]).toEqual([0, 0]);
    expect(row(db, id)).toBeUndefined();
  });

  it("holds a newer opt-in for the address behind a deletion still to be done, so the deletion's retry can't remove it", async () => {
    const db = openDb(":memory:");
    const gone = enqueueUnsubscribe(db, "ana@x.test", T0);
    const again = enqueueSubscription(db, "ana@x.test", { utm: { source: "s", medium: "m", campaign: "c" }, quiet: false }, T0);
    const other = enqueueSubscription(db, "bo@x.test", { utm: { source: "s", medium: "m", campaign: "c" }, quiet: false }, T0);
    const order: string[] = [];
    const subscribe = vi.fn(async (address: string): Promise<EmailResult> => (order.push(`subscribe ${address}`), { sent: true }));
    let fail = true;
    const unsubscribe = vi.fn(async (address: string): Promise<EmailResult> => (order.push(`delete ${address}`), fail ? { sent: false, reason: "send-failed" } : { sent: true }));
    await runOutbox(db, { send: provider().send, subscribe, unsubscribe, now: () => T0, caps: CAPS, production: true });
    expect(order).toEqual(["delete ana@x.test", "subscribe bo@x.test"]);
    expect(row(db, again)).toMatchObject({ status: "queued", attempts: 0 });
    fail = false;
    const later = row(db, gone)!.next_at;
    await runOutbox(db, { send: provider().send, subscribe, unsubscribe, now: () => later, caps: CAPS, production: true });
    expect(order).toEqual(["delete ana@x.test", "subscribe bo@x.test", "delete ana@x.test", "subscribe ana@x.test"]);
    expect([row(db, gone), row(db, again)?.status, row(db, other)?.status]).toEqual([undefined, "sent", "sent"]);
  });

  it("retries a failure, then stays failed with its audit row, for an admin to see", async () => {
    const db = openDb(":memory:");
    const id = enqueueUnsubscribe(db, "ana@x.test", T0);
    const unsubscribe = vi.fn(async () => ({ sent: false, reason: "send-failed" }) as const);
    let at = T0;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await runOutbox(db, { send: provider().send, unsubscribe, now: () => at, caps: CAPS, production: true });
      if (i < MAX_ATTEMPTS - 1) expect(row(db, id)).toMatchObject({ status: "erase_queued", attempts: i + 1, last_error: "send-failed" });
      at = row(db, id)!.next_at;
    }
    expect(row(db, id)).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });
    expect(audit(db)).toEqual([{ kind: "outbox.failed", subject_id: String(id), detail: JSON.stringify({ attempts: MAX_ATTEMPTS, code: "send-failed" }) }]);
    expect(outboxHealth(db, at)).toBe("stuck");
  });

  it("is taken back after a stopped worker, and is never sent as a mail or a subscribe", async () => {
    const db = openDb(":memory:");
    const id = enqueueUnsubscribe(db, "ana@x.test", T0);
    let hang!: (r: EmailResult) => void;
    const first = runOutbox(db, { send: provider().send, unsubscribe: () => new Promise((r) => (hang = r)), now: () => T0, caps: CAPS, production: true });
    await vi.waitFor(() => expect(row(db, id)?.status).toBe("erasing"));
    const unsubscribe = vi.fn(async () => ({ sent: true }) as const);
    await runOutbox(db, { send: provider().send, unsubscribe, now: () => T0 + LEASE_MS, caps: CAPS, production: true });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(row(db, id)).toBeUndefined();
    hang({ sent: false, reason: "send-failed" });
    await first;
    expect(row(db, id)).toBeUndefined();
  });

  it("waits as erase_queued and is in flight as erasing, statuses no earlier release reads", () => {
    const db = openDb(":memory:");
    for (const status of ["pending", "sending", "queued", "posting"]) {
      expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, claimed_at, created_at, updated_at) values ('unsubscribe', 'a@x.test', 's', '{}', ?, 1, 1, 1, 1)").run(status)).toThrow(/CHECK/);
    }
    for (const kind of ["email", "newsletter"]) {
      expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values (?, 'a@x.test', 's', '{}', 'erase_queued', 1, 1, 1)").run(kind)).toThrow(/CHECK/);
    }
  });
});

describe("a worker stopped mid-send (a restart)", () => {
  it("leaves its claim alone while the lease runs, then takes it back and sends it, and the old run's answer can't overwrite that", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    // The first run claims the row and never hears back: the process stopped.
    let release!: (r: EmailResult) => void;
    const hung = vi.fn(() => new Promise<EmailResult>((resolve) => { release = resolve; }));
    const first = run(db, hung, T0);
    await vi.waitFor(() => expect(hung).toHaveBeenCalledTimes(1));
    expect(row(db, id)).toMatchObject({ status: "sending", claimed_at: T0, attempts: 1 });
    const { sent, send } = provider();
    await run(db, send, T0 + LEASE_MS - 1);
    expect(sent).toEqual([]);
    await run(db, send, T0 + LEASE_MS);
    expect(sent).toHaveLength(1);
    expect(row(db, id)).toMatchObject({ status: "sent", attempts: 2 });
    // The stopped run's late failure lands on a row it no longer holds.
    release({ sent: false, reason: "send-failed" });
    await first;
    expect(row(db, id)).toMatchObject({ status: "sent", attempts: 2 });
  });
});

describe("a stopped worker's last try", () => {
  it("is not sent a seventh time: a claim lost on the last try is failed, with its audit row", async () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    db.prepare("update outbox set status = 'sending', claimed_at = ?, attempts = ? where id = ?").run(T0, MAX_ATTEMPTS, id);
    const { send } = provider();
    await run(db, send, T0 + LEASE_MS);
    expect(send).not.toHaveBeenCalled();
    expect(row(db, id)).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS, last_error: "lease-expired" });
    expect(audit(db)).toEqual([{ kind: "outbox.failed", subject_id: String(id), detail: JSON.stringify({ attempts: MAX_ATTEMPTS, code: "lease-expired" }) }]);
  });

  it("refuses any last_error but its fixed codes", () => {
    const db = openDb(":memory:");
    const id = enqueueEmail(db, mail(), T0);
    expect(() => db.prepare("update outbox set last_error = 'quota exceeded for user@example.com' where id = ?").run(id)).toThrow(/CHECK/);
  });
});

describe("retention", () => {
  it("deletes finished rows 30 days after they finished, and keeps any still to send", async () => {
    const db = openDb(":memory:");
    const done = enqueueEmail(db, mail("a@x.test"), T0);
    const { send } = provider();
    await run(db, send, T0);
    const waiting = enqueueEmail(db, mail("b@x.test"), T0);
    db.prepare("update outbox set next_at = ? where id = ?").run(T0 + 2 * KEEP_MS, waiting);
    await run(db, send, T0 + KEEP_MS - 1);
    expect(row(db, done)).toBeDefined();
    await run(db, send, T0 + KEEP_MS + 60 * 60_000);
    expect(row(db, done)).toBeUndefined();
    expect(row(db, waiting)).toBeDefined();
  });

  it("an account's deletion takes the mail to her address with it", () => {
    const db = openDb(":memory:");
    enqueueEmail(db, mail("Ana@Example.com"), T0);
    const other = enqueueEmail(db, mail("bea@x.test"), T0);
    beforeAccountDelete(db, { id: "00000000-0000-4000-8000-000000000001", email: "ANA@example.com" });
    expect(db.prepare("select id from outbox").all()).toEqual([{ id: other }]);
  });
});

describe("outboxHealth, the deep check's reading", () => {
  it("is ok while mail goes out, stuck once a row has waited past 15 minutes, and stuck for a day after one failed for good", async () => {
    const db = openDb(":memory:");
    expect(outboxHealth(db, T0)).toBe("ok");
    const id = enqueueEmail(db, mail(), T0);
    expect(outboxHealth(db, T0 + STUCK_MS - 1)).toBe("ok");
    expect(outboxHealth(db, T0 + STUCK_MS)).toBe("stuck");
    await run(db, provider().send, T0 + STUCK_MS);
    expect(outboxHealth(db, T0 + STUCK_MS)).toBe("ok");
    db.prepare("update outbox set status = 'failed', last_error = 'send-failed', updated_at = ? where id = ?").run(T0, id);
    expect(outboxHealth(db, T0 + 86_400_000 - 1)).toBe("stuck");
    expect(outboxHealth(db, T0 + 86_400_000)).toBe("ok");
  });

  it("a mail refused for its address (suppressed) is about that address, not the mail system: it never makes the check fail", async () => {
    const db = openDb(":memory:");
    enqueueEmail(db, mail(), T0);
    await run(db, provider({ sent: false, reason: "suppressed" }).send, T0);
    expect(outboxHealth(db, T0 + STUCK_MS)).toBe("ok");
    // Another mail that fails for good still does.
    const other = enqueueEmail(db, mail("b@x.test"), T0);
    db.prepare("update outbox set status = 'failed', last_error = 'send-failed', updated_at = ? where id = ?").run(T0, other);
    expect(outboxHealth(db, T0 + STUCK_MS)).toBe("stuck");
  });

  it("a capped row is a decision, not a failure", async () => {
    const db = openDb(":memory:");
    enqueueEmail(db, mail(), T0);
    enqueueEmail(db, mail(), T0);
    await run(db, provider().send, T0, { ...CAPS, perRecipientDay: 1 });
    expect(outboxHealth(db, T0 + STUCK_MS)).toBe("ok");
  });
});
