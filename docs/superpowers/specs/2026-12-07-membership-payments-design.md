# Membership payments: design

Date: 2026-12-07. Status: design only, nothing built (SYE-51). Phase 3 of Nataša's specs: it needs the owner's payment account and the confirmed prices.

## Intent

Members pay for the paid tiers on the site: the card is saved when she applies, and the first payment is taken only when she is approved. Monthly and yearly plans, founder pricing, upgrades, renewal reminders, cancellation at period end and refunds follow Nataša's rules. The tier a member holds always follows what she has paid for or what an admin granted. She can never set it herself.

**Sources:** `handoffs/natasa-specs/membership-tiers-pricing.txt` ("Tiers": §1 prices, §4 founding terms, §5 payment rules, §6 buttons, §7 join flow, §8 open decisions) and `handoffs/natasa-specs/PLAN.md` (rulings 1, 6 and 7, and phase 3), both in the Captain's drive.

**Done when**
- A paid-tier applicant saves a card on Stripe's own page at step 5 of the join flow, and nothing is charged.
- Approving her starts the subscription and takes the first payment (never before 1 January 2027). A failure leaves her approved but unpaid, tells her how to finish, and tells the admins.
- Her tier and paid standing change only from Stripe's signed events or from an admin, never from a request she makes.
- She can cancel from her account, effective at the end of the paid period and never inside the Member 3-month minimum, and update her card or read her invoices in Stripe's customer portal.
- A yearly member gets a reminder email 14 days before each renewal, through the outbox.
- An admin can refund a yearly payment within 14 days of it, when she has attended no included event.

## Facts this rests on (read on main at f603f977)

- **Applications** are posted to `/api/applications` (`src/routes/api/applications.ts`), signed in or not, and keyed against double sends by `Idempotency-Key` (migration 0033). An application may have no account until she verifies her address (`claimForAccount` links it later).
- **Approval** is `reviewApplication` and `setMemberStatus` (`src/features/admin/admin.server.ts`): one SQLite transaction that sets `profiles.status`, logs, and queues the welcome through the outbox. Nothing in it calls the network, and a payment call must not go inside it either.
- **The outbox** (`src/server/outbox.ts`, 0035–0041) is the one way out for mail announcing a change: `enqueueEmail` inside the caller's `tx()`, one worker with leases, retries and caps, topics that retire stale mail.
- **CSRF:** `csrfChecked` (`src/start.ts`) checks every server function and every non-GET request. `CSRF_EXEMPT` holds `/api/auth/*` and `/api/eve-tools` only, and AGENTS.md says a third name is a decision, with a test. `API_ROUTES` is the list of GET routes that are also checked. A webhook from Stripe carries no browser origin, so it cannot pass the CSRF check (see "Webhooks").
- **CSP** (`src/app/security-headers.ts`) is `'self'` everywhere except the map tiles, Luma's frame and the doop sync. "A new external origin goes here, with a test."
- **The PIN gate** (`src/server/site-pin.ts`) refuses everything not in `OPEN` or `pin-open.ts` while the site is behind the PIN.
- **Tier** does not exist yet. Phase 1 adds it: T-A stores the plan she chose on the application (a migration around 0042), and T-B adds an admin-set tier (`guest | member | business | nonprofit`) and a founding flag on the member (around 0043). This design builds on those two and changes neither rule: tier stays server-set.
- **Cal's Stripe keys** belong to Cal's paid-booking feature and are unrelated. Membership payments use their own keys, from the club's own account.

## Provider: Stripe Checkout, Billing and the customer portal

Stripe is the default to beat, and nothing beats it here:

- **Card saved, charged later** is a Stripe primitive. Checkout in `setup` mode saves a card to a Customer with no charge, with 3-D Secure handled on Stripe's page. On approval the server creates a Subscription with that card as its default payment method, charged off-session.
- **Nothing card-related runs on our pages.** Checkout and the portal are Stripe-hosted pages the browser is sent to, so no card data, no Stripe.js, no frames and no CSP change (see "CSP"). PCI scope stays at SAQ A.
- **Billing** handles monthly and yearly prices, coupons (founder and first-year rates), trials, `cancel_at`, proration on upgrades, dunning retries, and invoices with receipts.
- **The customer portal** gives her card updates and invoice history with no code of ours. Cancellation is switched off there and stays ours, because the portal cannot enforce the 3-month minimum (decided by the Captain, 2026-12-07).
- **Alternatives:** Square or PayPal subscriptions have weaker saved-card-then-subscribe flows and portals. Lemon Squeezy and Paddle are merchants of record, which would settle sales tax but take 5% or more and own the customer relationship. They're worth asking about only if the accountant says sales tax applies and the owner doesn't want to file it (see "Sales tax").

**What the owner creates (owner step, before slice B1 ships):**
1. A Stripe account in the club's legal name, with its bank account for payouts and the statement descriptor (for example `WOMENS COLLECTIVE`). This is the club's account, not Cal's.
2. Products and prices in USD, each with a lookup key, so the code names prices and never ids, and the same key as the price's `plan` metadata, so a price whose lookup key later moves to a replacement price is still known:
   - `member_monthly` $25 and `member_yearly` $250
   - `business_monthly` $45 and `business_yearly` $450
   - `nonprofit_yearly` $220
   - `founder_business_monthly` $25 and `founder_business_yearly` $295
   If the final prices are $20 and $40, only these change, plus the app's one constants module.
3. One coupon: `first_year_2027`, Member yearly at $100 for the first year, so $150 off with `duration: once` (the first invoice only). The founding cohorts' free 2027 is not a coupon: a Stripe coupon's duration counts from each subscription's start, not to a calendar date. It is a trial that ends on 1 January 2028 (see "Founding 50").
4. Customer portal: payment method updates and invoice history on, cancellation and plan switching off. The return URL is `${APP_URL}/account/billing`.
5. Webhook endpoint: `${APP_URL}/api/stripe/webhook`, with the events listed under "Webhooks".
6. Billing settings: Smart Retries on, and failed-payment emails from Stripe off (ours go through the outbox). Whether Stripe's own receipts are on is a decision (see "Decisions").
7. A restricted API key with write access to Customers, Checkout Sessions, Subscriptions, Invoices, Refunds and Billing Portal Sessions, and read access to Prices and Events. The same again in test mode for the sandbox.

**Where the keys go:** `MEMBERSHIP_STRIPE_SECRET_KEY` (the restricted key) and `MEMBERSHIP_STRIPE_WEBHOOK_SECRET` (`whsec_…`), named apart from the `STRIPE_*` names Cal's own configuration uses, go into `/etc/twc-natasa/app.env` on the server, read only by server modules (`src/server/stripe.server.ts`), never `VITE_`. Test-mode values go into `.env.local` and CI's secrets for the contract run. No publishable key is needed, because no Stripe.js runs. `PAYMENTS_ENABLED=true` turns the join flow's payment step and the billing page on. Without it, the site behaves as in phase 1.

## Data model

Prices and rules live in one constants module, `src/features/billing/plans.ts`. The app and the tests read it; Stripe holds the matching prices by lookup key. There are no amounts anywhere else.

```ts
type Tier = "guest" | "member" | "business" | "nonprofit";       // phase 1's tier
type Period = "month" | "year";
type PlanKey = "member_monthly" | "member_yearly" | "business_monthly" | "business_yearly" | "nonprofit_yearly"
  | "founder_business_monthly" | "founder_business_yearly";
const PLANS: Record<PlanKey, { tier: Tier; period: Period; cents: number; minimumMonths?: number; founderOnly?: boolean }>;
const PAID_FROM = "2027-01-01";               // nothing is charged before
const REFUND_DAYS = 14, RENEWAL_NOTICE_DAYS = 14, MEMBER_MINIMUM_MONTHS = 3;
```

New tables. The migration number comes from the Captain when the slice is next in line:

- **`billing_customers`**: `id`, `application_id` (unique, nullable), `user_id` (unique, nullable until her account exists and claims the application), `stripe_customer_id` (unique) and `created_at`. It holds no email address. Before an account exists, billing identity is the application, never the address: a setup looks up or inserts its application's row in one `tx()`, then creates the Stripe Customer with the idempotency key `customer:<application id>`, so a resent step 5 reaches the same customer. The row takes her `user_id` only through `claimForAccount`, which links an application to exactly one verified account. Two verified accounts whose addresses differ only by case claim neither (`claim.ts`), so neither gets the other's customer or card: the admin sees "card not matched to an account" and the start waits until an admin links it, a `logAudit` row. Once she has an account, every later setup reuses the customer with her `user_id`. If she saved cards on two applications, the claim gives her `user_id` to the customer of her newest saved setup. The other applications' setups are marked `superseded_at` and keep only their `application_id`, so their customers are never charged and the claim never needs two rows with one `user_id`.
- **`billing_setups`**: `id`, `application_id`, `billing_customer_id`, `checkout_session_id` (unique), `payment_method_id` (null until the card is saved), `plan`, `saved_at` and `superseded_at`. The card saved at step 5, for the plan she chose at step 2. Her newest saved setup is the one used. Saving a new one sets `superseded_at` on her older ones in the same `tx()`, and the start job rechecks it ("Each approval is its own generation"), so a superseded card is never charged.
- **`subscriptions`**: `id`, `user_id` (null once her account is deleted: a tombstone kept until Stripe confirms the end), `stripe_subscription_id` (unique), `stripe_customer_id`, `plan`, `status` (ours: `starting`, the claim made before Stripe is called, and `start_failed`, when that start gave up; then Stripe's: `trialing | active | past_due | paused | incomplete | incomplete_expired | canceled | unpaid`), `current_period_start`, `current_period_end`, `trial_end`, `latest_invoice_id`, `latest_paid_at`, `latest_paid_cents`, `minimum_until`, `cancel_at`, `canceled_at`, `synced_at` and `updated_at`. Every subscription she has had is kept. A partial unique index allows at most one live one per member: `unique (user_id) where status in ('starting','trialing','active','past_due','paused','incomplete')`. `trial_end` and the `latest_*` columns are written by `sync_subscription` from the subscription and its expanded `latest_invoice`. Cancel-and-return makes a new row.
- **`billing_events`**: `stripe_event_id` (primary key), `type`, `object_id`, `received_at` and `applied_at`. The webhook's idempotency record: append-only like `audit_log`, with rows older than 90 days removed by the daily sweep.
- **`billing_jobs`**: `id`, `kind` (`start_subscription | sync_subscription | refund | cancel_now`), a `payload` that snapshots every Stripe id and amount the job needs (so a job never depends on rows a deletion removes), `idempotency_key` (unique), `status` (`queued | running | done | failed | void`), `tries`, `next_at` and `last_error` (a fixed code only). It follows the outbox's pattern for Stripe calls: written inside the deciding transaction, run by the worker after commit, retried with backoff. Every Stripe call carries `idempotency_key` as Stripe's `Idempotency-Key`, so a retry never charges twice.
- **`billing_reminders`**: `subscription_id` and `period_end` (primary key together) and `sent_at`. The renewal reminder's dedupe record (see "Renewal reminders").
- **On the member, from phase 1:** `tier` and `founding`. To these this design adds `tier_source` (`admin | payment`) and `founding_cohort` (`nb50 | wq12 | registered_2026 | null`) and `first_year_used_at`, all set only by server code: admin functions behind `requireAdmin` (with a `logAudit` row), or the webhook. `nonprofit_verified_at` is admin-set when proof of status is accepted.

The rest of the spec maps onto this as follows:

- **Founder pricing:** checkout and upgrade choose `founder_business_*` only when `founding_cohort` is `nb50` or `wq12`, on the server. `registered_2026` gets the first-year Member coupon only, never the founder Business price. There's no price input in any request.
- **3-month minimum (Member monthly):** at subscription start, `minimum_until = start + 3 months`. Our cancel sets Stripe's `cancel_at = max(current_period_end, minimum_until)`. The portal cannot cancel.
- **Trial month (Business, spring 2027):** an admin action that gives a member a trial, setting the subscription's `trial_end`. The dates are Nataša's (see "Decisions").
- **Nonprofit yearly:** offered only once `nonprofit_verified_at` is set. Until then, approval leaves her approved at tier `guest`, with a message that her rate waits on proof.
- **$100 first year (registered by 31 Dec 2026):** `founding_cohort = registered_2026`, an admin-reviewable list built from accounts and applications made before the cutoff. Her first Member yearly subscription carries the `first_year_2027` coupon only while her profile's `first_year_used_at` is empty. The job that starts it sets that date on her profile in the same transaction as recording the subscription, so a cancel and a return never get it twice. The cohort is an admin-reviewed list, set on her profile, so an account deleted and made again starts outside it, and only an admin's logged restore gives the coupon again.
- **Founding 50 and first 12 Western Queens:** Member access free in 2027 is a subscription with `trial_end = 2028-01-01 00:00 America/New_York`, whenever it starts, an approval in December 2026 included (Stripe allows trials up to 730 days). The founding trial takes the place of the 1 January 2027 start ("Before 1 January 2027"), so a founding member approved in 2026 is never charged for 2027. Its card is on file, so on 1 January 2028 the first charge is the plan she holds then. "If she upgrades in 2027, her free year simply becomes Business": the upgrade switches the price to `founder_business_*` and keeps the same `trial_end`, so 2027 stays free. Before 1 January 2028, the renewal reminder (14 days out) asks her to confirm Member at $250 or founder Business at $295. That choice is our upgrade or downgrade function, applied at the trial's end.
- **Cancel and come back pays standard:** when a subscription ends, `founding_cohort` and the first-year coupon stop applying to a new one. A returning member is offered standard prices only, unless an admin restores the cohort, which is logged.

## Card saved at application, first payment on approval

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as App
  participant S as Stripe
  B->>A: Join step 5, /join/pay (application stored, plan chosen; monthly or yearly)
  A->>S: Customer + Checkout Session (mode=setup)
  A-->>B: the session's URL; the page sets location (a form's 303 there would be blocked by form-action 'self')
  B->>S: enters card (3-D Secure if asked)
  S-->>B: back to /join/thanks?setup=<session>
  S->>A: webhook setup_intent.succeeded (signed: the card and the setup)
  A->>A: billing_setups.payment_method_id set
  Note over A: admin approves (one transaction): profile approved, welcome queued, billing_jobs start_subscription queued
  A->>S: worker: Subscription (default PM, price, coupon, trial_end/billing_cycle_anchor >= 2027-01-01), Idempotency-Key
  S->>A: webhooks customer.subscription.* / invoice.paid
  A->>S: worker: sync_subscription (retrieve the subscription as it is now)
  A->>A: subscriptions row, tier = plan's tier (tier_source=payment)
```

- **Guest** skips step 5: there's no card and no subscription, and tier `guest` is set on approval.
- **Before 1 January 2027**, an approval creates the subscription with `trial_end = 2027-01-01 00:00 America/New_York` (or a `billing_cycle_anchor` with no proration), so the first charge happens on that date. The founding cohorts (`nb50`, `wq12`) are the exception: theirs is the `2028-01-01` trial, whenever they're approved.
- **Each approval is its own generation.** The start job's key is `start:<application id>:<approval audit row id>`, so an approval, an undo and a second approval are three distinct events. Undoing an approval sets every queued or retrying `start_subscription` job for her to `void` in the same transaction.
- **One start at a time per member, claimed before Stripe is called.** Every start, from an approval or from a card saved later, runs the same worker step. In one `tx()` it checks that her profile is still approved, the job is not void, the setup it would charge is her newest and not `superseded_at`, and she has no live subscription, then inserts a `subscriptions` row with status `starting`. The partial unique index makes that insert the per-member lock: a second start path racing the first fails it and is voided. If any check fails, the job is voided without calling Stripe. Only after that commit does the worker call Stripe, with the idempotency key `start:<starting row id>` and the row id in the subscription's `metadata`, then records Stripe's id on the row. The `starting` row carries its job's id. A retry of the same job, after a timeout or a 5xx, finds its own row and resumes with the same key instead of voiding itself. When the job gives up after its last try, the row becomes `start_failed`, which isn't live, so a new card or a new approval can claim again. A worker that crashes between the call and the record leaves a `starting` row: when its lease runs out, recovery lists the customer's subscriptions, adopts the one whose `metadata` names the row, and only if none does repeats the call with the same key. So a crash or a race never makes a second Stripe subscription. If the worker, recording Stripe's id, finds the row's `user_id` already null because her account was deleted meanwhile, it queues `cancel_now` for that subscription at once.
- **A card saved after approval starts the subscription.** The setup webhook's transaction checks whether her application or profile is approved and she has no live subscription. If so, it queues `start_subscription` keyed `start:setup:<setup id>`, which goes through the same claim as an approval's.
- **The return page** never trusts the redirect. It shows "card saved" only once the webhook has recorded it, and while it waits says "we're confirming your card".

**Failure paths:**
- **She leaves Checkout without saving:** the application is stored anyway. Step 5 can be finished from the "Finish your payment details" link in her thank-you email and on `/account`. An admin sees "no card" beside the application. Whether she can be approved anyway is decision 5. If so, she's approved at tier `guest`, and saving a card later starts the subscription (above).
- **The card is declined or needs authentication at approval** (off-session 3-D Secure): the subscription is `incomplete`. The webhook (`invoice.payment_failed`, `invoice.payment_action_required`) queues an outbox email with Stripe's hosted invoice link, "Finish your first payment". Her profile stays approved, but tier stays `guest` until the subscription is active. If Stripe expires it (`incomplete_expired`, after 23 hours), the admins are told, and her account shows "Add a card to start your membership". That opens a new setup, and saving it starts a new generation (`start:setup:<setup id>`). Events about the expired subscription still update its own row, but they never set tier: only the member's live subscription does ("Tier follows payment").
- **Stripe is down or answers 5xx at approval:** the approval itself has committed. The `start_subscription` job retries (1, 5 and 30 minutes, then hourly, six tries), then fails, with an `audit_log` row and an admin alert. The approval is never undone by a payment failure.
- **The approval is undone** (declined later, or undo-decline): a `cancel_now` job cancels the subscription immediately and refunds anything charged within 14 days. Her tier goes back to `guest`. (As built, nothing is refunded by itself: the admin is told so before declining, and refunds first with Refund. Whether a decline should refund automatically is the owner's to say.)
- **A retried request, or a job run twice:** the job's unique `idempotency_key`, the `starting` claim and Stripe's idempotency key make it one subscription.
- **Renewal fails** (`past_due`): Smart Retries run. She keeps her tier during retries (a grace period, decision below) and gets one outbox email with the hosted invoice link. When Stripe gives up (`unpaid` or `canceled`), her tier goes to `guest` and her profile stays approved.

## Webhooks

`POST /api/stripe/webhook`, a server route (`src/routes/api/stripe.webhook.ts`) that follows the rules for every body-taking route, except for CSRF and the PIN, as the Captain decided on 2026-12-07:

1. **Size first:** `Content-Length` above 1 MB is refused before the body is read, as for the other body-taking routes.
2. **Signature before parse:** the raw body is read as text, and `Stripe-Signature` is checked with HMAC-SHA256 under `MEMBERSHIP_STRIPE_WEBHOOK_SECRET`. The check uses `timingSafeEqual`, rejects a timestamp outside 5 minutes, and accepts any of the `v1` signatures (secret rotation). Only then is the body parsed as JSON. A bad or missing signature gets 400 with the fixed error contract (`publicError`), and nothing is stored.
3. **Idempotency and order:** in one `tx()`, `insert into billing_events … on conflict do nothing`. An event already stored answers 200 and does nothing. No event's own copy of an object is trusted for state, because Stripe does not deliver events in order and a newer invoice event says nothing about the subscription's status. Each subscription or invoice event instead queues a `sync_subscription` job for the subscription it names (keyed `sync:<subscription id>:<event id>`). The job retrieves the subscription from Stripe as it is now and writes that whole state with `synced_at`, so any number of events in any order end in Stripe's current state. Only `checkout.session.completed` (the card saved) and the payment-failure emails act on the event itself.
4. **Answer fast:** 200 once the row and its state change have committed. A failure inside answers 500, so Stripe retries.
5. **CSRF (decided by the Captain, 2026-12-07):** the route goes in **`CSRF_EXEMPT`**, not `API_ROUTES`, with the signature as its authentication: checked on the raw body, before it is parsed, within the timestamp tolerance, and idempotent by event id. Stripe sends no `Origin` and no `Sec-Fetch-Site`, so the CSRF check would refuse every event. Like `/api/eve-tools` it is a machine caller with no cookie: a cross-site request has no session to ride on, and the signature is its authentication. AGENTS.md calls a third name a decision; this is it, and it comes with a test that the route refuses an unsigned post and that the route walk still checks every other writing route.
6. **PIN gate:** `/api/stripe/webhook` joins `OPEN` in `site-pin.ts`, like `/status/mail`, so the sandbox and the live site both receive events while behind the PIN.
7. **Cloudflare and Caddy:** the app's Caddy block admits only Cloudflare's ranges, and Stripe reaches the public hostname through Cloudflare, so nothing changes there. If Cloudflare's bot protection challenges Stripe, the fix is a WAF skip rule for this one path, an owner step on Cloudflare.

Events handled:
- `setup_intent.succeeded`: the card is saved, recorded from the signed event (it names the card, and the setup in its metadata), with no call to Stripe. `checkout.session.completed` is stored and ignored.
- `customer.subscription.created`, `.updated` and `.deleted`: status, period and tier.
- `invoice.paid`: paid standing. It queues `sync_subscription`, which records the latest invoice's id, paid date and amount on the subscription (`latest_*`); the admin's Refund button reads those, and the `refund` job checks them again against Stripe's invoice before refunding.
- `invoice.payment_failed` and `invoice.payment_action_required`: the email with the hosted link.
- `charge.refunded`: logged.

Every other event type is stored and ignored.

## Tier follows payment, never the member

- **One function sets tier from payment:** `applySubscription(db, sub)`, called only by the `sync_subscription` and `start_subscription` jobs. It writes the subscription's row. When the subscription is the member's live one, or the newest she has had, it maps its price lookup key to its tier through `PLANS`. Statuses `active` and `trialing` give that tier, `past_due` keeps it within the grace period, and every other status (`paused`, `incomplete`, `incomplete_expired`, `canceled`, `unpaid`) gives `guest`. A subscription that is not hers to stand on, such as an expired first attempt or an old one, never sets tier.
- **An admin's tier wins** while `tier_source = 'admin'`, for comps, the Founding 50 in 2027 and nonprofit exceptions. An admin can hand it back to payment. Both directions are `logAudit` rows.
- **No route or server function takes a tier, a price, an amount or a coupon from the browser.** Checkout and upgrade take only `{ plan: PlanKey }`, and the server refuses a plan her cohort, verification or approved application doesn't allow. `policy.test.ts` gains a case that every billing function goes through `requireSession`, `requireMember` or `requireAdmin`. A structural test checks that no function in `src/features/billing` writes `tier` except `applySubscription` and the admin's.
- **Paid standing is not the approval.** `profiles.status` stays the admin's decision. A lapsed payment lowers tier, never status, so she's never un-approved by a card.

## Renewal reminders, cancellation and refunds

- **Renewal reminder, 14 days before each yearly renewal:** the existing daily sweep (`server.ts`, where `purgeUnverified` runs) finds yearly subscriptions, and trials ending on 1 January 2028, with `current_period_end` (or `trial_end`) 14 days out, no `cancel_at`, and a live status. For each one, in one `tx()`, it runs `insert into billing_reminders (subscription_id, period_end) … on conflict do nothing`, and calls `enqueueEmail` only when that insert added a row. Two sweeps, or two server processes, therefore send one reminder: the outbox topic alone doesn't deduplicate. The topic `renewal:<subscription id>:<period end>` lets a cancel retire it (`retireEmails`). The email states the date, the amount, how to cancel and the refund rule. Stripe's own renewal reminder stays off.
- **Cancellation at period end:** "Cancel membership" on `/account/billing` (a confirm step through `askConfirm`) sets `cancel_at = max(current_period_end, minimum_until)`. She keeps her tier until then, an outbox email confirms the date, and "Keep my membership" undoes it before then. Cancelling by email to info@nbwc.site is the same function, run by an admin from the member's page.
- **Refunds within 14 days (yearly):** an admin action, "Refund", is offered only while the subscription's `latest_paid_at` is under 14 days old for a yearly plan and she has no RSVP marked attended to an included event since it. An admin can override with a reason, which is logged. It runs as a `refund` job, which retrieves that invoice from Stripe, refuses if its paid date or amount differs from the row, then refunds it (idempotent), cancels the subscription immediately and sets tier `guest`. Monthly plans have no partial refunds, so no button.
- **Removal for breaking the Code of Conduct:** `cancel_now` with no refund, beside the existing remove-member command (M-9a).
- **Account deletion:** `beforeDelete` voids her queued starts and queues `cancel_now` for a live subscription, its payload carrying the Stripe subscription and customer ids, before the account goes. For a start still in flight (a `starting` row with no Stripe id yet), the payload carries the customer id and the row id instead. The job then waits out the start's lease, lists the customer's subscriptions, and cancels any whose `metadata` names that row, so a start that finishes after the deletion is cancelled too. The deletion carries on whether or not Stripe answers, and the job retries after, needing no row of hers. Her `subscriptions` and `billing_customers` rows hold no email address or name, only Stripe ids: deletion sets their `user_id` and `application_id` to null rather than cascading (her applications, and the `billing_setups` rows on them, are deleted with the rest), so the job and later webhooks find the subscription by its Stripe id. The tombstones go once Stripe confirms the end. Whether the Stripe Customer itself is deleted, or kept for the accounts because it holds payment history the accountant may need, is decision 15.

## CSP

None. Checkout and the portal are full-page redirects to `checkout.stripe.com` and `billing.stripe.com`: our route answers the session's URL and the page sets `location` (built in B3). CSP doesn't govern top-level navigation. A form that posts to our route and is redirected to Stripe is not used: Chrome applies `form-action 'self'` to the redirect too. A test asserts the policy has no Stripe origin. If Stripe Elements on our own page is ever wanted, that change adds `https://js.stripe.com` to `script-src` and `frame-src`, and `https://api.stripe.com` to `connect-src`, with a test. This design doesn't need it.

## Sales tax: open, for the accountant

Whether New York sales tax applies to membership dues depends on what the dues buy (social club dues are taxable in New York in some cases). Until the accountant answers:
- prices are tax-inclusive as shown, and nothing is collected;
- if tax applies, Stripe Tax (0.5% per transaction) adds it at checkout with one setting per price, plus the club's registration. Merchant-of-record providers are the alternative only if the owner doesn't want to file.

## Later slices (not in this design's build)

- **Headshot, $20:** a one-off Checkout `payment` session from "Book my headshot", with the release accepted before it. It needs no subscription and no tier.
- **Ticketed events and workshop prices** (Member price, guest price, Business free tickets): Checkout `payment` sessions per ticket, or Cal's own paid bookings. They depend on how events move after the Luma decision, so they're a design of their own.
- **Stripe Tax**, once the accountant answers.

## Tests

- **Webhook:**
  - A bad, stale or missing signature is refused before parsing: a body that isn't JSON with a bad signature gets 400, not a parse error.
  - A good one is applied once, and a replay changes nothing.
  - An older event after a newer one changes nothing.
  - An unknown type is stored and ignored.
  - The size check comes before the body is read.
- **CSRF and PIN:** the webhook is exempt and the only new name in `CSRF_EXEMPT`; the route walk still checks every other writing route; the path is open behind the PIN.
- **Tier:**
  - Each status and lookup key maps to its tier.
  - An admin-set tier wins until it's handed back.
  - No request can set tier, price or coupon (policy and structural tests).
  - A member can't upgrade into a founder price without a cohort, or into nonprofit without verification.
- **Ordering:** events delivered out of order, or twice, end in the subscription's current state through `sync_subscription`. An expired first attempt's events never set tier.
- **Generations:** approve, undo, approve again starts exactly one subscription; an undo voids a queued start; a card saved after approval starts one.
- **Customers:** two applications from one address make one Stripe customer; the first-year coupon is used once per person, across a cancel and a return.
- **Deletion:** `cancel_now` runs from its payload after the account is gone.
- **Approval:**
  - An approval with a saved card queues exactly one `start_subscription` job in the same transaction.
  - Undoing the approval queues `cancel_now`.
  - A job that fails six times alerts and never undoes the approval.
  - Before 2027-01-01 the subscription's first charge date is 2027-01-01.
- **Cancellation:** `cancel_at` respects the 3-month minimum; "Keep my membership" clears it; the portal configuration has cancellation off (contract run).
- **Refund:** offered only inside 14 days with no attended included event; the admin override is logged; it runs once under retries.
- **Reminder:** one email 14 days before a yearly renewal, none for monthly, none after a cancel, one even if the sweep runs twice.
- **CSP:** unchanged, with no Stripe origin.
- **A fake Stripe** (`e2e/fake-stripe.ts`, like `fake-cal.ts`) for the built suite and the browser pass: Checkout setup, the subscription and signed webhooks. The browser pass gains "join as Member, save a card, admin approves, tier is member".
- **A contract run against Stripe test mode** (like O-17's Cal contract), by hand before each slice ships: the lookup keys exist, the portal configuration is as above, the webhook endpoint lists the events, and a setup-then-subscribe round trip works.

## Build order

Each slice is one PR, behind `PAYMENTS_ENABLED`, in this order:

| Slice | What | Size | After |
|---|---|---|---|
| P-S1 | **Owner:** the Stripe account, products and prices, coupons, portal, webhook endpoint, restricted keys (test and live), into `app.env` | owner, about 2 h | final prices; the accountant on tax |
| B1 | `plans.ts`, the migration (billing tables plus `tier_source`, `founding_cohort`, `nonprofit_verified_at`), `stripe.server.ts` (fetch, restricted key, idempotency keys, fixed error codes), `e2e/fake-stripe.ts` | M, 1–2 days | phase 1's T-A and T-B merged |
| B2 | The webhook route: signature, idempotency, `CSRF_EXEMPT`, PIN-open, `applySubscription`, the tier rules and their tests | M, 2 days | B1 |
| B3 | Card at application: join step 5 (Checkout setup), the return page, `claimForAccount` carries the customer, "Finish your payment details", "card saved / no card" in the admin's applications | M, 2 days | B2 |
| B4 | Subscription on approval: `billing_jobs` and its worker, `start_subscription`, the 2027-01-01 start, the failure emails through the outbox, the admin alert | M–L, 3 days | B3 |
| B5 | `/account/billing`: standing, next charge, cancel at period end with the minimum, keep my membership, the portal link, upgrade Member → Business (founder price automatic) | M, 2 days | B4 |
| B6 | Renewal reminders (daily sweep, outbox topic), the payment-failed email, the `billing_events` retention | S, 1 day | B4 |
| B7 | Admin: refund within 14 days, cancel now (Code of Conduct), nonprofit verification, founding cohorts and the registered-by-2026 list, a trial month, tier hand-back | M, 2–3 days | B5 |
| B8 | The Stripe test-mode contract run and a live dry run with a $1 test price, then `PAYMENTS_ENABLED=true` | S, 1 day | all above; P-S1 live keys |

About 14 to 17 working days for one builder. B6 and B7 can run in parallel after B5.

## Decisions for the owner or Nataša

1. **Final prices:** $25 and $45, or $20 and $40 (Tiers §8). Only `plans.ts` and the Stripe prices change.
2. **The Stripe account:** the legal entity, the payout bank account, the statement descriptor, and who holds the login and two-factor.
3. **Sales tax:** the accountant's answer, and if it applies, Stripe Tax and the registration, or a merchant of record.
4. **Payment at application or after approval:** this design follows the spec's suggestion, card at application and payment on approval. Confirm it.
5. **Approved before a card:** may an admin approve a paid applicant who saved no card (she's then a guest until she adds one), or is a card required to approve?
6. **Grace period** for a failed renewal before tier drops to guest (suggested: until Stripe's retries end, about 2 weeks).
7. **Receipts:** Stripe's own receipt emails, or ours through the outbox only (suggested: Stripe's, which are tax-ready).
8. **Refund rule details:** what counts as "attended an included event" (an RSVP marked attended by an admin, or any RSVP), and whether admins can override.
9. **Business monthly minimum:** the spec gives the 3-month minimum for Member only. Does Business monthly have one?
10. **Upgrades and downgrades:** upgrading Member → Business mid-period with prorated charge now (suggested), and downgrading only at period end.
11. **The founding cohorts:** who is in the North Brooklyn Founding 50 and the first 12 Western Queens (a list, or the first N approvals per constellation), and the exact cutoff for "registered by 31 Dec 2026" (account made, or application sent).
12. **The trial month:** its dates in spring 2027, and whether it converts to paid Business automatically (a card is on file) or ends and asks.
13. **Approvals in December 2026:** confirm that the first charge is 1 January 2027 for everyone approved before then, except the founding cohorts, whose trial runs to 1 January 2028.
14. **Nonprofit proof:** what document, and who checks it.
15. **Stripe data on account deletion:** delete the Stripe Customer, or keep it for the accounts with the app's link removed (ties to audit question 36).
16. **Guest profile:** basic card or newsletter only (Tiers §8). It doesn't change payments, but it decides whether Guest approval gives a profile.
17. **Business free workshop tickets** (4 suggested) and the event-ticket design: a later slice.
18. **Cancellation email address:** the spec says info@nbwc.site. Confirm it, or use the club's current address.
