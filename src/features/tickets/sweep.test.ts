// A ticket's buyer name and address go 30 days after its event (SYE-79, slice T4): the amount, status and Stripe ids
// stay for the accounts, and a ticket the worker still needs keeps them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { sweepTicketDetails, TICKET_KEEP_DAYS } from "./sweep.server";

const NOW = Date.parse("2026-12-10T12:00:00Z");
const DAY = 24 * 60 * 60_000;
let db: DB;
let n = 0;

function ticket(event: string, status: string, createdDaysAgo: number, expiresAt = 0) {
  const id = `ticket-${String(++n).padStart(10, "0")}`;
  db.prepare("insert into event_tickets (id, event_uid, email, name, kind, cents, status, created_at, expires_at, payment_intent_id) values (?, ?, ?, 'Vera V', 'guest', 3000, ?, ?, ?, ?)")
    .run(id, event, `v${n}@x.test`, status, NOW - createdDaysAgo * DAY, expiresAt, status === "open" || status === "expired" ? null : `pi_${n}`);
  return id;
}
const details = () => (db.prepare("select event_uid, status, email is not null as email, name is not null as name, cents, payment_intent_id is not null as intent from event_tickets order by id").all())
  .map((r) => ({ ...r }));
const swept = () => db.prepare("select actor_id, detail from audit_log where kind = 'ticket.details_swept'").all().map((r) => ({ ...r }));

beforeEach(() => {
  db = openDb(":memory:");
  n = 0;
});

describe("the 30-day sweep", () => {
  it("clears who bought a settled ticket once its event ended over 30 days ago, and keeps what the accounts need", async () => {
    for (const status of ["seated", "refunded", "refund_failed", "expired", "paid", "refunding"]) ticket("old", status, 60);
    ticket("old", "open", 60, NOW + 10 * 60_000);
    ticket("recent", "seated", 60);
    ticket("new", "seated", 10);
    const ended = vi.fn(async (uids: string[], cutoff: number) => {
      expect(cutoff).toBe(NOW - TICKET_KEEP_DAYS * DAY);
      return uids.filter((u) => u === "old");
    });
    expect(await sweepTicketDetails(db, NOW, ended)).toBe(4);
    // Only tickets older than the limit can be candidates: one made 10 days ago is never asked about.
    expect(ended).toHaveBeenCalledWith(["old", "recent"], NOW - TICKET_KEEP_DAYS * DAY);
    expect(details()).toEqual([
      ...["seated", "refunded", "refund_failed"].map((status) => ({ event_uid: "old", status, email: 0, name: 0, cents: 3000, intent: 1 })),
      { event_uid: "old", status: "expired", email: 0, name: 0, cents: 3000, intent: 0 },
      // The worker still needs her address: a paid seat, a refund under way, an open page.
      { event_uid: "old", status: "paid", email: 1, name: 1, cents: 3000, intent: 1 },
      { event_uid: "old", status: "refunding", email: 1, name: 1, cents: 3000, intent: 1 },
      { event_uid: "old", status: "open", email: 1, name: 1, cents: 3000, intent: 0 },
      { event_uid: "recent", status: "seated", email: 1, name: 1, cents: 3000, intent: 1 },
      { event_uid: "new", status: "seated", email: 1, name: 1, cents: 3000, intent: 1 },
    ]);
    expect(swept()).toEqual([{ actor_id: null, detail: JSON.stringify({ tickets: 4, events: 1 }) }]);
    expect(JSON.stringify(swept())).not.toMatch(/@|Vera/);
  });

  it("expires an abandoned page whose expiry Stripe never delivered (payments off), and clears it, keeping its Stripe ids", async () => {
    ticket("old", "open", 60, NOW - 59 * DAY);
    db.prepare("update event_tickets set checkout_session_id = 'cs_1'").run();
    ticket("old", "open", 60, NOW + 10 * 60_000);
    expect(await sweepTicketDetails(db, NOW, async (uids) => uids)).toBe(1);
    expect(db.prepare("select status, email is null as gone, checkout_session_id from event_tickets order by id").all().map((r) => ({ ...r })))
      .toEqual([{ status: "expired", gone: 1, checkout_session_id: "cs_1" }, { status: "open", gone: 0, checkout_session_id: null }]);
  });

  it("asks Cal nothing and logs nothing when there is nothing to clear, and leaves an event Cal can't answer for", async () => {
    const ended = vi.fn(async () => [] as string[]);
    expect(await sweepTicketDetails(db, NOW, ended)).toBe(0);
    expect(ended).not.toHaveBeenCalled();
    ticket("unknown", "seated", 60);
    expect(await sweepTicketDetails(db, NOW, ended)).toBe(0);
    expect(details()[0]).toMatchObject({ email: 1, name: 1 });
    expect(swept()).toEqual([]);
  });
});
