# Membership payments: threat model (as merged)

SYE-77, written 2026-12-07 against `main` after slices B1–B4 and B6 (#175, #178, #186), B7a (standing) and the stored subscription price (#191). It covers the
payments code as it is on `main` today, every slice through B7b included. The design is
[2026-12-07-membership-payments-design.md](2026-12-07-membership-payments-design.md), and the threat model follows its
names. Each row gives the asset or entry point, what could go wrong, what stops it in the code, and the test that proves it.
The test is named as `file` › "test name". Anything a test can't prove before launch is listed for B8's live dry run.

## Assets

| Asset | Where it lives | Who may touch it |
| --- | --- | --- |
| The club's Stripe key (`MEMBERSHIP_STRIPE_SECRET_KEY`) | The server's environment only, read in `src/server/stripe.server.ts` | The server, through `stripe.server.ts` only. In production it must be a restricted live key (`rk_live_`) |
| The webhook signing secret (`MEMBERSHIP_STRIPE_WEBHOOK_SECRET`) | The server's environment | `verifySignature` only |
| Card data | Stripe only. Checkout (setup mode) is a full-page redirect, and no card number, expiry or CVC ever reaches the app | Nobody here |
| Money: charges, the first-charge date, coupons, cancellations | Stripe, driven by `billing_jobs` | The job worker, on a decision or event the server made |
| A member's tier (paid access) | `profiles.tier`, `tier_source` | `applySubscription` (from Stripe's state, only while `tier_source = 'payment'`) and an admin |
| Which price she is charged | `planFor` from her standing, `PLANS` by lookup key | The server alone, never the request |
| The price she is quoted | `subscriptions.price_cents` and `currency`, written from Stripe's subscription item at the start and on each sync | `applySubscription` only; read through `subscriptionPrice` |
| Billing rows (`billing_customers`, `billing_setups`, `billing_jobs`, `subscriptions`, `billing_events`, `billing_reminders`) | SQLite | The server. They hold Stripe ids, never an address or a name |
| Her address in billing mail | `outbox` (payment and renewal emails) | The outbox worker, under its caps |
| The step-5 pay link | Her thank-you email, and the answer to her own signed-in application | Whoever holds the link. It is signed, scoped to one application and plan, and expires after 30 days |

## Entry points

### `POST /api/stripe/webhook` (`src/features/billing/webhook.server.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| A forged or replayed event sets a tier or sends mail | The signature is checked on the raw bytes before parsing, in constant time, among several `v1` signatures, within 5 minutes (`SIGNATURE_TOLERANCE_S`) | `webhook.test.ts` › "refuses an unsigned, mis-signed, stale or future event before reading it as JSON, and stores nothing"; › "checks a signature among several, in constant time, on the raw bytes" |
| An oversized body exhausts memory | `Content-Length` over 1 MB, or missing, is refused before the body is read | `webhook.test.ts` › "refuses a body of unknown size or over 1 MB from its Content-Length alone" |
| A duplicate or retried event acts twice | `billing_events` stores each `evt_` id once, and a stored event does nothing | `webhook.test.ts` › "stores each event once, and queues one sync per subscription while one waits"; `schema.test.ts` › "store each Stripe event once by its id" |
| The event's own copy of a subscription is trusted, or events arrive out of order | Events only queue `sync_subscription`, which reads the subscription from Stripe as it is now | `webhook.test.ts` › "records a started subscription's state … read from Stripe, not from the event"; › "ends in Stripe's current state whatever order the events arrive in" |
| Cross-site requests, or the PIN blocks Stripe | It is in `CSRF_EXEMPT` and `OPEN_APIS` by the Captain's decision. The signature is its authentication, and Stripe sends no cookie for a request to ride on. Nothing else near it is exempt | `webhook.test.ts` › "is in CSRF_EXEMPT and open past the PIN, and nothing else near it is"; `security-headers.test.ts` › "CSRF middleware leaves … Stripe's webhook to their own checks"; `route-walk.test.ts` › "exempts only those three routes, not their neighbours" |
| The route is live while payments are off | It answers 404 while `PAYMENTS_ENABLED` is off, and 503 without the secret | `webhook.test.ts` › "answers 404 while payments are off, and 503 without the webhook secret" |
| A failure inside loses an event | The response is 500, so Stripe retries | `webhook.test.ts` › "answers 500 when storing fails, so Stripe sends it again" |
| A subscription or price that isn't ours sets a tier | An unknown subscription changes nothing. A price that is neither one of our lookup keys nor carries our `plan` metadata gives no tier | `webhook.test.ts` › "changes nothing for a subscription that isn't ours"; › "gives no tier for a price that is none of ours" |
| A payment-failed email floods her, or nags about a paid invoice | One email per invoice for as long as its events are kept (90 days). None once `invoice.paid` is stored, and `invoice.paid` retires one not yet sent. The only link allowed is Stripe's `invoice.stripe.com` page (`HOSTED_INVOICE`) | `sweep.test.ts` › "sends one email per invoice across Smart Retries …"; › "takes back an email not yet sent once the invoice is paid"; › "sends none for an invoice already paid when its failure arrives late" |

### `POST /api/billing/setup` and `GET /api/billing/setup-status` (`setup-routes.server.ts`, `setup.server.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| Saving a card on someone else's application, or for another plan | The pay link is `<application>.<plan>.<expiry>.<HMAC>` under the app's secret (`pay-link.server.ts`), compared in constant time. Signed out, it is only ever emailed to the address applied with | `setup.test.ts` › "names its application and plan, and refuses one forged, changed or expired"; › "sends the link signed out only to the address applied with, so a stranger never gets one for her address" |
| Picking a cheaper price in the request | `planFor` picks the price on the server from her standing. The request carries only `t` and `period` | `setup.test.ts` › "picks the price on the server: founder Business for a founding member, never from the request"; `plans.test.ts` › "refuses a plan handed to the server that her standing doesn't allow" |
| A card saved on a declined or duplicate application | Refused with 409 `CLOSED` | `setup.test.ts` › "refuses a declined application and one closed as a duplicate" |
| Checkout opened in bulk (Stripe objects created, cost) | 10 per client IP per 10 minutes, and one customer per application however often it is opened | `setup.test.ts` › "keeps one Stripe customer per application, however many times she opens it" |
| The status endpoint used as an oracle or a flood | 400 per IP per 10 minutes. It says "saved" only after the signed `setup_intent.succeeded` event | `setup.test.ts` › "limits the return page's status checks per client"; › "is saved once the event arrives, and the return page says so then, not before" |
| A card is recorded from the redirect rather than from Stripe | The card is recorded only from the signed event, checked against the setup's customer, the setup's id and its creation time | `setup.test.ts` › "ignores an intent whose customer isn't the setup's"; › "never saves a card on a setup that reused a removed application's id" |
| An old card is charged after she saves a new one | A newer card supersedes older ones by Stripe's event time | `setup.test.ts` › "supersedes her older card …"; › "keeps the card saved last current when Stripe's events arrive in the other order" |
| Charging before approval | Checkout runs in setup mode: nothing is charged | `setup.test.ts` › "opens Checkout for her plan at the period she picked, and charges nothing" |

### Her billing page (`account.server.ts` through `billing/fns.ts`, `/account/billing`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| Someone reads or changes another member's billing | Every function is `requireSession` and acts only on the caller's own subscription and customer, never an id from the request (none takes an input) | `account.test.ts` › "is hers alone: signed out, every read and change is refused" |
| Billing is live while payments are off | The read says nothing and every change answers 404 | `account.test.ts` › "says nothing about billing while payments are off, and every change is refused" |
| She is quoted a price other than her own | Her price is read through `subscriptionPrice` and formatted with `formatPrice`, never from `PLANS` | `account.test.ts` › "quotes the price her subscription was made at, not today's plan" |
| A cancellation that ends inside the Member monthly minimum, or a promise of no more charges while it lasts | `cancel_at` is the later of the period's end and `minimum_until`. The page, the confirmation and the email say that monthly payments continue until then | `account.test.ts` › "never ends Member monthly inside its 3-month minimum" |
| Cancel, keep, cancel again is replayed by Stripe as the first request and renews anyway | Each idempotency key carries how many times the opposite change has happened to the subscription | `account.test.ts` › "ends at the end of what she has paid for, keeps her tier until then, emails the date, and takes it back" |
| An upgrade picks its own price, or grants Business before it is paid for | `planFor` on the server picks Business (founder Business for the founding cohorts). Stripe's `pending_if_incomplete` keeps the old price until the prorated invoice is paid, and her tier follows only Stripe's answer | `account.test.ts` › "moves Member to Business …"; › "gives the founding cohorts founder Business …"; › "leaves her on Member when Stripe can't collect the upgrade" |
| A failed upgrade blocks her retry for a day, or a retry and the failed try's invoice both get paid | The key counts the failed tries (`billing.upgrade_pending` rows), so a retry is a new request, and the failed try's open invoice is voided before it. Its payment email is retired then and on `invoice.voided`, and a failure event arriving later sends none | `account.test.ts` › "tries again with a new request once her card is fixed, voiding the failed try's invoice so it's paid once" |
| Calls to Stripe in bulk | 10 changes or portal openings per member per 10 minutes, plus Stripe's idempotency keys | the shared `rateLimit` |
| The portal opens on the wrong customer | Her subscription's customer is used, else her account's. Cancellation and plan switching are off in the portal's configuration, which the contract run checks | `account.test.ts` › "opens the portal for her subscription's customer" |

### Admin decisions and standing (`admin.server.ts` → `billingDecision`, `standing.server.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| A member sets her own tier or standing | Every write is `requireAdmin` and one `logAudit` row in the same transaction. Tier from payment applies only while `tier_source = 'payment'` | `standing.server.test.ts` › "is admin only, reads and writes alike"; `webhook.test.ts` › "leaves an admin's tier alone"; `start.test.ts` › "leaves a tier source or a member tier an admin set …" |
| A double approval or a retried job charges twice | `start:<user>:<audit row>` keys, the `starting` claim (`subscriptions_live`: one live subscription per member) and Stripe's idempotency key | `start.test.ts` › "retries a start Stripe couldn't answer, resuming the same claim, and makes one subscription"; › "finds what a start made before its worker stopped …"; `schema.test.ts` › "give a member at most one live subscription, the start's claim included" |
| Approve, then undo, still bills | Undoing voids a queued start or queues `cancel_now`. A start that Stripe answers after the undo is cancelled at once | `start.test.ts` › "voids a start not yet run …"; › "cancels a subscription already started …"; › "cancels a start Stripe answers only after she was declined …" |
| A charge before 1 January 2027 | `trial_end = PAID_FROM`, or `FOUNDING_TRIAL_END` for the founding cohorts | `start.test.ts` › "charges nothing before 1 January 2027 …"; `plans.test.ts` › "charge nothing before midnight in New York on 1 January 2027 …" |
| The first-year coupon used twice | `first_year_used_at`, recorded with the start | `start.test.ts` › "applies the first-year coupon once per person, recorded with the start" |
| The wrong card is charged | Only a card saved for the plan she was approved on, never one that already started a subscription | `start.test.ts` › "charges only a card saved for the plan she was approved on"; › "never starts again from a card that already started a subscription …" |
| A start charges a price she never confirmed, or grants one she no longer qualifies for (a cohort cleared or given, a coupon used, between her card and her approval) | Step 5 keeps the price it quoted on the setup (`billing_setups.terms`, 0065: list amount, currency, offer). `startIfOwed`, the start's claim and the transaction just before Stripe is called (a retry included) compare the plan, amount and offer with what `planFor` and `planOffer` give her now (`changedTerms`, `holdForTerms`); either way it differs, nothing starts, the card stays, one `billing.reconfirm_asked` row and one email with a fresh pay link go to the address of the application the card was saved on, step 5 says both prices, and the admin's application says she is waiting. Saving her card again records the new terms and starts. A Stripe price whose amount is not `PLANS`'s is refused (`price-mismatch`) | `account.test.ts` › "a start never charges a price she did not confirm (the re-confirm ruling)" (lost, lost signed out, gained, a changed list price, checked again when the start runs and on a retry, a Stripe price that differs, asked once, unchanged); `e2e/payments.spec.ts` › "8. a founder whose cohort is cleared …" |

### Admin payment actions (`billing-actions.server.ts`, the `refund` and `cancel_now` jobs)

| Threat | What stops it | Proof |
| --- | --- | --- |
| A member, or anyone but an admin, refunds, cancels or grants a trial | Each action is `requireAdmin`'s, refused while payments are off, and one `logAudit` row in its transaction | `billing-actions.server.test.ts` › "is an admin's only, and nothing while payments are off" |
| A refund outside the rule (after 14 days, a monthly plan, twice) | `REFUND_DAYS` from the stored payment, yearly only, once; whether she attended an included event is the admin's stated answer, logged | › "offers no refund after 14 days, for a monthly plan, or without the admin's answer"; › "logs the admin's exception when she has attended an included event" |
| A refund of a payment other than the one the admin saw | The job's payload snapshots the invoice (id, paid time, amount) and refunds nothing when Stripe's invoice differs | › "refunds nothing when the invoice no longer matches what the admin saw" |
| A retried job refunds twice | Each call carries the job's idempotency key (`<root>:refund`, `<root>:cancel`) | › "refunds her yearly payment in full once, ends her subscription and makes her a guest" |
| A refund gives back a trial's $0 invoice or an upgrade's proration instead of the year she paid for | The stored payment (`latest_paid_*`) is only a paid invoice above $0 whose `billing_reason` is `subscription_create` or `subscription_cycle` (TWCN-18) | `billing-actions.server.test.ts` › "offers none on the free time's $0 invoice, then the 1 January payment once it is paid"; › "gives back the year she paid for, not an upgrade's proration paid after it" |
| The first-year coupon is charged on another plan (an upgrade during the free time) | Every sync takes it off a live subscription that is no longer on Member yearly (`keepsCouponOffPlan`, `deleteDiscount`, one key per subscription) | `account.test.ts` › "takes the first-year coupon off an upgrade during the free time, so 1 January charges Business's $450 (MEM-3)" |
| Her membership ends but the money never comes back | The subscription ends only once Stripe says the refund succeeded; a pending one is looked at again, a failed one leaves her subscription | › "ends her subscription only once Stripe says the refund succeeded"; › "cancels once a pending refund succeeds" |
| A Code of Conduct cancel keeps charging, or a card saved meanwhile is charged later | `cancel_now` ends it today with no refund; a start never runs from a card saved while that subscription was live | › "ends her subscription today with no refund, while she stays an approved member"; › "never charges a card saved while the ended subscription was live" |
| A Business trial month outlives itself or overwrites a tier set since | The hourly sweep hands back the tier, only while it is still the trial's | › "gives Business for a calendar month, then the sweep hands her tier back to her payment"; › "puts back the tier an admin had set, ends early on request, and keeps a tier an admin changed meanwhile" |

### Background work: jobs, sweep and outbox (`jobs.server.ts`, `sweep.server.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| A stalled or doubled worker | A 2-minute lease, a taken-back lost job, `MAX_TRIES` 6 retried only for codes `retryable` allows, and `failed` with an audit row and an admin alert that names no address | `webhook.test.ts` › "retries a call Stripe may answer next time …"; › "stores the same decision once, and takes back a job its worker lost"; `start.test.ts` › "gives up after a refusal that can't change, releases the claim and tells the admins" |
| Reminder spam: two sweeps, two processes, a stale list | `billing_reminders` is written in the enqueue's transaction, and eligibility is rechecked as it is written | `sweep.test.ts` › "sends one reminder 14 days out, whatever number of sweeps run …" |
| A reminder after a cancel | `applySubscription` retires an unsent reminder on `cancel_at`, a pause or an end | `sweep.test.ts` › "is retired when she cancels, or the subscription ends, before it goes" |
| Mail while payments are off | The sweep queues nothing | `sweep.test.ts` › "sends nothing while payments are off" |
| Mail floods one address | The outbox's per-recipient day cap applies to billing mail too | `sweep.test.ts` › "goes through the outbox's caps, and leaves with her account" |
| Card details in mail | Emails carry the date, the amount, Stripe's hosted page and the club's address, and nothing of the card | `sweep.test.ts` (body assertions against card words) |
| A renewal reminder quotes today's price to someone on an older one | The reminder quotes the price stored from her Stripe subscription item (migration 0052), never `PLANS`, and names no amount when none is stored. The database refuses a negative amount or a malformed currency | `sweep.test.ts` › "quotes the price her subscription was made at, never today's PLANS …"; `price.test.ts` › "stays what her Stripe price says after the club's price changes …"; › "is refused by the database when it isn't an amount or a currency" |
| `billing_events` grows forever | Rows older than 90 days are purged daily | `sweep.test.ts` › "removes events older than 90 days and keeps newer ones, payments on or off" |

### `src/server/stripe.server.ts` (the only Stripe client)

| Threat | What stops it | Proof |
| --- | --- | --- |
| The key or ids leak through logs or URLs | The key, version and idempotency key travel only as headers. Failures are one log line of status and fixed code, never Stripe's text, a key, an id or an address | `stripe.server.test.ts` › "sends the key, the pinned version and the idempotency key as headers, never in the address"; › "is a timeout or a network failure when there is no answer, and logs no key, id or address" |
| A write without idempotency | A write is refused without a key, and a read with one | `stripe.server.test.ts` › "refuses a write without an idempotency key or with a blank one, and a read with one" |
| A hung Stripe call holds a request | `STRIPE_TIMEOUT_MS` (10 s) covers the answer and body together | `stripe.server.test.ts` › "is a timeout or a network failure …" |
| A wrong key in production | With `PAYMENTS_ENABLED` on in production, the server refuses to start without `rk_live_` and `whsec_`, or with the stand-in's URL | `secret.test.ts` (the `rk_live_` cases); › "refuses the stand-in's address, payments on or off, and ignores a blank one" |
| Payments code runs while off | `paymentsEnabled` gates every call ("disabled") | `stripe.server.test.ts` › "answers disabled while payments are off, and not-configured without a key, sending nothing"; `start.test.ts` › "does nothing while payments are off" |

### The club's Stripe account (`docs/STRIPE-SETUP.md`, `scripts/stripe-contract.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| The owner's setup guide drifts from the code (a price, the coupon, an event, the webhook's address or API version) | The guide's tables and lists are compared with `PLANS`, `WEBHOOK_EVENTS` and `STRIPE_VERSION` | `stripe-setup-doc.test.ts` |
| The account drifts from the code: a wrong price, a missing event, a portal that can cancel | `stripe-contract.ts` reads the account with a read-only key and fails on any difference | `contract.test.ts` › "fails a price at the wrong amount, interval or plan, or missing"; › "fails a webhook missing an event, on another version or address, and a portal that can cancel" |
| The check runs on the live account by mistake, or prints the key | It refuses a live key without `--live` and prints no key or id | `contract.test.ts` › "refuses to run without a key or the site, and a live key without --live, calling nothing"; › "prints a pass/fail line per check and exits 1 on a failure, never printing the key" |

### The browser (CSP)

| Threat | What stops it | Proof |
| --- | --- | --- |
| Stripe scripts or frames on our pages (card fields under our origin) | No Stripe origin is in the CSP. Checkout is a top-level navigation | `security-headers.test.ts` › "is what SECURITY_HEADERS sends; the map's tiles and Luma's frame are the only third-party origins" |

### Erasure (`erase-person.ts`, `account-delete.ts`)

| Threat | What stops it | Proof |
| --- | --- | --- |
| Billing continues after she is gone | Queued starts are voided. `cancel_now` carries only Stripe ids, and a start still in flight is cancelled by its claim | `start.test.ts` › "cancels her subscription at Stripe after she is gone" |
| Billing rows identify her after erasure | Rows keep Stripe ids only (`on delete set null`). Her outbox mail is deleted with her address | `erase-person.test.ts` (table walk: billing rows in ERASED/KEPT); `schema.test.ts` › "leave a deleted member's subscriptions and customer as rows that name no one"; `webhook.test.ts` › "names no one in a deleted member's rows, and a later event about her subscription still lands" |

### Tickets sold online (`src/features/tickets/`, SYE-79, slices T2 to T4)

One ticket is one `event_tickets` row, from the moment Checkout opens in payment mode. The design is [2026-12-07-event-tickets-design.md](2026-12-07-event-tickets-design.md).

| Threat | What stops it | Proof |
| --- | --- | --- |
| A member price taken without membership, or a price picked in the request | `ticketPrice` picks it on the server: the member price only for a signed-in approved member whose tier isn't Guest. The amount is fixed when Checkout opens, and a paid session whose amount isn't the ticket's is never taken | `tickets.test.ts` › "is the member price for an approved member of a paid tier, and the guest price for anyone else"; › "doesn't take a paid session whose amount isn't the ticket's, but logs it and tells the admins; a declined card leaves it open" |
| An RSVP made without paying, or from the return address | The seat is written only from `paid`, which only the signed `checkout.session.completed` sets. The return page's `GET /api/tickets/<id>` reads a state and writes nothing | `tickets.test.ts` › "marks it paid only from Stripe's signed event, once, and an expired page frees its seat"; `rsvp.test.tsx` › "asks how her ticket stands until it is saved, then says she is going" |
| A replay or a double click charges or seats twice | `billing_events` stores each event once. The update is conditional on status. An open page is given back only to the buyer who opened it. One live ticket per address per event (`event_tickets_live`). Stripe calls are keyed `ticket:<id>` | `tickets.test.ts` › "gives the same page back while hers is open, and refuses a second ticket once she has one"; › "refunds a payment that lands after its page expired and she opened another, and keeps the other" |
| Oversell | Tickets in an open checkout, or paid and waiting for their seat, count against Cal's spots. A page holds its seat for 30 minutes. Cal answering full after payment means a full, automatic refund | `tickets.test.ts` › "counts the tickets still in someone's checkout against Cal's spots, until their 30 minutes are up"; › "refunds in full, and says why, when Cal answers that the event filled up meanwhile" |
| Checkout spam (Stripe objects, cost, seats held) | 10 openings per client IP per 10 minutes, and one open page per address per event | `tickets.test.ts` › "gives the same page back while hers is open, and refuses a second ticket once she has one" |
| A visitor's typed address overwrites someone's RSVP | A typed address that already has an answer on the event is refused (409 `RSVP_EXISTS`). If one appears before her payment lands, the payment is refunded | `tickets.test.ts` › "won't sell a visitor a ticket over an answer her address already has on the event; a member buys as herself"; › "refunds a guest whose typed address already had another answer by the time she paid" |
| The status endpoint used as an oracle or a flood | 400 checks per IP per 10 minutes. The ticket id is unguessable, and only `confirming`, `confirmed`, `refunding`, `refunded` or `unknown` is said | `tickets.test.ts` › "marks it paid only from Stripe's signed event, once, and an expired page frees its seat" |
| Live while payments are off | Both routes answer 404 while `PAYMENTS_ENABLED` is off, and the page reads "Tickets open soon" | `tickets.test.ts` › "is off while payments are off, and asks a visitor for her name and address"; `cal.server.test.ts` › "tickets on sale (SYE-79): the page says so only while card payments are on; the editor always sees the switch" |
| A visitor's address kept for good (the address list) | Her name and address are held only on her ticket. `erasePerson` nulls them by account and by address. The daily sweep nulls them on settled tickets 30 days after the event, whether or not payments are on. An open page past its time is expired first, since Stripe's expiry never arrives while payments are off. A ticket the worker still needs (an open page in its time, paid, refunding) keeps them until it is settled. A signed-in buyer's ticket is also found by her account, so a cleared address never sells her a second one The worker reads the address again before each email | `sweep.test.ts` › "clears who bought a settled ticket once its event ended over 30 days ago, and keeps what the accounts need"; › "expires an abandoned page whose expiry Stripe never delivered (payments off), and clears it, keeping its Stripe ids"; `tickets.test.ts` › "refuses a signed-in buyer a second ticket even once the 30-day sweep has cleared her first one's address"; `erase-person.test.ts` (table walk: `event_tickets` in ERASED); `tickets.test.ts` › "sends nothing to an address erased while Cal was writing her seat" |
| A cancelled event keeps the money, or a page stays payable after the cancel | The cancel queues every paid or seated ticket for a full refund in the transaction that stores its mails, marks unpaid pages, and asks Stripe to expire the open ones. A payment still made on one is refunded at once, with its own email | `event-mail.test.ts` › "a cancel refunds every ticket paid online, and her cancel mail says so, one paid but not yet on Cal's list too (SYE-79)"; `tickets.test.ts` › "closes a cancelled event's open payment pages at Stripe, and refunds one paid before it closed, telling her" |
| A refund by someone other than an admin, or one with no record | Refund ticket runs `requireAdmin`, takes a reason code only, and logs `ticket.refund_queued` with the admin. The refund is done only when Stripe's refund object says `succeeded` | `tickets.test.ts` › "Refund ticket: an admin's, with a reason, refunds in full, gives her seat back and tells her"; › "never takes Stripe's word on a charge for the worker's own refund still pending, even with its answer lost" |
| A refund made in Stripe's dashboard leaves her seated, or a partial one blocks the rest | `charge.refunded` keeps Stripe's running total on the ticket. In full, the ticket is queued, and refunded with her seat released only once the payment's refunds read from Stripe `succeeded` (a pending one is read again, a failed one leaves `refund_failed` and tells the admins); in part, a later refund asks only for what is left. One that arrives before its payment is kept and applied when the payment is recorded | `tickets.test.ts` › "takes a full refund made in Stripe's dashboard: refunded, she is told, and her seat is given back once"; › "refunds only what Stripe's dashboard left, after a partial refund, and says that amount in the cancel"; › "applies a dashboard refund Stripe tells of before the paid Checkout, and never seats that ticket" |
| A dashboard refund made while the worker's own waits makes Stripe refuse the worker's, raising a false alert and keeping her seat (TIX-2) | A refused refund with no refund id of its own is checked against the payment's refunds (`confirmRefunded`): covered is `refunded` and released, pending waits, anything else is `refund_failed` with the refusal's code | `tickets.test.ts` › "takes a dashboard refund made while an admin's waited as done, when Stripe then refuses hers (TIX-2)" |
| A refund Stripe called done fails later (a closed card), and the site says refunded (TIX-3) | `refund.failed` puts a `refunded` one-off row back to `refund_failed`, less the failed amount, with its purpose's admin alert; on any other payment (a membership's) the admins get `refundFailedAlert`'s mail. Neither names a person | `tickets.test.ts` › "puts a refunded ticket back to the admins when Stripe's refund fails afterwards (TIX-3)"; `webhook.test.ts` › "tells the admins of a membership refund that failed after Stripe called it done (TIX-3)" |
| A pending refund given up on while Stripe can still pay it (TIX-4) | Pending refunds, one-off and membership, are read again for 46 days, past the 45 Stripe keeps one pending, so the last word is Stripe's | `tickets.test.ts` › "tells the admins when a pending refund fails, or is still pending after 46 days (TIX-4: past Stripe's own 45)" |
| A disputed charge goes unseen (ruling 4) | `charge.dispute.created` sends the admins one mail and one `billing.disputed` audit row, with the amount, the reason, the due date and the dispute's id, naming no one. Nothing else changes | `webhook.test.ts` › "tells the admins of a disputed charge, once, naming no one, and changes nothing else (ruling 4)" |
| A refunded ticket keeps her seat, its call link, or takes a newer ticket's answer | The release turns her Cal answer to Can't go after the seat write, retires her unsent move mails, and skips an answer that another paid ticket of hers holds | `tickets.test.ts` › "gives back a seat only after a seat being written as the dashboard refund lands, never before it"; › "leaves her answer alone when a ticket she paid for after a refund holds it"; `cal.server.test.ts` › "a refunded ticket's seat (SYE-79): her answer turns Can't go with its name and note kept; nothing to free, nothing written" |
| Card data | Checkout is a full-page redirect in payment mode. No card data is stored, only Stripe's ids and the amount | `tickets.test.ts` › "writes her Cal answer Going after payment, and tells her, a guest with her link to change it" (the email carries no card detail) |

## Accepted or open

- **Decision 15 (owner):** the Stripe Customer, with its email and payment history, outlives erasure until the owner chooses whether to delete it or keep it for the accounts.
- **Get tickets says whether an address has answered (409 `RSVP_EXISTS`).** A visitor typing someone's address learns that it has an RSVP on that event, which a public guest list may show anyway. The refusal protects her answer from being overwritten. The rate limits bound how many addresses can be tried. Raised on #211 and accepted for T4.
- **Rate limits are per process and in memory** (`rateLimit`), like every other route. A restart resets them.
- **Pay links are bearer tokens for 30 days.** Anyone holding her thank-you email can save a card on her application. That card would be charged only on the club's approval, for the plan she applied for.
- **A stored price is Stripe's list amount** (unit amount × quantity), before any discount. A member on a coupon renews at the list price, which is what the reminder says. A recurring coupon, if one is ever added, would need its own line.

### The headshot payment (SYE-86: `headshotCheckout`, `bookHeadshot`, `refundHeadshot`, and the webhook's one-off handling)

| Threat | What stops it | Proof |
| --- | --- | --- |
| She sets her own price, or the request carries one | `HEADSHOT_CENTS` is `PRICE.headshot` × 100, chosen by the server. The request carries only her date, time and notes | `headshot-payment.test.ts` › "with payments on, a request opens a payment-mode Checkout for PRICE.headshot in cents…" |
| A request is written unpaid | With payments on, `bookHeadshot` writes only a change her booking covers, or her included Business session; anything else is 402, and the booking is written only from the signed `checkout.session.completed` whose session and amount match the row | `headshot-payment.test.ts` › "writes no booking until the signed checkout.session.completed…"; › "with payments on, …" |
| A free session that never runs out | A free request (included, or from before payments) that an admin declined covers nothing, and the included session counts once a New York year | `headshot-payment.test.ts` › "gives no free session back for a free request an admin declined…"; › "gives a Business member her first session of the New York year…" |
| A replayed event writes two bookings or sends two emails | `billing_events` stores each event once, and a row past `open`/`expired` takes no second payment | `headshot-payment.test.ts` › "… one booking and one email however often it is replayed" |
| A paid Checkout that matches no row is dropped | It is a `headshot.unmatched` row and an admin alert | the one-off module's `unmatched`, as tickets' (`tickets.test.ts` › "doesn't take a paid session whose amount isn't the ticket's…") |
| Someone other than an admin refunds, or one refund goes out twice | `refundHeadshot` is `requireAdmin`, needs `confirm: true` and a reason, and changes nothing while a refund is under way | `headshot-payment.test.ts` › "refunds only for an admin with a reason, once for two clicks…" |
| A refund lands on a session she paid for later | The admin's request names the payment she saw; a booking whose payment has changed is refused (409 `STALE`) | `headshot-payment.test.ts` › "refunds only the session the admin was looking at…" |
| A retry after a failed refund replays the failed one | Each retry after `refund_failed` is a new refund at Stripe under its own key (`refund_try`); the worker's own retries keep the key | `headshot-payment.test.ts` › "marks a failed refund refund_failed with an admin alert, and Refund tries again" |
| A refund made in Stripe's dashboard leaves a live booking, or one still pending (or later failed) ends it | `charge.refunded` for a paid, fulfilled or failed-refund row queues it; the worker reads the payment's refunds from Stripe (`confirmRefunded`, shared with tickets) and declines the request only once refunds that `succeeded` cover it. A failed one leaves `refund_failed`, her request standing and the admins told | `headshot-payment.test.ts` › "declines the request once Stripe's dashboard refund has gone through (charge.refunded, then the refund itself)"; › "keeps her request while a dashboard refund is pending, and leaves it to the admins when that refund fails"; › "ends a refund that failed here when Stripe's dashboard refunds it" |
| A dashboard refund that arrives before its Checkout's completion | The one-off module keeps it in `stripe_refunds_seen` (T3's table, now shared by every purpose), and the paid Checkout that records the payment queues it for the same check | `headshot-payment.test.ts` › "applies a dashboard refund that arrived before its Checkout's completion" |
| Her request's details outlive her account | `erasePerson` nulls the row's address, name, `context` and a headshot's `subject` | `headshot-payment.test.ts` › "leaves no address or request details on her payment rows after erasure"; `erase-person.test.ts` |
| Live while payments are off | `headshotCheckout` answers 404 and `bookHeadshot` behaves as before | `headshot-payment.test.ts` › "with payments off, a request is requested at once and nothing is asked of Stripe" |

For the live dry run: one real $20 headshot through Checkout to a written request, then Refund session from /admin, and a refund from the dashboard on a second one.

## For B8's live dry run

None of these can be proved against the fake. Each is a check on the sandbox, and then live, before `PAYMENTS_ENABLED=true` on the live site. `docs/STRIPE-SETUP.md` ("The dry run") is the runbook for them, and its contract check covers 5 and the endpoint half of 2:

1. **Webhook reachability through Cloudflare and Caddy:** Stripe's dashboard shows 2xx for a test event, and Cloudflare's bot protection doesn't challenge Stripe.
2. **The pinned API version** (`2025-02-24.acacia`) matches the endpoint's version in the dashboard, and the invoice's `subscription` field is where `subscriptionOf` reads it.
3. **The restricted key's permissions** match the design's list: writes to Customers, Checkout Sessions, Subscriptions, Invoices, Refunds and Portal Sessions; reads of Prices and Events. Every call the app makes succeeds, and nothing else is granted.
4. **Stripe's own failed-payment and renewal emails are off**, and Smart Retries are on (Billing settings).
5. **Every lookup key in `PLANS` has an active live price** at the amount `PRICE` gives, with `metadata.plan`. The `first_year_2027` coupon exists.
6. **A real card** (the club's own) through step 5 → approval → `trial_end` 1 January 2027. Then cancel and refund. Use 3-D Secure test cards in the sandbox for the off-session authentication path (`invoice.payment_action_required`, email with the hosted page).
7. **`CLIENT_IP_HEADER` is the header Cloudflare sets**, so the per-IP limits on `/api/billing/setup` see real clients.
8. **The nightly backup includes the billing tables**, and a restore drill keeps `billing_events` ids, so replays stay idempotent after a restore.
9. **Tickets:** the webhook endpoint sends `checkout.session.completed`, `checkout.session.expired` and (with T3) `charge.refunded`. One real ticket through Checkout, its seat and its refund, with Stripe's receipt.
