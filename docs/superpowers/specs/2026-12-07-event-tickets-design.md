# Event tickets: design

Date: 2026-12-07. Status: design (SYE-79), built in slices T1–T4 behind `PAYMENTS_ENABLED`, against the fake Stripe only.
It is the "Ticketed events" slice that [the membership payments design](2026-12-07-membership-payments-design.md)
leaves for later, and it follows that design's names and the rules in its
[threat model](2026-12-07-membership-payments-threat-model.md).

## Intent

A visitor or a member buys one ticket to a ticketed event on Stripe's own page, at the guest price or, signed in as an
approved member, at the member price (Tiers spec §2–§3, the "Get tickets" button of §6). Her RSVP is written to Cal
only once Stripe says the payment succeeded. A ticket that can't become a seat is refunded in full, and so is every
ticket to an event that is cancelled. The site never sees a card.

**Done when**
- An admin sets a ticketed event's member and guest prices as amounts, and chooses whether tickets are sold online or
  paid at the door (#187).
- On a ticketed event that sells online, "Get tickets" opens Stripe Checkout (payment mode) at the price the server
  chose. Paying makes her Cal RSVP "Going", and she gets a confirmation email through the outbox.
- A payment whose seat can't be made (the event filled up meanwhile, was cancelled, or Cal refused it) is refunded
  automatically, and she is told. Cancelling an event refunds every paid ticket to it.
- An admin can refund one ticket from the event's RSVP list, with a reason. Each ticket event is an `audit_log` row with
  an Activity sentence.
- Erasure leaves no name or address on a ticket. No card data is stored anywhere.

## Facts this rests on (main at 81e8505f, and #187)

- **Who it's for** (#159, migration 0043): `event_settings.access` is `members | guests | ticketed`. A ticketed event
  stores `member_price` and `guest_price` as free text of 1–40 characters (`"$30"`), shown as typed by
  `EventAccessFacts`. While an event is ticketed, nobody may answer it (`notTicketed` → `TICKETS_SOON`) and guests are
  refused (`NOT_FOR_GUESTS`). Only an admin can add someone (`addAdminRsvp`).
- **Paid at the door** (#187, migration 0052 there, number to come): `event_settings.pay_at_door`, allowed only on a
  ticketed event. It shows "Pay at the door." and opens the member answer and the guest RSVP as if the event were free.
- **RSVPs live in Cal.** A member's answer is `POST community-events/<uid>/rsvps` with her name, email and status.
  Answering is by email, so writing the same answer again changes nothing. A guest answers through Cal's public RSVP
  (`sendRsvp`) and gets her manage link (`guest_rsvp_links`, 0039). Capacity and `spotsLeft` are Cal's. Cal has no
  hold, so a seat can't be reserved while she pays.
- **Payments B1–B6 and B7a** are on main:
  - `src/server/stripe.server.ts` is the only Stripe client. `stripeRequest` is exported, needs a key on every write,
    redacts its logs and is gated by `paymentsEnabled`.
  - `POST /api/stripe/webhook` checks the signature on the raw body and stores each event once in `billing_events`.
  - `billing_jobs` is the worker for subscription work, but a CHECK on `kind` limits it to four kinds.
  - The outbox carries every email. Stripe Checkout runs as a full-page redirect, with no CSP change.
- **TWCN-13 owns** `stripe.server.ts`, `webhook.server.ts` and `jobs.server.ts`, and B5 is its open work. This design
  touches them only on registration lines (below).

## Prices: from text to amounts without breaking #159 or #187

- **New columns on `event_settings`** (one migration): `member_cents` and `guest_cents`, each an integer, null or between
  0 and 100000, allowed only when `access = 'ticketed'`. Also `sell_online`, 0 or 1, allowed only when ticketed and not
  `pay_at_door`, so one event is never both.
- **Backfill in the same migration:** a text price that is exactly `$N` or `$N.NN` (for example `$30` or `$12.50`) gets
  its cents. Any other text, such as `"$15 at the door, Zelle"`, stays text only and its cents stay null.
- **The text columns stay** and become the label:
  - When an amount is set, the page shows the amount formatted from cents (`$30`, `$12.50`).
  - When it isn't, the page shows the text, as today.
  - So every event saved under #159 or #187 reads the same after the migration.
  - The editor's two price fields accept an amount (`30`, `30.00`, `$30`, `$12.50`), saved as cents with its label written
    from them (`$30`, `$12.50`), so the old readers keep working. Other text is still allowed, as a label with no cents,
    unless the event sells online: then every price given must be an amount.
  - The free text is dropped in a later migration, once nothing reads it.
- **What a ticketed event does**, from its settings:

  | Settings | The event page | Who can answer |
  | --- | --- | --- |
  | ticketed | "Tickets open soon." (today) | admin only |
  | ticketed + pay_at_door (#187) | prices, "Pay at the door." | members answer, guests RSVP, nothing is charged |
  | ticketed + sell_online, payments on, a price set | prices, **Get tickets** | buying a ticket is the RSVP |
  | ticketed + sell_online, payments off | "Tickets open soon." | admin only |

  `sell_online` needs at least one amount. A price left null means that ticket isn't sold. For example, a members-only
  ticketed workshop has no guest price, and its guests see "Members only".

## Who buys at which price

- **The server decides, never the request.** The checkout call takes only the event and, for a visitor, her name and
  email. It never takes a price, an amount or a kind of ticket.
- **Member price:** `requireMember`, so she is approved and signed in. The member price is charged to any tier but
  `guest` (`benefitsOf(tier) !== "guest"`). A Guest-tier account, a signed-out visitor, or a member whose session
  check fails pays the guest price, if there is one.
- **Guest price:** anyone, when the event has a guest price. A signed-in member is always offered the member price.
- **One ticket per person per event:**
  - Quantity is 1, with no plus-ones; bringing a friend is #184's guest invite.
  - A second checkout for the same event and the same email (or account) is refused while a paid ticket exists.
  - An open one is reused: the same Checkout URL is returned while its session lives.
- **Business free tickets (4 a year, `LIMITS.freeWorkshopTicketsPerYear`):** not in this build. A Business member pays the
  member price until a slice adds the allowance (decision 6).

## Flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as App
  participant C as Cal
  participant S as Stripe
  B->>A: POST /api/tickets/<uid>/checkout (member: session; visitor: name, email)
  A->>C: read the event fresh: scheduled, ahead, spotsLeft
  A->>A: tx: refuse a held seat; count open checkouts against spotsLeft; insert ticket (status open)
  A->>S: Checkout Session, mode=payment, price_data from cents, expires_at now+30 min, metadata ticket=<id>, Idempotency-Key ticket:<id>
  A-->>B: the session URL; the page sets location
  B->>S: pays (card only)
  S-->>B: back to /events/<slug>?ticket=<id>: "confirming your ticket" until the webhook lands
  S->>A: webhook checkout.session.completed (signed), payment_status=paid
  A->>A: tx: ticket open → paid, payment_intent and amount recorded, due for its seat
  A->>C: worker: RSVP Going (name, email): idempotent by email
  A->>A: tx: ticket paid → seated, confirmation queued in the outbox, audit row
```

- **Capacity.** Cal has no hold, so:
  1. A fresh read when Checkout opens refuses a full, cancelled or past event.
  2. The tickets still open (`status = 'open'`, session not yet expired) count against `spotsLeft`. When they would fill
     it, she is told "All the remaining seats are in someone's checkout. Try again in half an hour" (`EVENT_FULL`
     while none are left).
  3. Sessions expire after 30 minutes, Stripe's minimum.
  4. The seat is made only after payment. If Cal then answers "full" (an admin added people, or someone answered
     outside the site), the ticket is refunded in full, and she gets an email naming the refund.
- **Ticket rows are their own small queue.**
  - `billing_jobs` has a CHECK on `kind`, so widening it means rebuilding a table TWCN-13 owns. Instead, the
    `event_tickets` row carries `status`, `tries`, `next_at` and `lease_until`, with the same backoff as
    `billing_jobs` (1, 5 and 30 minutes, then hourly, 6 tries).
  - `runTicketWork` (`src/features/tickets/work.server.ts`) takes due rows under a lease, the outbox's pattern.
  - It starts from `server.ts` beside `startBillingJobs`, only while payments are on.
- **States:** `open` → `paid` → `seated`; `open` → `expired` (the session expired, or she came back without paying);
  `paid` or `seated` → `refunding` → `refunded`; `refunding` → `refund_failed` (an admin alert, and the admin's Refund
  button tries again). A `paid` ticket whose seat fails for good (6 tries, or Cal refuses the event) goes to
  `refunding` by itself.
- **Idempotency.**
  - The Checkout create carries `ticket:<id>`, and the refund carries `ticket-refund:<id>`.
  - The webhook moves `open → paid` with a conditional update, so a replay does nothing.
  - Writing the seat is Cal's answer by email, so running it twice is one RSVP.
- **The return page never trusts the redirect.** It says "Ticket confirmed" only once the row is `seated`, and before
  that "We're confirming your payment".

## Webhook and Stripe, on TWCN-13's files (registration lines only)

- **`webhook.server.ts`:** inside the existing `tx`, after the event is stored, add one line:
  `if (isTicketEvent(event)) { applyTicketEvent(db, event, now); return; }`. `isTicketEvent` and `applyTicketEvent` live in
  `src/features/tickets/`. They act on:
  - `checkout.session.completed` with `mode = payment`, `metadata.ticket` and `payment_status = paid`;
  - `checkout.session.expired`;
  - `charge.refunded` whose payment intent is a ticket's, for a refund made in Stripe's dashboard, which marks the ticket
    `refunded` and frees the seat.

  Every other event goes on as today.
- **`stripe.server.ts`:** no edit. The tickets module calls the exported `stripeRequest` with its own two calls:
  `POST /v1/checkout/sessions` in payment mode, and `POST /v1/refunds` by payment intent.
- **`jobs.server.ts`:** no edit. **`server.ts`:** one line starts `startTicketWork`.
- **Checkout parameters:**
  - `mode=payment`, `payment_method_types=[card]`, so payment is never asynchronous;
  - one `line_items[0].price_data` with `currency=usd`, `unit_amount` taken from our cents, and
    `product_data.name = "<event title>: member ticket"` (or guest ticket);
  - `customer_email` for a visitor (Stripe's receipt), with no Customer object;
  - `metadata` and `payment_intent_data.metadata` holding `ticket=<id>` and `event=<uid>`;
  - `expires_at` 30 minutes out, and success and cancel URLs on `appUrl`.

  No price or product is created in Stripe, so no lookup key is needed.
- **The restricted key** already writes Checkout Sessions and Refunds (the payments design, owner step 7). It also
  needs read access to Payment Intents, if `charge.refunded` is resolved by reading the intent. B8's dry run checks it.

## Data

`event_tickets` (new):
- `id`, `event_uid`, `user_id` (null for a visitor, `on delete set null`), `email` and `name` (null once erased or 30
  days after the event), `kind` (`member | guest`), `cents` and `currency`, the amount charged, fixed when Checkout opens;
- `checkout_session_id` (unique), `payment_intent_id` (unique), `status`, `tries`, `next_at`, `lease_until`, `last_error` (a
  fixed code), `refund_reason` (`event_cancelled | event_full | seat_failed | admin | dashboard`), `created_at`, `paid_at`,
  `seated_at` and `refunded_at`;
- `unique (event_uid, email) where status in ('open', 'paid', 'seated', 'refunding')`: one live ticket per address per event.

It holds no card data. `cents` and the Stripe ids stay for the accounts.

## Refunds and cancelled events

- **Event cancelled** (`cancelAdminEvent`):
  - In the same transaction that writes its mails and its audit row, every `paid` or `seated` ticket goes to
    `refunding` (`event_cancelled`), and open tickets go to `expired`.
  - The worker refunds each one in full.
  - The cancel mail she already gets says "your ticket is refunded in full", and no second mail is sent.
- **Admin refund:** "Refund ticket" on the event's RSVP list, confirmed with `askConfirm` and a reason. `requireAdmin`,
  `logAudit`. It refunds in full and turns her Cal answer to Can't go.
- **She can't go:** her own Can't go is allowed and frees the seat, but it doesn't refund (decision 4). The panel says
  "Tickets aren't refunded when you can't go; write to info@… if something came up".
- **Refunded in Stripe's dashboard:** `charge.refunded` marks the ticket `refunded` (`dashboard`) and turns her answer to
  Can't go.

## Email (all through the outbox)

- **Confirmation** once she is seated: the event, the date, the place, the amount, and for a visitor her manage link
  (`guest_rsvp_links`). It carries no card details.
- **Refunded:** the amount, the reason in plain words, and that it reaches her card in 5–10 days.
- **Admin alerts:** a refund that failed, and a seat that failed and was refunded. No address is in the alert.
- **Stripe's receipt:** on for tickets (decision 9).

## Erasure

- `erasePerson` nulls `email` and `name` on her tickets by account and by address, and `user_id` goes null through
  `on delete set null`. `cents`, the Stripe ids and `status` stay for the accounts, like `subscriptions`. The table is
  listed in `erase-person.test.ts` as KEPT, with that reason.
- Her upcoming seats turn to Can't go through `eraseFromCal` as today. Paid tickets aren't refunded on deletion
  (decision 8), and the confirm step names this.
- A sweep nulls `email` and `name` 30 days after an event, so a visitor's address isn't kept for good.

## Audit and Activity

These kinds are written:
- `ticket.paid` (amount, kind);
- `ticket.seated`;
- `ticket.seat_failed` (code);
- `ticket.refunded` (amount, reason; by an admin or automatically);
- `ticket.refund_failed` (code).

Each gets an Activity sentence, which #182's every-kind test enforces, for example "refunded a $30 ticket to <event>:
the event was cancelled". Rows hold ids and amounts, never an address.

## Threat model additions (rows for the threat model file, with their tests)

- **A member price taken without membership:** the server picks the price. `requireMember` and the tier are checked when
  Checkout opens, and the amount is fixed then.
- **An RSVP made without payment:** the seat is made only from `paid`, which only the signed webhook sets. The return
  URL sets nothing.
- **A replay, or the double click:** `billing_events`, the conditional state update, the unique session id, the open
  ticket reused by email, and Stripe's idempotency keys.
- **Oversell:** open tickets counted against `spotsLeft`, a 30-minute expiry, and an automatic refund when Cal answers
  full, or when the event read just before the seat is written is full (Cal's owner endpoint takes an answer past the
  capacity). A holder who said Can't go takes her seat back only past the seats others are paying for.
- **Checkout spam** (Stripe objects, cost): 10 per IP per 10 minutes, and one open ticket per address per event.
- **The address list:** the visitor's address is held only on her ticket, nulled 30 days after the event and on
  erasure.
- **Off:** the route answers 404 while payments are off. The editor's "Sell tickets online" switch is there either way and
  says that the page keeps "Tickets open soon" until card payments are on.

## Slices

- **T1, settings** (event files, after #187 lands): the migration with amounts, `sell_online`, the backfill and
  `event_tickets`; the editor's amount fields and the "Online / At the door" choice; display from cents. It takes no
  payment.
- **T2, buy:**
  - `POST /api/tickets/<uid>/checkout` (in `API_ROUTES`; size and caller checked first);
  - "Get tickets" on the event panel for visitors and members;
  - the webhook registration line;
  - the worker that writes the seat;
  - the confirmation email and the return page;
  - the fake Stripe gains payment-mode sessions.
- **T3, refunds:** the event cancel, a full event, a failed seat, the admin's Refund ticket, `charge.refunded`, and the
  refund email.
- **T4, data:** erasure, the 30-day sweep, Activity sentences (each kind ships with the slice that first writes it) and
  the threat model rows.

## Decisions (the default is what gets built unless the Captain or the owner says otherwise)

1. **Amounts in cents beside the text, with the text kept as the label until a later drop.** Default: yes.
2. **Online and at the door are exclusive per event.** Default: yes, enforced by a CHECK.
3. **One ticket per person per checkout, with no plus-ones.** Default: yes.
4. **No refund when she says Can't go herself; an admin can refund.** Default: yes.
5. **A full event after payment is refunded automatically, rather than oversold.** Default: refund.
6. **Business's 4 free workshop tickets:** default: not in this build; Business pays the member price.
7. **Members' early access for the flagship and awards night (§3):** default: not in this build.
8. **No refund on account deletion; the confirm step says so.** Default: yes.
9. **Stripe's own receipt email on for tickets, beside our confirmation.** Default: on.
10. **No date gate:** tickets sell whenever `PAYMENTS_ENABLED` is on. "Nothing is charged before 1 January 2027" is about
    dues (§5). Default: yes. The owner may want tickets online only after launch, which is when she turns payments on.
11. **Guest-tier accounts pay the guest price.** Default: yes, because the Tiers table gives Guest the guest price.
12. **Sales tax:** as for dues, open for the accountant. Prices are tax-inclusive, and nothing is collected.
