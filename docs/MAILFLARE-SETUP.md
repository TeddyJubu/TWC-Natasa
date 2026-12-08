# Club mail on Mailflare: setup, cutover and undo

The steps that put the club's mailboxes (support@, then info@) on Mailflare in the club's own Cloudflare account, and
link them to /admin. The design and its reasons are in
[docs/superpowers/specs/2026-12-08-mailflare-design.md](superpowers/specs/2026-12-08-mailflare-design.md). Run every
step only with the owner's word: it changes the club's Cloudflare account and, at the cutover, where its mail goes.

What the site does with it ships off: nothing changes on the site until step 7 sets three server settings.

**Never remove the domain inside Mailflare** (Admin → Domains → Delete). Its clean-up deletes the zone's MX records and
the sending subdomain the site sends every email through. Every undo below is done in the Cloudflare dashboard instead.

## What it touches

| Thing | Change | Undo |
| --- | --- | --- |
| D1 `twc-mail`, R2 `twc-mail-raw`, queues `twc-mail-inbound`, `twc-mail-outbound`, `twc-mail-agent`, `twc-mail-inbound-dlq` | created (step 2) | delete them (step 11) |
| Worker `twc-mail` and its custom domain `mail.thewomenscollective.club` (Cloudflare adds the DNS record itself) | created (step 3) | delete the Worker; the domain goes with it |
| Email Routing catch-all of `thewomenscollective.club` | Mailflare points it at the Worker when the domain is connected (step 4); step 5 sets it back to off | — |
| Routing rule `support@` → Worker `twc-mail` | Mailflare adds it (step 4) | disable it |
| Routing rule `support@` → Gmail (rule `6c1d13389b674bf3bc5b7863e6e2ff74`, added 2026-12-08) | disabled (step 6) | enable it |
| Routing rule `info@` → Worker `twc-mail` | Mailflare adds it (step 9) | disable it |
| Routing rule `info@` → Gmail | disabled (step 9) | enable it |
| MX, SPF, DKIM, DMARC, the sending subdomain | **none**: they exist and match; step 5 checks that nothing moved | restore from the step 1 snapshot |
| `/etc/twc-natasa/app.env` on the VPS | three lines (step 7) | delete them and restart |

`hello@` and `dmarc-reports@` keep forwarding to Gmail. Cloudflare applies only the first rule listed for an address,
so a forward left enabled above Mailflare's rule keeps winning: the switch is always disabling the forward, never
adding a second rule for the same address.

## What the owner provides

- **Deploy token** (Wrangler's `CLOUDFLARE_API_TOKEN`), account `416feb67f7ed19f656f66c43e3a8c902` only: Workers Scripts
  Edit, D1 Edit, Workers R2 Storage Edit, Queues Edit, Account Settings Read; zone `thewomenscollective.club`: Workers
  Routes Edit. Revoke it after step 3. (Or no token: run steps 2 and 3 after `npx wrangler login` on the owner's machine.)
- **Runtime token**, the Worker secret `CF_TOKEN` (Mailflare's `docs/deploy-cloudflare.md`): an account API token with
  one policy for zone `thewomenscollective.club` only (DNS Edit, Zone Read, Zone Settings Edit, Email Routing Rules
  Edit) and one for the account (Email Sending Edit). Mailflare uses it to connect the domain and to add or remove a
  mailbox's routing rule. Step 10 narrows it.
- No new plan: the account is on Workers Paid already (its Email Sending sends to any address). No Mailflare licence:
  one account with its own personal mailboxes is the free Community edition.

Never paste a token into a chat, a file in this repository or a command line: type it at Wrangler's prompt
(`wrangler secret put`) or `read -s` it into the shell that runs the commands.

## 1. Snapshot

On any machine, before anything changes:

```sh
D=thewomenscollective.club; TS=$(date -u +%Y%m%dT%H%M%SZ)
{ for t in MX TXT; do echo "== $t"; dig +short $t $D; done
  echo "== dmarc"; dig +short TXT _dmarc.$D
  for s in cf2024-1 cf-bounce; do echo "== dkim $s"; dig +short TXT $s._domainkey.$D; done
  echo "== cf-bounce"; dig +short MX cf-bounce.$D; dig +short TXT cf-bounce.$D
} > mail-dns-before-$TS.txt
```

In the dashboard (Email → Email Routing → Routing rules), note every rule in its order and the catch-all (on
2026-12-08: `info@`, `hello@`, `dmarc-reports@` and `support@` forward to Gmail; catch-all disabled, Drop). Keep both
in the Captain's handoff folder.

## 2. The fork and the resources

A Worker named `mailflare` already serves the owner's own teddyjubu.dev mail on this account, so the club's instance
gets its own name and its own database, bucket and queues. The rename lives in `wrangler.jsonc` only, kept as one
commit on a fork (AGPL §13: the people who use it can get its source; the fork is that source).

```sh
gh repo fork hieunc229/mailflare --clone --fork-name twc-mail
cd twc-mail
git checkout -b club 12ab561edfafdcd7ab913216e0e5cf353a50bcd7   # the commit the design was read at (v0.5.7)
```

Edit `wrangler.jsonc`, and nothing else:

- `"name": "twc-mail"`, and the self-binding `services[0].service`: `"twc-mail"`.
- Add `"vars": { "CF_EMAIL_WORKER_NAME": "twc-mail" }`: the Worker its routing rules point at (default `mailflare`,
  which would send the club's mail to the other instance).
- Add `"routes": [{ "pattern": "mail.thewomenscollective.club", "custom_domain": true }]`.
- `d1_databases[0].database_name`: `"twc-mail"`; `r2_buckets[0].bucket_name`: `"twc-mail-raw"`.
- Every queue name `mailflare-…` → `twc-mail-…` (the producers, the consumers and the dead-letter queue).
- Each `ratelimits[].namespace_id` `100x` → `200x`, so the two instances on this account never share a counter.
- Remove the `"ai"` binding: the Assistant stays off (it would send members' mail to Workers AI).

Create the resources, in Eastern North America where the members are:

```sh
npm ci --ignore-scripts
export CLOUDFLARE_ACCOUNT_ID=416feb67f7ed19f656f66c43e3a8c902
read -s CLOUDFLARE_API_TOKEN && export CLOUDFLARE_API_TOKEN   # the deploy token
npx wrangler d1 create twc-mail --location enam
npx wrangler r2 bucket create twc-mail-raw --location enam
for q in twc-mail-inbound twc-mail-outbound twc-mail-agent twc-mail-inbound-dlq; do npx wrangler queues create $q; done
```

Put the database id `d1 create` printed into `d1_databases[0].database_id` (an id, not a secret), then
`git commit -am "twc-mail: the club's instance"` and push the branch.

## 3. Deploy

Until step 4 makes the club account, **whoever opens `/setup` first becomes Mailflare's administrator**: Mailflare has
no setup token. So, before deploying, close the address to everyone but the owner: Cloudflare dashboard → Zero Trust →
Access → Applications → Add → Self-hosted, name `twc-mail setup`, domain `mail.thewomenscollective.club` (every path),
one Allow policy: Emails → the owner's address (login by one-time PIN). Access on the Free plan costs nothing. Run step 4
straight after the deploy, in the same sitting.

```sh
npm run deploy                     # the build, then wrangler deploy
npx wrangler secret put CF_TOKEN   # the runtime token, typed at the prompt
curl -sI https://mail.thewomenscollective.club/setup | head -1   # a redirect to Access's login: the gate holds
```

Revoke the deploy token now (an upgrade, step 12, needs a new one).

## 4. The club account and the domain

Open `https://mail.thewomenscollective.club/setup`. Mailflare checks its configuration and creates its tables.

- Create the **first account with the username `support`**: its address becomes
  `support@thewomenscollective.club`, the pilot mailbox. Name it "The Women's Collective". Recovery email: the owner's.
  Use a passkey, and add an authenticator under Settings → Account security.
- Domain `thewomenscollective.club`, receiving **Cloudflare**, sending **Cloudflare**. If it offers to replace MX
  records, answer **no**: they are Cloudflare's already. A conflict it reports is a stop; compare with step 1's
  snapshot with the Captain.

Connecting the domain does three things in the zone: it asks Cloudflare for the Email Routing DNS records (present
already), points the **catch-all** at Worker `twc-mail`, and adds the rule `support@` → Worker `twc-mail`.

Then lift the gate (the site's calls in step 7 can't pass it): Zero Trust → Access → Applications → `twc-mail setup` →
Delete. And check that nobody else can register:

```sh
curl -s -X POST https://mail.thewomenscollective.club/api/auth/register -H 'Content-Type: application/json' -d '{}'
# {"error":"Registration is closed after the first account is created"}
```

The person who holds this account (the owner's decision 2) is the only one who signs in to Mailflare; every admin
reads and answers through /admin. That person reads everything the club's mailboxes receive, the site's own mail to
them included: Natasa's site account signs in with `support@`, so its password-reset links land there. /admin's Club
mail never shows the site's own mail (anything from `EMAIL_FROM`), so the other admins can't use one; but the holder
can. Either the holder is Natasa, or her site account moves to an address of her own before step 6 (the owner's call).

## 5. Check what connecting changed

Catch-all: today mail to an address nobody has is refused; with the catch-all on the Worker it is accepted and kept
in no mailbox. Set it back: Email → Email Routing → Routing rules → Catch-all address → **Disabled** (action Drop).

Repeat step 1's `dig` into `mail-dns-after-connect.txt` and `diff` the two files: **no difference**. In Routing rules
the only new line is `support@` → Worker `twc-mail`. If it is listed **above** the Gmail forward for support@, the
pilot has started already: that is step 6's state; carry on there.

In Mailflare: leave CalDAV and CardDAV off, set backups to daily, and turn on nothing that needs a licence.

## 6. Pilot: support@

1. Dashboard → Routing rules → the `support@` forward to Gmail (rule `6c1d13389b674bf3bc5b7863e6e2ff74`) →
   **Disable** (not delete: enabling it is the undo). `support@` → Worker `twc-mail` is now the only enabled rule for
   that address.
2. From an outside address (a Gmail of the owner's), write to `support@thewomenscollective.club`. It shows in
   Mailflare's inbox within a minute.
3. Reply from Mailflare. At Gmail, "Show original": SPF **pass**, DKIM **pass** (`d=thewomenscollective.club`),
   DMARC **pass**.

If any of it fails: undo (enable the Gmail forward, disable the Worker rule) and stop.

## 7. Link the site

In Mailflare, signed in as the club account:

- Admin → Mailboxes → `support@`: its id (`mbx_…`) is the last part of the page's address.
- Settings → API keys → New key: name `twc-site`, scopes **read**, **send** and **jmap** only, mailboxes: the club's
  (`support@` now, `info@` too after step 9), never all. It asks you to confirm your identity first. Copy the key once.

On the VPS, as root (the deploy never touches this file):

```sh
TS=$(date -u +%Y%m%dT%H%M%SZ); cp -p /etc/twc-natasa/app.env /etc/twc-natasa/app.env.before-mailflare-$TS
cat >> /etc/twc-natasa/app.env   # type the three lines, then Ctrl-D, so the key never sits in shell history:
# MAILFLARE_URL=https://mail.thewomenscollective.club
# MAILFLARE_API_KEY=<the key>
# MAILFLARE_MAILBOXES=support@thewomenscollective.club=<mbx id of support@>
systemctl restart twc-natasa
journalctl -u twc-natasa --since -2min | grep -i mailflare   # nothing: a partial set warns here
curl -s https://new.thewomenscollective.club/healthz
```

Check, signed in as an admin: /admin → Inbox has a **Club mail** tab; it lists support@'s mail; opening the pilot
message shows its text and marks it read in Mailflare; a reply from /admin arrives at the Gmail in the same thread.
On a contact message in the Inbox, **Reply by email** sends from the first mailbox listed, and the row then says
"Replied … by …". A new contact-form alert to the admins carries the sender as its Reply-To.

**Mailflare deletes every key when the club account's password or two-step sign-in changes.** /admin then says
Mailflare refused the site's key: make a new key (this step) and replace the `MAILFLARE_API_KEY` line.

## 8. Watch

Better Stack → a keyword monitor on `https://mail.thewomenscollective.club/login` (200), alerting the owner. Give the
pilot a few days: mail reaches support@ and nothing bounces.

## 9. Cutover: info@

With the owner's word, on a weekday morning New York time:

1. Mailflare → Admin → Mailboxes → New mailbox → **Personal inbox**, `info@`, display name "The Women's Collective".
   Mailflare adds `info@` → Worker `twc-mail`. If it is listed after the Gmail forward, mail still goes to Gmail.
2. A new key covering both mailboxes (step 7); on the VPS replace the `MAILFLARE_API_KEY` and `MAILFLARE_MAILBOXES`
   lines, `info@` first so it is the default sender:
   `MAILFLARE_MAILBOXES=info@thewomenscollective.club=<mbx id>,support@thewomenscollective.club=<mbx id>`; restart.
   Delete the old key in Mailflare.
3. Dashboard → Routing rules → the `info@` forward to Gmail → **Disable**. Last: until this, nothing changed for info@.
4. Write to `info@` from outside: it arrives in Mailflare and in /admin → Club mail, not in Gmail. Sign up a test
   account on the site: its confirmation arrives (the site's own mail never goes through Mailflare).
   `/status/mail` says `ok`.
5. If `ADMIN_ALERT_TO` names `info@` or `support@`, point it at the admins' own addresses before this cutover: Club
   mail hides the site's own mail, so the alerts would be read nowhere in /admin but the Inbox, and they would crowd the
   club's own mail out of the hundred messages Club mail looks at.

A copy in Gmail is possible without a licence: the mailbox's routing rules in Mailflare → forward to the Gmail address
and **keep a copy**. It is the owner's decision 4 (default: no copy).

## Undo

- **Mail back to Gmail** (takes effect within a minute): Dashboard → Routing rules → enable the `info@` and `support@`
  Gmail forwards; disable the two `→ Worker twc-mail` rules. Mail that came in meanwhile stays in Mailflare (export it
  there as .mbox).
- **The site back to before:** delete the three `MAILFLARE_` lines from `app.env` (or restore the
  `.before-mailflare-` copy) and `systemctl restart twc-natasa`. The Club mail tab, Reply by email and the alerts'
  Reply-To go away; nothing else changes.
- Never through Mailflare's own domain removal (top of this page).

## 10. Narrow the runtime token

Once both mailboxes exist, make a new `CF_TOKEN` without DNS Edit and Zone Settings Edit (zone: Zone Read, DNS Read,
Email Routing Rules Edit; account: Email Sending Edit), put it with `npx wrangler secret put CF_TOKEN` (deploy token
needed) and revoke the old one. Check: Admin → Domains → the domain's DNS check still loads; creating and deleting a
test mailbox (`test-narrow@`) still adds and removes its routing rule. If either fails, put the wider token back and
note it in the handoff: this narrowing is not verified against Mailflare.

## 11. Taking it away for good

Only after the undo has run for a week with nothing missed: export each mailbox (.mbox), then delete the Worker
`twc-mail`, the D1 database, the R2 bucket's objects and the bucket, and the four queues, and delete the disabled
`→ Worker twc-mail` rules. The DNS needs nothing.

## 12. Upgrading Mailflare

Read Mailflare's changelog between the pinned commit and the new one. On the fork, merge the new upstream commit into
`club` (the rename commit stays), `npm ci --ignore-scripts && npm run deploy` with a fresh deploy token, then apply
the database migrations Mailflare reports as pending in its admin pages. Repeat step 7's checks. The site uses only
`GET /api/v1/messages`, `POST /api/v1/send` and JMAP `Email/set` at `/jmap/api` (`src/server/mailflare.ts`); a change to
any of them in the changelog is a change on the site first.

## A member asks to be deleted

The site's deletion (`/account` or an admin's Remove) does not reach Mailflare. In Mailflare, search each mailbox for
her address, delete the messages and empty Trash. Note in the request's record that it was done.
