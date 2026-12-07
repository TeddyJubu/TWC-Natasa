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

### Admin payment actions (`billing-actions.server.ts`, the `refund` and `cancel_now` jobs)

| Threat | What stops it | Proof |
| --- | --- | --- |
| A member, or anyone but an admin, refunds, cancels or grants a trial | Each action is `requireAdmin`'s, refused while payments are off, and one `logAudit` row in its transaction | `billing-actions.server.test.ts` › "is an admin's only, and nothing while payments are off" |
| A refund outside the rule (after 14 days, a monthly plan, twice) | `REFUND_DAYS` from the stored payment, yearly only, once; whether she attended an included event is the admin's stated answer, logged | › "offers no refund after 14 days, for a monthly plan, or without the admin's answer"; › "logs the admin's exception when she has attended an included event" |
| A refund of a payment other than the one the admin saw | The job's payload snapshots the invoice (id, paid time, amount) and refunds nothing when Stripe's invoice differs | › "refunds nothing when the invoice no longer matches what the admin saw" |
| A retried job refunds twice | Each call carries the job's idempotency key (`<root>:refund`, `<root>:cancel`) | › "refunds her yearly payment in full once, ends her subscription and makes her a guest" |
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

## Accepted or open

- **Decision 15 (owner):** the Stripe Customer, with its email and payment history, outlives erasure until the owner chooses whether to delete it or keep it for the accounts.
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
| A refund made in Stripe's dashboard leaves a live booking | `charge.refunded` for a paid, fulfilled or failed-refund row ends it and declines the request | `headshot-payment.test.ts` › "declines the request when the payment is refunded in Stripe's dashboard"; › "ends a refund that failed here when Stripe's dashboard refunds it" |
| A dashboard refund that arrives before its Checkout's completion | The one-off module keeps it in `stripe_refunds_seen` (T3's table, now shared by every purpose), and the paid Checkout that records the payment applies it at once | `headshot-payment.test.ts` › "applies a dashboard refund that arrived before its Checkout's completion" |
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
