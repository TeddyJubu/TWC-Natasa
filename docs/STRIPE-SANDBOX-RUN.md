# The sandbox run

This proves the club's Stripe payments against a real Stripe **sandbox** before anything is tried live (TWCN-18). It
covers what the test stand-in (`e2e/fake-stripe.ts`) can't prove: the checks of [the dry run](STRIPE-SETUP.md#the-dry-run-b8),
done in the sandbox, plus the points the go-live audit left to the sandbox. It runs on one computer against a local build
with demo data. Nothing touches the live server, live Stripe or the club's real members.

The tunnel's address changes with every run. It goes in no file in the repository, and the tunnel runs only for the
length of the run.

## What you need

- A Stripe sandbox (Dashboard → the account menu → **Sandboxes**), with:
  - its secret key (`sk_test_…`), used only by the setup script and deleted from your shell after;
  - the site's restricted key of [step 7](STRIPE-SETUP.md#7-the-sites-restricted-key), made in the sandbox (`rk_test_…`);
  - the read-only key of [step 8](STRIPE-SETUP.md#8-a-read-only-key-for-the-check) (`rk_test_…`).
  Restricted keys can only be made in the Dashboard, by hand.
- `brew install cloudflared stripe/stripe-cli/stripe`, then `stripe login` into the sandbox.
- A checkout of the code being proved, built (`bun install && bun run build`), on Node 22.

Keep everything the run makes in one folder outside the repository, for example `~/.twc-sandbox/`, made with
`mkdir -m 700`. Delete it at the end.

## 1. The tunnel

```sh
cloudflared tunnel --url http://127.0.0.1:8788
```

It prints an `https://….trycloudflare.com` address: that is `SANDBOX_URL` below. Leave it running. Its requests come
through Cloudflare, which sets `cf-connecting-ip`, the site's default `CLIENT_IP_HEADER`, as it does in front of the live
site. If the tunnel restarts, its address changes: delete the sandbox's webhook endpoint in the Dashboard and run step 2
again with the new address.

`stripe listen` is not used. It can't send events at the pinned API version (`2025-02-24.acacia`), only the account's
default or the latest, so it would not prove what the live endpoint sends.

## 2. Set up the sandbox account

```sh
MEMBERSHIP_STRIPE_SETUP_KEY=<sk_test_…> APP_URL=<SANDBOX_URL> bun run scripts/stripe-setup.ts --dry-run
MEMBERSHIP_STRIPE_SETUP_KEY=<sk_test_…> APP_URL=<SANDBOX_URL> bun run scripts/stripe-setup.ts --secret-file ~/.twc-sandbox/webhook-secret
```

The first prints the plan and changes nothing. The second makes the products (with the statement descriptor `TWC CLUB`),
prices, coupon, the club's own portal configuration and the webhook endpoint (at `2025-02-24.acacia`), writes the
endpoint's signing secret to that file, and lists what is left by hand: the automation and the emails of
[step 6](STRIPE-SETUP.md#6-billing-settings-and-stripes-own-emails). Make the automation now; the account-wide settings
are the owner's to decide, so read them and note what they are.

Pass: the run ends with no conflict or error, a second run plans nothing, its last line counts what else the account
holds as left alone (in a sandbox of a shared account: what the sandbox copied from it), the portal accepts a
configuration made at its own version (`PORTAL_CONFIG_VERSION`) with no `business_profile`, and the account's default
portal configuration is unchanged.

## 3. The site

A settings file, `~/.twc-sandbox/env` (never `.env.local` in a checkout someone else uses):

```sh
DATA_DIR=/Users/<you>/.twc-sandbox/data
APP_URL=<SANDBOX_URL>
PORT=8788
BETTER_AUTH_SECRET=<openssl rand -base64 32>
PAYMENTS_ENABLED=true
MEMBERSHIP_STRIPE_SECRET_KEY=<the step 7 rk_test_ key>
MEMBERSHIP_STRIPE_WEBHOOK_SECRET=<the contents of ~/.twc-sandbox/webhook-secret>
CAL_API_URL=<the stand-in Cal's address, for the ticket check>
CAL_API_KEY=<any value>
```

`NODE_ENV` stays unset: in production the server refuses an `rk_test_` key, so the sandbox can't run as production.
That production check is the live run's, behind the real Caddy.

```sh
mkdir -p ~/.twc-sandbox/data
DATA_DIR=~/.twc-sandbox/data DEMO_PASSWORD=<a password> node --experimental-strip-types scripts/seed-demo.ts --confirm
node --env-file=$HOME/.twc-sandbox/env server.mjs 2>&1 | tee ~/.twc-sandbox/server.log
```

Make one demo account an admin:
`sqlite3 ~/.twc-sandbox/data/twc.db "insert into user_roles (user_id, role) select id, 'admin' from \"user\" where email = 'demo-001@demo.twc.invalid'"`.
No email is sent (no `CF_EMAIL_*`). Each email the site would send is a row in the `outbox` table, which is where the
checks below read it:
`sqlite3 ~/.twc-sandbox/data/twc.db "select subject, body from outbox order by id desc limit 5"`.

## 4. The checks

Each check passes or fails. Keep what it shows (a log line, a table row, the Dashboard's word) as the evidence for
the report, with no key, no signing secret and no tunnel address.

1. **The contract.**
   `MEMBERSHIP_STRIPE_CONTRACT_KEY=<step 8 key> APP_URL=<SANDBOX_URL> bun run scripts/stripe-contract.ts`
   prints PASS on every line, the portal line about the club's own configuration and the descriptor line about the
   club's products. (Dry-run checks 2's endpoint half and 5.)
2. **The webhook arrives and is read.** `stripe trigger invoice.paid` makes real sandbox objects. The endpoint's
   deliveries in the Dashboard show 2xx, and `select type from billing_events` has the event. Its objects are no
   member's, as another business's would be: `select applied_at from billing_events` is empty for it and no
   `sync_subscription` job is queued. (Dry-run check 1, through
   Cloudflare's edge; the live Caddy path is the live run's.)
3. **A member's start.** Sign in as a demo member, apply for Member yearly from her account, and save card `4242 4242
   4242 4242` on Stripe's page. The page asks for a billing address. Approve her in `/admin` as the admin.
   - Pass: her subscription in the Dashboard is trialing, its trial ends on 1 January 2027, and it carries the
     `first_year_2027` coupon.
   - Pass: her `subscriptions` row has `status = 'trialing'` and a `synced_at`. This is where the site reads the
     invoice's subscription, so it proves the endpoint's version (dry-run check 2; the Dashboard's **Events** view shows
     the account's default version, not the endpoint's, so it can't).
4. **1 January.** End her trial a minute from now, as 1 January would:
   `stripe subscriptions update <sub_…> --trial-end=$(( $(date +%s) + 60 )) --proration-behavior=none`. Not
   `--trial-end=now`: that ends it as an update, whose invoice (`subscription_update`) the site rightly doesn't take as
   her payment, so `latest_paid_cents` stays empty. A test clock can't be used, because the site makes its customers
   without one. Stripe keeps the renewal invoice as a draft for up to about an hour; finalize and pay it to go on:
   `stripe invoices finalize_invoice <in_…>` then `stripe invoices pay <in_…>`.
   - Pass: the invoice is paid at the first-year price (the coupon applied once), her tier is Member, and
     `latest_paid_cents` is that amount.
   - Pass: the charge's `calculated_statement_descriptor` (the charge's page, or `stripe charges retrieve <ch_…>`) is
     the club's descriptor from her product, not the account's, and shows what a trial's end does to it.
5. **A declined renewal and a 3-D Secure one.** Repeat checks 3 and 4 with two more demo members, one on card
   `4000 0000 0000 0341` (it saves, then every charge is declined) and one on `4000 0027 6000 3184` (each charge asks for
   authentication).
   - Pass: the outbox has "Your membership payment didn't go through" and the 3-D Secure email, each with Stripe's
     hosted page.
   - Pass: Stripe sent no failed-payment email of its own. The trial-ending email setting stays on, and you read it by
     eye. (Dry-run check 4.)
6. **The billing page and the portal.** As the member of check 4, on `/account/billing`:
   - **Card and invoices** opens Stripe's portal with no cancel button. Change the card there; afterwards her
     subscription's `default_payment_method` is the new card (audit MEM-8).
   - **Cancel at period end**: the subscription's `cancel_at` is her period's end (audit MEM-7). Then undo it.
7. **An upgrade.** Move a Member yearly subscriber who still has the coupon to Business yearly from `/account/billing`.
   - Pass: the coupon is gone from the subscription, the trial stands, the price is $450, and `audit_log` has
     `billing.coupon_dropped`.
8. **A refund.** As the admin, Refund the member of check 4 within 14 days.
   - Pass: the refund in the Dashboard is exactly what she paid on 1 January, not $0. Her subscription has ended and her
     tier is guest again.
9. **Tickets and headshots.** Run the stand-in Cal (`e2e/fake-cal.ts`) and make its event ticketed and sold online in
   `/admin`. Buy one ticket as a visitor with `4242…`.
   - Pass: it is seated, Stripe sends the receipt, an admin's **Refund ticket** refunds it and frees the seat, and its
     charge's `calculated_statement_descriptor` ends in `TWC CLUB`.
   - Refund a second ticket paid with `4000 0000 0000 5126`. The refund succeeds, then fails. Pass: the ticket goes back
     to `refund_failed` and the admins' alert is in the outbox.
   - Buy a third with `4000 0000 0000 0259`, which is disputed. Pass: the outbox has "A payment was disputed".
   - One headshot payment, likewise.
10. **Events while payments are off.** Stop the server, remove `PAYMENTS_ENABLED`, keep the webhook secret and start it
    again. `stripe trigger charge.refunded`.
    - Pass: the event is stored with `held_at` set.
    - Put `PAYMENTS_ENABLED=true` back and restart. Pass: within a minute `held_at` is cleared and
      `stripe_refunds_seen` has the payment. This proves `GET /v1/events/:id` returns the fields the site reads.
11. **The client limit.** From one network, open the card-saving page eleven times within 10 minutes. Pass: the
    eleventh is refused, while a phone on another network is not. (Dry-run check 7.)
12. **The key's permissions.** After all of the above,
    `grep '\[stripe\] request failed: 403' ~/.twc-sandbox/server.log` prints nothing (dry-run check 3, audit HOOK-12).

Dry-run check 8 (the backup) is live only.

## 5. Closing

Stop the server and the tunnel (Ctrl-C in each). Then `rm -rf ~/.twc-sandbox`, and unset the keys from your shell. In
the sandbox, delete the webhook endpoint, which points at an address that no longer exists. The restricted keys can
stay for the next run or be rolled.
