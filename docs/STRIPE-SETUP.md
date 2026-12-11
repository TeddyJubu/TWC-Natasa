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
no clicking: the four products (with the club's statement descriptor) and seven prices under their lookup keys, the
coupon, the club's own customer portal configuration and the webhook endpoint (at the pinned API version, which the
Dashboard may not offer). Step 6 stays in the Dashboard (the API has no way to set it; the script reminds you of it at
the end), and so do the keys of steps 7 and 8. The account may be shared with another business: the script writes only
the club's objects, stops with a conflict when one of the club's names is taken by anything else, and its last line
counts what else it saw and left alone. Do this in the sandbox first, then again in live mode:

1. Do step 1 below.
2. Make a key for the script: **Developers → API keys → Create restricted key**, named `TWC setup`, with **Write** on
   Products, Prices, Coupons, Customer portal and Webhook Endpoints, and **None** everywhere else.
3. In a terminal in the repository, paste the key without it reaching the shell's history, then look at the plan:

   ```sh
   read -rs MEMBERSHIP_STRIPE_SETUP_KEY && export MEMBERSHIP_STRIPE_SETUP_KEY
   APP_URL=https://thewomenscollective.club APP_OLD_URLS=https://new.thewomenscollective.club bun run scripts/stripe-setup.ts --dry-run
   ```

   `APP_URL` is the site the account serves (in the sandbox, the sandbox run's https address), and `APP_OLD_URLS` its
   old address, as the server's `app.env` has them: an endpoint already there is reported, never doubled. The plan has one line per
   thing: `ok` (already right), `create` or `update` (the script will do it), `by hand` (only the Dashboard can), or
   `CONFLICT`: something already there that Stripe never lets change, such as a price at the wrong amount, a coupon
   with other terms or a webhook endpoint on another API version. The line says how to fix it in the Dashboard; until
   every conflict is fixed, the script changes nothing.
4. Run it, naming a new file **outside the repository** for the webhook's signing secret, which Stripe shows only when it
   makes the endpoint:

   ```sh
   APP_URL=https://thewomenscollective.club APP_OLD_URLS=https://new.thewomenscollective.club bun run scripts/stripe-setup.ts --secret-file ~/twc-webhook-secret
   ```

   It makes the changes, reads the account again and ends "The account is set up" when everything matches this guide.
   It prints no key and no secret. Running it again is safe: what is already right is left alone. A live key
   (`rk_live_…`) also needs `--live`.
5. Hand the secret in that file over as step 9 says, then delete the file. Delete the `TWC setup` key too
   (**Developers → API keys**, its menu → **Delete**): nothing else uses it.
6. Do step 6, step 7 and step 8 below, then the contract check ("Check the account").

Steps 2 to 5 below are what the script makes, for reading. Step 2's products have to be the script's: it gives them
fixed ids (`twc_member` and so on), which the site and the contract check look for and the Dashboard can't set. A
price made by hand on another product holds its lookup key, and the script stops on it (`conflict`) rather than take it
over: if it is the club's, clear its lookup key and archive it in the Dashboard, then run the script again.

## 1. The account

1. The account the club's payments go into. It is not Cal's account: Cal's paid bookings have their own keys and stay
   separate. Stripe asks for a separate account for each business that runs on its own
   (https://docs.stripe.com/get-started/account/multiple-accounts); one company may hold several, each with its own
   public name, statement descriptor and payouts. If the club shares an account with another business, everything
   account-wide is shared too: the public business name on Checkout, receipts and the portal, Stripe's own customer
   emails, the payouts and who on the team sees the members (step 6 lists them). The site's code works either way: it
   touches only the club's objects.
2. The statement descriptor (what appears on her bank statement) is set on the club's four products, never on the
   account, whose own stays as it is: the setup script sets `TWC CLUB` on them (`--descriptor` sets another), and Stripe
   puts a product's descriptor on her subscription's charges in place of the account's. Ticket and headshot payments
   add `TWC CLUB` after the account's own prefix. Keep it to **10 characters or fewer**: every 1 January charge ends a
   free trial, and on such a charge Stripe keeps only the first 10 characters and adds `* TRIAL OVER`, so a longer one
   would read `WOMENS COL* TRIAL OVER`. The contract check reads the products' descriptors.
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

The portal is Stripe's page where a member updates her card and reads her invoices. The club has its own portal
configuration, marked with the metadata `twc` = `club`, which the site names on every portal session; the account's
default configuration, under **Settings → Billing → Customer portal**, is left as it is (in a shared account it is the
other business's). The setup script makes the club's configuration with these settings (the Dashboard can't make a
second configuration):

1. **Payment methods:** on (she can update her card).
2. **Invoice history:** on.
3. **Customer information:** off.
4. **Cancellations:** off. Cancelling is the site's own button, because the portal can't keep the 3-month minimum.
5. **Subscriptions** (switching plans) and **pausing:** off. Upgrades are the site's own button too.
6. **Default redirect link** (the "return to" page): the site's address followed by `/account/billing`, for example
   `https://thewomenscollective.club/account/billing`.

## 5. The webhook endpoint

The webhook is how Stripe tells the site that a card was saved, a payment went through or failed, a membership
changed, or an event ticket was paid for. Under **Developers → Webhooks → Add endpoint** (in Workbench: **Webhooks → Create an event destination**, with
**Events from:** your account and **Payload style:** snapshot; a thin payload carries no object and every event would
be refused). The setup script makes it for you, as a snapshot endpoint:

1. **Endpoint URL:** the site's address (the server's `APP_URL`) followed by `/api/stripe/webhook`, for example
   `https://thewomenscollective.club/api/stripe/webhook`, the site's address since the apex move (`docs/APEX-MOVE.md`). An
   endpoint made before it, at `new.thewomenscollective.club`, is moved by changing its URL in the Dashboard, which keeps
   its signing secret; run the setup script with `APP_OLD_URLS=https://new.thewomenscollective.club` beside `APP_URL`
   and it stops with a conflict rather than make a second endpoint, whose new secret the server would not know. Stripe follows no redirect, so the old address keeps serving the webhook in place until then.
   In the sandbox, use the address the sandbox run uses.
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

1. **Billing → Revenue recovery → Automations → New automation**, named `TWC club payments`: trigger **Subscription
   payment fails**, filter **Product** = Member, Business, Nonprofit and Founder Business, then the actions **Start retry
   policy** (a new policy with **Smart Retries** on, the recommended schedule) and **Cancel subscription**. Stripe runs
   it in place of the account's own retry settings for the club's subscriptions only, which sets **If all
   retries for a payment fail** to **Cancel the subscription** for the club whatever the account's default is. Any other ending
   breaks the site's rule: "leave past due" would keep a member who never pays at her tier for good, and "pause" or
   "mark as unpaid" leaves a subscription behind that blocks or doubles her next one. In an account of the club's own,
   **Billing → Revenue recovery → Retries** may say the same instead.

The rest of this step is **account-wide**: in an account shared with another business, it changes that business's too,
so it is the owner's to decide with it.

2. **Billing → Revenue recovery → Emails:** **Send emails when card payments fail** off, and the reminder when a payment
   needs 3-D Secure or another confirmation off. If they stay on, a member gets Stripe's email and the site's.
3. **Settings → Billing → Email notifications and customer management:** **Send emails about upcoming renewals** off.
   Leave the email **before a free trial ends** on: the site reminds only the founding members before their free 2027
   ends, and card networks require a reminder before every free trial turns into a charge, which includes everyone
   whose card is saved before 1 January 2027.
4. **Settings → Business → Customer emails:** **Successful payments** on and **Refunds** on. These are the receipts.
   (Whether Stripe or the site sends receipts is open decision 7; until you decide, it is Stripe.)
5. **Settings → Business → Public details and Branding:** the name, logo and colours members see on Checkout, the
   portal, invoices and receipts. In a shared account they are the other business's.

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

**Its refunds must go through with no person's approval.** In the sandbox run (TWCN-18), every refund from the owner's
restricted keys was answered `approval_required` ("This action requires human approval before it can be completed. An
approval request has been created and is awaiting review."), a new key included. The site then marks the refund
failed and tells the admins, so every **Refund** button fails until someone approves it in Stripe. The rule may be an
approval rule on the account (Dashboard settings for approvals or team permissions that cover refunds) or a setting of
the key itself; Stripe's answer names neither. Test it with one refund of 50 cents on a test payment, using the
site's key:
`curl https://api.stripe.com/v1/refunds -u <the site's key>: -d payment_intent=<pi_…> -d amount=50`. It passes when
the answer is a refund (`"object": "refund"`), and fails on `approval_required` or "There is already an approval request
waiting". Reject any approval request the test leaves.

## 8. A read-only key for the check

The check in "Check the account" below reads the setup and changes nothing. Make it its own restricted key, named
`TWC contract check`, with **Read** on Products, Prices, Coupons, Webhook Endpoints and Customer portal, and **None** everywhere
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
key, each price (amount, currency, interval, flat rather than metered, `plan` metadata, one active price per lookup key,
on one of the club's products), the coupon (amount, once, no product, use or date limits), the webhook endpoint
(address, status, exactly the events of step 5, API version, and only one endpoint at that address), the club's own
portal configuration (exactly one marked `twc` = `club`; card and invoices on; customer information, cancelling,
switching plans and pausing off; return page) and the statement descriptor (on each of the club's products, 10
characters or fewer). It looks at nothing else in the account. It prints no key or id, exits 1 when any line fails, and runs on a live key
only with `--live`:

```sh
MEMBERSHIP_STRIPE_CONTRACT_KEY=<the sandbox's rk_test_ key> APP_URL=https://<the sandbox run's address> bun run scripts/stripe-contract.ts
MEMBERSHIP_STRIPE_CONTRACT_KEY=<the live rk_live_ key> APP_URL=https://thewomenscollective.club bun run scripts/stripe-contract.ts --live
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
   3-D Secure card, `4000 0027 6000 3184`, for the off-session path: once its invoice is due (end the trial a minute
   ahead, as [the sandbox run's check 4](STRIPE-SANDBOX-RUN.md#4-the-checks) says; a test clock can't be used, because the site makes its
   customers without one, and Stripe holds the invoice as a draft for up to an hour unless it is finalized), the site sends the email with Stripe's hosted page,
   from `invoice.payment_action_required`. Live: the club's own card through the same steps, then cancel it from the
   admin's Refund (within 14 days) and see the refund in Stripe and the cancellation on her billing page.
7. **`CLIENT_IP_HEADER` is the header Cloudflare sets** (`cf-connecting-ip`, the default), so the limits on
   `/api/billing/setup` count real visitors: eleven quick "Save card" openings from one network within 10 minutes get the
   eleventh refused, while another network at the same time is not.
8. **The backup keeps the billing tables** (live only). The night after check 6, run `twc-natasa-restore-drill` on the server (README
   "Backup"): it ends `PASS restore drill`, and `sqlite3 <scratch>/data/twc.db 'select count(*) from billing_events'` in
   its scratch folder counts the events of check 6, ids intact, so a replay after a restore stays a no-op. Remove the
   scratch folder after.
9. **Refunds from the site's key need no approval** (a go-live blocker; step 7). The 50-cent test refund of step 7,
   made with the live `rk_live_` key on the club's own payment of check 6, comes back as a refund, not
   `approval_required`.
