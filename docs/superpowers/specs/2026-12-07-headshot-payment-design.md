# Headshot payment: design

Date: 2026-12-07. Status: built (SYE-86), on migration 0064; the admin refund carries a reason her email gives. It is built behind `PAYMENTS_ENABLED`, against the fake Stripe only, on
the one-off payment machinery of [event tickets](2026-12-07-event-tickets-design.md) T2, once that is on main. It is the
"headshot payment" of PLAN.md phase 3 and the "Book my headshot" button of Nataša's Tiers spec §6: "Booking page with
the headshot release and $20 payment".

## Intent

A member asks for a headshot session from her account, as today, and pays $20 on Stripe's own page. The request
reaches the admins only once Stripe says the payment succeeded. An admin can refund it. The site never sees a card.

**Done when**
- With payments on, "Request my session" saves her date, time and notes on a payment row and opens Stripe Checkout in
  payment mode for `PRICE.headshot` (`src/features/membership/plans.ts`, $20). Nothing reaches `headshot_bookings`
  until the signed webhook says it is paid.
- Paid: her request is written to `headshot_bookings` as `requested`, with the payment beside it. She gets a
  confirmation email through the outbox, and the admins see it on /admin as they see a request today.
- An admin can refund a paid session from the request's row, with a reason. Refunding declines the request.
- Every step is a `logAudit` row with an Activity sentence. No card data is stored.
- With payments off, nothing changes: the request goes straight to `requested`, as now.

## Facts this rests on (main at e980329)

- `headshot_bookings` (0001): one row per member (`user_id` unique), `preferred_date`, `preferred_time`, `notes`,
  and `status` of `requested | confirmed | declined`. `bookHeadshot` (`src/features/events/events.server.ts`) upserts
  it back to `requested` on every change, and `setBookingStatus` (`src/features/admin/admin.server.ts`) is the admin's
  decision. The row is the member's, never Cal's.
- `PRICE.headshot` is 20. /membership already shows it ("Headshot $20 $20 One refresh a year included").
  `LIMITS.headshotRefreshesPerYear` is `{ guest: 0, member: 0, business: 1 }`.
- `docs/agents/cal-events.md` still says "Headshot cost is undecided (2026-11-23)". The Tiers spec (2026-12-07) and
  /membership have since set $20. This slice rewrites that rule: the price is `PRICE.headshot`, named only from there.
- Tickets T2 builds the one-off Checkout: payment mode, `price_data` from cents, a 30-minute session, a row that is its
  own small queue (`status`, `tries`, `next_at`, `lease_until`), `checkout.session.completed` / `.expired` and
  `charge.refunded` through one registration line in `webhook.server.ts`, and refunds by payment intent.

## Built on the one-off machinery, not a second copy

The headshot is the same shape as a ticket: one fixed amount, paid once, confirmed by the webhook, refundable. Captain's
ruling (2026-12-07): T2 merges as designed (migration 0057), and this slice then generalises it in its own PR:

- **The same table.** `event_tickets` gains `purpose` (`ticket | headshot`, default `ticket`), `subject` (the event
  uid for a ticket, the member's id for a headshot) and `context` (a small JSON of what the purpose needs once paid: a
  headshot's date, time and notes). These are plain column adds. There is no second table and no second queue.
- **One module, `src/features/one-off/`**, takes the shared parts out of tickets: opening the payment-mode Checkout, the
  webhook's one registration line (`applyOneOffEvent`), the worker's lease and backoff, and the refund by payment intent.
  Each purpose registers `fulfil` (a ticket writes its Cal RSVP; a headshot writes its booking) and `onRefunded`.
  Ticket rules (capacity, one ticket per address per event, the member or guest price) stay in `src/features/tickets/`.
- TWCN-10's T3/T4 are written to survive that move.

## The headshot's rules

- **Who:** `requireMember`, as today. The price is `PRICE.headshot` in cents, chosen by the server. The request carries
  only the date, time and notes.
- **Business's included refresh** (Tiers §2 table, `LIMITS.headshotRefreshesPerYear`): a Business member's first paid
  or included session in a New York calendar year needs no payment. Her request goes straight to `requested` and is
  logged as `headshot.included`. Any later session that year is $20.
- **What a payment covers:** one session. A paid request she changes (another date, or after "We couldn't fit this one
  in") stays paid and needs no second payment. Once a confirmed session's date has passed, the next request is a new
  session and is paid again.
- **States:** the payment row goes `open` → `paid` → `fulfilled` (the booking written); `open` → `expired`;
  `paid`/`fulfilled` → `refunding` → `refunded` (or `refund_failed`, an admin alert, and Refund tries again).
- **The booking:** `headshot_bookings` gains `payment_id` (null when free, included, or made before payments). The
  admin's Confirm on a request with no paid payment is refused while payments are on, unless it was included. Requests
  from before payments stay valid.
- **Admin refund:** "Refund session" on the request's row (`askConfirm`, a reason). It is `requireAdmin` and logged
  (`headshot.refunded`). It refunds in full and sets the request to `declined` in the same transaction. A new request
  after it is paid again. A refund made in Stripe's dashboard (`charge.refunded`) does the same.
- **Off:** with `PAYMENTS_ENABLED` off, the checkout route answers 404 and the account card behaves as now.
- **Erasure:** `erasePerson` nulls `email`, `name` and `context` on her payment rows. Her booking goes by cascade, as
  now. `cents` and the Stripe ids stay for the accounts.

## Email and Activity

- **Emails:** "Your headshot request is in" once paid, with the date asked for, the amount and that we'll confirm the
  time. "Your headshot payment is refunded", with the amount and the 5–10 days. Both go through the outbox.
- **Audit kinds:** `headshot.paid`, `headshot.included`, `headshot.refunded` and `headshot.refund_failed`, each with
  ids and cents only, and each with a sentence on Admin activity.

## Decisions (the default is what gets built)

1. **The included Business refresh is free with no checkout.** Default: yes, one per New York calendar year.
2. **A payment covers one session, rescheduling included.** Default: yes.
3. **No refund when she withdraws herself.** Default: an admin refunds. The account card says to write to
   info@thewomenscollective.club.
4. **An admin's decline doesn't refund by itself.** Default: no, because she picks another date on the same payment.
   Refund is its own button.
5. **The headshot release** (Tiers §6, "headshot release"): default: not in this slice. It needs the release's wording
   from the owner and comes beside the legal pages.

## Tests (written now, run once T2 is on main)

- With payments off, the request is `requested` at once and no Stripe call is made.
- With payments on, the request opens a payment-mode Checkout for `PRICE.headshot` × 100 cents, and the request never
  takes a price from the browser. No booking row exists until `checkout.session.completed` (signed) is applied.
  A replayed event writes one booking and one email.
- `checkout.session.expired` writes no booking, and her old paid booking (if any) is unchanged.
- A Business member's first session of the year opens no Checkout and is logged `headshot.included`. Her second is
  charged.
- Changing a paid request keeps its payment. A request after a past confirmed session is charged again.
- The admin's Confirm is refused on an unpaid request while payments are on.
- Refund needs an admin and a reason. It refunds once (one Stripe refund for two clicks), declines the request, logs
  it, and emails her. A failed refund is `refund_failed` with an alert, and Refund tries again.
- `charge.refunded` from the dashboard declines the request, once the worker has read the payment's refunds from Stripe and they `succeeded`.
- Erasure leaves no address or context on her payment rows (`erase-person.test.ts`).
- Every new audit kind has an Activity sentence (#182's test).
