# Setting up Stripe for membership payments

This is the owner's guide to the club's Stripe account for membership payments: what to create in Stripe's dashboard,
exactly as the site's code expects it, and which values to hand over. You click through it twice: first in a **sandbox**
(Stripe's test mode, where nothing is charged), then in **live mode**. The steps are the same both times.

Membership payments stay switched off on the site (`PAYMENTS_ENABLED` unset) until the sandbox and live checks at the
end of this guide pass. Nothing in the repository holds a key: you hand the values over, and they are installed on the
server only (step 9).

A test (`src/features/billing/stripe-setup-doc.test.ts`) keeps the prices, the coupon, the webhook's address and
events, the portal's return page and the API version in this guide equal to the code, so this page is always what the
code needs. If the club's prices change, the code changes first and this page with it.

## Steps 2 to 5 in one command

`scripts/stripe-setup.ts` makes steps 2 to 5 through Stripe's API, exactly as this guide describes them, so they need
no clicking: the four products and seven prices under their lookup keys, the coupon, the customer portal's settings and
the webhook endpoint (at the pinned API version, which the Dashboard may not offer). Step 1 and step 6 stay in the
Dashboard (the API has no way to set them; the script checks step 1's statement descriptor and reminds you of step 6
at the end), and so do the keys of steps 7 and 8. Do this in the sandbox first, then again in live mode:

1. Do step 1 below.
2. Open **Settings → Billing → Customer portal** and click **Save** once, changing nothing. Stripe makes the portal's
   settings only there; the script then sets every one of them as step 4 says.
3. Make a key for the script: **Developers → API keys → Create restricted key**, named `TWC setup`, with **Write** on
   Products, Prices, Coupons, Customer portal and Webhook Endpoints, and **None** everywhere else.
4. In a terminal in the repository, paste the key without it reaching the shell's history, then look at the plan:

   ```sh
   read -rs MEMBERSHIP_STRIPE_SETUP_KEY && export MEMBERSHIP_STRIPE_SETUP_KEY
   APP_URL=https://new.thewomenscollective.club bun run scripts/stripe-setup.ts --dry-run
   ```

   `APP_URL` is the site the account serves (in the sandbox, the sandbox run's https address). The plan has one line per
   thing: `ok` (already right), `create` or `update` (the script will do it), `by hand` (only the Dashboard can), or
   `CONFLICT`: something already there that Stripe never lets change, such as a price at the wrong amount, a coupon
   with other terms or a webhook endpoint on another API version. The line says how to fix it in the Dashboard; until
   every conflict is fixed, the script changes nothing.
5. Run it, naming a new file **outside the repository** for the webhook's signing secret, which Stripe shows only when it
   makes the endpoint:

   ```sh
   APP_URL=https://new.thewomenscollective.club bun run scripts/stripe-setup.ts --secret-file ~/twc-webhook-secret
   ```

   It makes the changes, reads the account again and ends "The account is set up" when everything matches this guide.
   It prints no key and no secret. Running it again is safe: what is already right is left alone. A live key
   (`rk_live_…`) also needs `--live`.
6. Hand the secret in that file over as step 9 says, then delete the file. Delete the `TWC setup` key too
   (**Developers → API keys**, its menu → **Delete**): nothing else uses it.
7. Do step 6, step 7 and step 8 below, then the contract check ("Check the account").

Steps 2 to 5 below are what the script makes, for reading or for doing by hand.

## 1. The account

1. Use the club's own Stripe account, in the club's legal name, with the club's bank account for payouts. It is not
   Cal's account: Cal's paid bookings have their own keys and stay separate.
2. Under **Settings → Business → Public details**, set the statement descriptor (what appears on her bank statement)
   to `TWC CLUB`, or another of **10 characters or fewer**. Every 1 January charge ends a free trial, and on such a
   charge Stripe keeps only the first 10 characters and adds `* TRIAL OVER`, so a longer one would read
   `WOMENS COL* TRIAL OVER`. The API can't set it; the setup script and the contract check read it and say if it is
   different or too long (`--descriptor` tells the script another one you chose).
3. For the sandbox: open the account switcher (top left) → **Sandboxes** → create one. Do every step below in it, then
   again in live mode.

## 2. Products and prices

Under **Product catalog → Add product**, create four products: **Member**, **Business**, **Nonprofit** and **Founder
Business**. Give each product its prices below. For each price:

1. Choose **Recurring** with a flat price (not usage-based or metered), currency **USD**, the amount and the billing
   period ("every") from the table.
2. Open **Advanced** (or "More options") and set the **Lookup key** to the key in the table, exactly as written.
3. Under **Metadata**, add one entry: key `plan`, value the same lookup key.

The lookup key is how the site finds each price, so a typing mistake means a member can't pay. If a price ever has to
be replaced, give the new price the same lookup key (Stripe offers to move it over) and the same `plan` metadata.

| Product | Amount | Lookup key | Every |
| --- | --- | --- | --- |
| Member | $25.00 | `member_monthly` | month |
| Member | $250.00 | `member_yearly` | year |
| Business | $45.00 | `business_monthly` | month |
| Business | $450.00 | `business_yearly` | year |
| Nonprofit | $220.00 | `nonprofit_yearly` | year |
| Founder Business | $25.00 | `founder_business_monthly` | month |
| Founder Business | $295.00 | `founder_business_yearly` | year |

Monthly Member has a 3-month minimum. That is the site's rule, enforced by its own Cancel button, so nothing in Stripe
sets it. The founding members' free 2027 is not a price or a coupon either: the site gives it as a trial ending on
1 January 2028.

## 3. The first-year coupon

Member yearly costs $100 for its first year in 2027. Under **Product catalog → Coupons → Create coupon**:

1. **Type:** fixed amount off, **USD**, amount off **$150.00**.
2. **Duration:** once (the first invoice only).
3. **ID:** `first_year_2027` (open the ID field and type it; Stripe makes up a random one otherwise).
4. No end date, no limit on redemptions, and no product restriction. The site applies it once per person, only to
   Member yearly in 2027.

## 4. The customer portal

The portal is Stripe's page where a member updates her card and reads her invoices. Under **Settings → Billing →
Customer portal**:

1. **Payment methods:** on (she can update her card).
2. **Invoice history:** on.
3. **Customer information:** off.
4. **Cancellations:** off. Cancelling is the site's own button, because the portal can't keep the 3-month minimum.
5. **Subscriptions** (switching plans) and **pausing:** off. Upgrades are the site's own button too.
6. **Default redirect link** (the "return to" page): the site's address followed by `/account/billing`, for example
   `https://new.thewomenscollective.club/account/billing`.
7. Save.

## 5. The webhook endpoint

The webhook is how Stripe tells the site that a card was saved, a payment went through or failed, a membership
changed, or an event ticket was paid for. Under **Developers → Webhooks → Add endpoint** (in Workbench: **Webhooks → Create an event destination**, with
**Events from:** your account and **Payload style:** snapshot; a thin payload carries no object and every event would
be refused). The setup script makes it for you, as a snapshot endpoint:

1. **Endpoint URL:** the site's address (the server's `APP_URL`) followed by `/api/stripe/webhook`, for example
   `https://new.thewomenscollective.club/api/stripe/webhook`. Not the apex `thewomenscollective.club`: it answers that
   address with a redirect, and Stripe does not follow one, so every event would fail. In the sandbox, use the address the sandbox run uses.
2. **API version:** `2025-02-24.acacia`. The code reads Stripe's messages in this version's shape; a newer one moves
   fields it reads. The Dashboard offers only the account's own version and the latest one, and a new account's own is
   the latest, so make this endpoint with `scripts/stripe-setup.ts` ("Steps 2 to 5 in one command" above), which
   sets the version through the API. An endpoint's version never changes after it is made: one on another version is
   deleted and made again.
3. **Events:** select exactly these, and nothing else:
   - `customer.subscription.created`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
   - `customer.subscription.paused`
   - `customer.subscription.resumed`
   - `invoice.paid`
   - `invoice.payment_failed`
   - `invoice.payment_action_required`
   - `invoice.voided`
   - `setup_intent.succeeded`
   - `checkout.session.completed`
   - `checkout.session.expired`
   - `charge.refunded`
   - `refund.failed`
   - `charge.dispute.created`
4. Save, then open the endpoint and **Reveal** its **Signing secret** (it starts with `whsec_`). Hand it over as in
   step 9.

The two Checkout events, `charge.refunded` and `refund.failed` are for one-off payments (event tickets bought online
and headshots): `charge.refunded` for a refund made in Stripe's dashboard, which gives back a ticket's seat or declines
a headshot request, and `refund.failed` for a refund that failed after Stripe called it done (a closed card), which the
admins are told of, a membership's too. `charge.dispute.created` only tells the admins that a payment was disputed;
they answer it in Stripe's dashboard. A saved card for a membership comes from `setup_intent.succeeded`. The site stores and ignores any event it
doesn't use.

## 6. Billing settings and Stripe's own emails

The site sends its own emails for a failed payment, a card that needs her to confirm a payment, the end of the founding
members' free year and the reminder before a yearly renewal. Stripe sends the receipts. None of this can be set through the API, so
the setup script only reminds you of it. (Stripe moves these pages now and then: if a name differs, search the
Dashboard for the setting's own words.)

1. **Billing → Revenue recovery → Retries:** turn **Smart Retries** on (the recommended schedule), and set **If all
   retries for a payment fail** to **Cancel the subscription**. Any other choice breaks the site's rule: "leave past
   due" would keep a member who never pays at her tier for good, and "pause" or "mark as unpaid" leaves a subscription
   behind that blocks or doubles her next one.
2. **Billing → Revenue recovery → Emails:** **Send emails when card payments fail** off, and the reminder when a payment
   needs 3-D Secure or another confirmation off.
3. **Settings → Billing → Email notifications and customer management:** **Send emails about upcoming renewals** off.
   Leave the email **before a free trial ends** on: the site reminds only the founding members before their free 2027
   ends, and card networks require a reminder before every free trial turns into a charge, which includes everyone
   whose card is saved before 1 January 2027.
4. **Settings → Business → Customer emails:** **Successful payments** on and **Refunds** on. These are the receipts.
   (Whether Stripe or the site sends receipts is open decision 7; until you decide, it is Stripe.)

## 7. The site's restricted key

The site uses a **restricted key**, never the account's secret key, so it can do only what it needs. Under
**Developers → API keys → Create restricted key**, name it `TWC site`, and set:

| Resource | Permission |
| --- | --- |
| Customers | Write |
| Checkout Sessions | Write |
| Subscriptions | Write |
| Invoices | Write |
| Refunds | Write |
| Customer portal | Write |
| Prices | Read |
| Events | Read |
| Charges | Read |
| Setup Intents | Read |

Everything else stays **None**. Copy the key (it starts with `rk_test_` in the sandbox and `rk_live_` in live mode) and
hand it over as in step 9. In live mode, the site refuses to start with payments on unless the key starts with
`rk_live_` and the signing secret with `whsec_`.

## 8. A read-only key for the check

The check in "Check the account" below reads the setup and changes nothing. Make it its own restricted key, named
`TWC contract check`, with **Read** on Prices, Coupons, Webhook Endpoints and Customer portal, and **None** everywhere
else. It is used from a laptop or CI and never goes on the server.

## 9. Handing the values over

Hand each value to whoever installs the server's settings, through a password manager's shared item, never email,
chat, a screenshot or the repository. They go into the server's `/etc/twc-natasa/app.env` (sandbox values into the
sandbox run's `.env.local` instead):

| Value | Setting |
| --- | --- |
| The site's restricted key (step 7) | `MEMBERSHIP_STRIPE_SECRET_KEY` |
| The webhook's signing secret (step 5), set as soon as the webhook exists: with payments still off, the site then keeps Stripe's events and applies them when payments go on | `MEMBERSHIP_STRIPE_WEBHOOK_SECRET` |
| The site's address, already set | `APP_URL` |
| `true`, only after the live checks pass | `PAYMENTS_ENABLED` |

The read-only key of step 8 is `MEMBERSHIP_STRIPE_CONTRACT_KEY`, kept wherever the check runs. No publishable key is
needed: no Stripe script runs on the site's pages.

## Check the account

`scripts/stripe-contract.ts` reads the account through the read-only key and prints one PASS or FAIL line for the
key, each price (amount, currency, interval, flat rather than metered, `plan` metadata, one active price per lookup key),
the coupon (amount, once, no product, use or date limits), the webhook endpoint (address, status, exactly the events of
step 5, API version, and only one endpoint at that address), the portal (card and invoices on; customer information,
cancelling, switching plans and pausing off; return page) and the statement descriptor (set, and 10 characters or
fewer). When the key may not read the account, the descriptor's line says CHECK instead and is yours to look at in
the Dashboard; it never fails the run. It prints no key or id, exits 1 when any line fails, and runs on a live key
only with `--live`:

```sh
MEMBERSHIP_STRIPE_CONTRACT_KEY=<the sandbox's rk_test_ key> APP_URL=https://<the sandbox run's address> bun run scripts/stripe-contract.ts
MEMBERSHIP_STRIPE_CONTRACT_KEY=<the live rk_live_ key> APP_URL=https://new.thewomenscollective.club bun run scripts/stripe-contract.ts --live
```

Run it after the sandbox setup, again after the live setup, and after any change in the dashboard.

## The dry run (B8)

The sandbox half, step by step, is [STRIPE-SANDBOX-RUN.md](STRIPE-SANDBOX-RUN.md). These are the checks the threat model
([2026-12-07-membership-payments-threat-model.md](superpowers/specs/2026-12-07-membership-payments-threat-model.md),
"For B8's live dry run") lists as impossible to prove against the test stand-in. Do them in the sandbox, then live,
before `PAYMENTS_ENABLED=true` goes on the live site. Each one either passes or stops the launch.

1. **The webhook reaches the site through Cloudflare and Caddy.** In the endpoint's page, **Send test event**
   (`invoice.paid`). Its delivery shows a 2xx answer. A 400 means the signing secret installed doesn't match the
   endpoint's; a 403 or a challenge page means Cloudflare is stopping Stripe. In
   Cloudflare, Security → Events shows no challenge for Stripe's requests to `/api/stripe/webhook`.
2. **The API version matches.** The endpoint's page shows `2025-02-24.acacia` (the contract check's webhook line says
   so too). In check 6, once her invoice is paid, her row in the `subscriptions` table has its status and a
   `synced_at`: the site found the subscription where this version puts it. **Developers → Events** is no proof: it
   shows events at the account's default version, not the endpoint's.
3. **The site's key has the permissions of step 7 and no more.** Every step of check 6 succeeds with no
   `[stripe] request failed: 403` line in the server's log (`journalctl -u twc-natasa | grep '\[stripe\]'`), and the
   key's page lists only step 7's permissions.
4. **Stripe's own failed-payment and renewal emails are off, Smart Retries on, receipts on** (step 6). In the sandbox,
   check 6's declined renewal sends the site's email and no Stripe email.
5. **The prices and the coupon are there.** The contract check passes in full: every lookup key has one active price
   at the right amount with its `plan` metadata, and `first_year_2027` exists.
6. **A real run.** In the sandbox: apply with test card `4242 4242 4242 4242`, approve her in the admin, and check that
   her subscription in Stripe has its trial ending on 1 January 2027 (1 January 2028 for a founding member). Then a
   3-D Secure card, `4000 0027 6000 3184`, for the off-session path: once its invoice is due (end the trial now:
   `stripe subscriptions update <sub_…> --trial-end=now`; a test clock can't be used, because the site makes its
   customers without one, and Stripe may hold the invoice as a draft for up to an hour), the site sends the email with Stripe's hosted page,
   from `invoice.payment_action_required`. Live: the club's own card through the same steps, then cancel it from the
   admin's Refund (within 14 days) and see the refund in Stripe and the cancellation on her billing page.
7. **`CLIENT_IP_HEADER` is the header Cloudflare sets** (`cf-connecting-ip`, the default), so the limits on
   `/api/billing/setup` count real visitors: eleven quick "Save card" openings from one network within 10 minutes get the
   eleventh refused, while another network at the same time is not.
8. **The backup keeps the billing tables** (live only). The night after check 6, run `twc-natasa-restore-drill` on the server (README
   "Backup"): it ends `PASS restore drill`, and `sqlite3 <scratch>/data/twc.db 'select count(*) from billing_events'` in
   its scratch folder counts the events of check 6, ids intact, so a replay after a restore stays a no-op. Remove the
   scratch folder after.
