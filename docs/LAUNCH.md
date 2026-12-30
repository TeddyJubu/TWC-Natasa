# Launch day: lifting the preview

The site has been a private preview behind `SITE_PIN`. Launch is **unsetting `SITE_PIN` and restarting the app**: no
rebuild. Every page reads the PIN per request (`sitePinOn`, `src/server/config.ts`; `previewOn`,
`src/app/site-preview.ts`), so the same release that served the preview serves the public site. This runbook is for
the server, as root, on the VPS. Run the steps in order; each one's check passes before the next. Each has its undo.

Rehearsed end to end on 2026-12-07 on a scratch rebuild restored from the live backup (README "Hosting and deploy"), with
SITE_PIN set first as on live. The server commands ran as written: steps 1 and 2 (with the demo seeded there), step 4's
switch and its undo, and step 6's `journalctl` and `sqlite3` queries. The scratch server has no Caddy and no public
hostname, so the HTTP checks of steps 4 and 5 ran against the app's own address with `Host: new.thewomenscollective.club`
(`smoke-cutover` with `SMOKE_CONNECT`, the browser through a tunnel), not through Cloudflare and Caddy. The headers that
those two layers add or remove were therefore not seen, and on launch day the checks run against the public host as
written. Step 3, the apex and redirect rows of `smoke-cutover`, Cloudflare and the search consoles were read through only.

Hosts: the app is the apex `thewomenscollective.club` since the apex move (`docs/APEX-MOVE.md`); `new.thewomenscollective.club`
is its old address, whose pages the app sends there with a 301 (`APP_OLD_URLS`). Paths: release
`/opt/twc-natasa-releases/current`, data `/var/lib/twc-natasa/data`, env `/etc/twc-natasa/app.env`, Caddy
`/opt/nbwc/Caddyfile` (shared with other projects: touch only the TWC blocks), backups `/var/backups/twc-natasa`.

## What changes when the PIN comes off

| PIN-only behaviour | Where | At launch |
|---|---|---|
| Every page, `/api`, `/media` and asset needs the PIN cookie; the form pages, sign-in and the members' calendar feed are open | `src/server/site-pin.ts`, `src/server/pin-open.ts` | `pinGate` does nothing without `SITE_PIN`; the code stays. |
| The form pages and sign-in show only the name in the header, and the footer's links load from the server | `AppNav bare`, `AppFooter bare`, `StatusPage` (`src/app/layout/`) | Runtime: full nav and router links once `SITE_PIN` is unset. |
| After sign-in, `/auth` hands her on to `?next=` with a full page load, so the gate sees that page | `src/routes/auth.tsx` | Runtime: drawn in the browser once `SITE_PIN` is unset. |
| `/calendar.ics` is `private, max-age=300` (only the browser that entered the PIN keeps it) | `src/features/calendar-feed/calendar-feed.server.ts` | Runtime: `public, max-age=300`. |
| Event covers are `private, max-age=3600` | `src/server/covers.ts` | Runtime: `public, max-age=60` for a listed event. |
| A production start refuses while demo members exist and `SITE_PIN` is unset | `checkDemoBeforeLaunch`, `src/server/demo-seed.ts` | Step 2 removes them, so the restart in step 4 starts. |
| `X-Robots-Tag: noindex, nofollow` and doubled security headers on both app hosts | Caddy (`/opt/nbwc/Caddyfile`; both proxy blocks are tracked and the same after their first line: `deploy/caddy/thewomenscollective.club.caddy` and `deploy/caddy/new.thewomenscollective.club.caddy`) | Step 3: merge "launch day: drop the PIN-era Caddy headers" (TeddyJubu/TWC-Natasa#145, from both blocks), install both blocks. |
| The 404 and error pages' links load from the server | `src/app/layout/StatusPages.tsx` | Kept: a full load there is harmless. |

Not tied to the PIN, so unchanged at launch: `robots.txt`, `llms.txt` and `llms-full.txt` (`src/server/site-text/`,
already the public texts), `sitemap.xml`, custom forms' `noindex` (`/f/<slug>`, until the CRM's "listed" switch),
`X-Robots-Tag: noindex` on signed-in pages, `/review`, `/spotlight` and the calendar feeds.

## The server's settings on launch day

Every setting the app reads, with its value on launch day. They live in `/etc/twc-natasa/app.env` (README "Hosting and
deploy"), which only root on the VPS writes: the deploy never touches it, so every line here is the owner's, by hand.
Step 4 changes one line; every other change is a decision of its own, made before or after launch, never with the PIN.
`src/app/launch-doc.test.ts` holds this table to the names the code reads.

| Setting | On launch day | Who sets it |
|---|---|---|
| `SITE_PIN` | Unset: step 4 deletes the line. | Step 4. |
| `NODE_ENV` | `production`, as today. | Unchanged. |
| `APP_URL` | `https://thewomenscollective.club`, as since the apex move (`docs/APEX-MOVE.md`); the old address is in `APP_OLD_URLS`, below. Every email link, Better Auth's origin and Stripe's webhook and portal addresses use it, so it stays the site's address after launch. | Unchanged. |
| `HOST`, `PORT` | As today: the bridge address both proxy blocks send to (`deploy/caddy/thewomenscollective.club.caddy`, `deploy/caddy/new.thewomenscollective.club.caddy`). | Unchanged. |
| `DATA_DIR` | `/var/lib/twc-natasa/data`, as today. | Unchanged. |
| `APP_OLD_URLS` | `https://new.thewomenscollective.club` once the site is on the apex (`docs/APEX-MOVE.md`): the old origin stays trusted, its pages go to the apex and its calls, feeds and unsubscribes are answered in place. | The apex move, step 3. |
| `APP_OLD_CALLS` | Unset until every console names the apex, then `redirect` (the old host's calls get a 308). | The apex move, "Afterwards". |
| `PIN_COMING_SOON` | `home` while the PIN is on (the owner's "Home only", 2026-12-12: without the PIN, `/` and `/constellations` are the app's own pages with no member on them; `on` shows the coming-soon pages instead); with the PIN gone it changes nothing, so the line may go with `SITE_PIN`. | The apex move, step 1, and "The open home". |
| `BETTER_AUTH_SECRET` | As today (changing it signs everyone out). | Unchanged. |
| `CF_EMAIL_ACCOUNT_ID`, `CF_EMAIL_API_TOKEN`, `EMAIL_FROM` | As today. | Unchanged. |
| `ADMIN_ALERT_TO` | As today. While it is set, the club inbox gets every admin alert and each admin's own email copy starts off (Account → Notifications); unset, every admin gets them (TWCN-19). | Unchanged. |
| `ADMIN_EMAILS` | The admins' addresses, comma-separated (owner's decision, 2026-12-15). A confirmed account on the list becomes an admin at start and at her next sign-in; taking an address off doesn't remove the role (README "Admins"). Unset: admins are only the ones already in the database. | The owner, in `app.env`, whenever an admin is added (then restart). |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_ACCOUNT`, `GMAIL_TOKEN_KEY` | Unset: admin Mail off (no Mail tab, no Reply by email, no call to Google). All four or none; then Nataša connects Gmail on /admin → Mail. | The owner, by [docs/GMAIL-MAIL-SETUP.md](GMAIL-MAIL-SETUP.md), whenever he decides. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Unset: browser push off (no "Turn on notifications on this device" button, no service worker registered, nothing sent). All three or none; a partial set warns at start and stays off. Make the key pair once with `node -e 'const {privateKey:k}=require("crypto").generateKeyPairSync("ec",{namedCurve:"P-256"});const j=k.export({format:"jwk"});const p=Buffer.concat([Buffer.from([4]),Buffer.from(j.x,"base64url"),Buffer.from(j.y,"base64url")]).toString("base64url");console.log(["VAPID_PUBLIC_KEY",p].join("=")+"\n"+["VAPID_PRIVATE_KEY",j.d].join("="))'` and set `VAPID_SUBJECT=mailto:info@thewomenscollective.club`. The private key is **secret**; changing the pair turns off every device until she turns it on again. | The owner, in `app.env`, whenever he decides (TWCN-19). |
| `CLUB_ADDRESSES` | Unset: `info@`, `support@` and `hello@thewomenscollective.club` are the club's mail in admin Mail. | Unchanged. |
| `BEEHIIV_API_KEY`, `BEEHIIV_PUBLICATION_ID` | As today. | Unchanged. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | As today. The button shows when `VITE_GOOGLE_AUTH` in the tracked `.env` (built into the release) is `true` and both of these are set (read at run time). | Unchanged. |
| `CAL_API_KEY`, `CAL_API_URL`, `CAL_WEB_URL`, `CAL_WEB_PRIVATE_URL` | As today. | Unchanged. |
| `CAL_ACCOUNTS`, `CAL_DEFAULT_ACCOUNT` | Unset: one business. | Unchanged. |
| `EVE_SHARED_SECRET` | As today, equal to the one in `/etc/twc-natasa/eve.env`. | Unchanged. |
| `EVE_URL` | Unset: `http://127.0.0.1:8790`, where `twc-eve` listens. | Unchanged. |
| `EVE_DAILY_MESSAGES` | Unset: 300 a day per admin. | Unchanged. |
| `EVE_ADMIN_WRITES` | Unset: Eve only reads (TWCN-20). Before TWCN-20 she could prepare changes with no switch, so this turns that off until it is set. `on`: she prepares changes, every one confirmed by the admin on its card; payment ones still refuse while `PAYMENTS_ENABLED` is off, Mail ones while Gmail isn't connected. *Undo:* remove the line and `systemctl restart twc-natasa.service`. | The owner, when Eve's changes go on. |
| `CLIENT_IP_HEADER` | Unset: `cf-connecting-ip` (checked before step 1). | Unchanged. |
| `OUTBOX_PER_RECIPIENT_DAY`, `OUTBOX_PER_HOUR` | Unset: the outbox's defaults (README "Environment", the outbox). | Unchanged. |
| `LEXICON_EVERYONE` | Unset: "Everyone" reads as "All members" (owner decision 2026-11-24). | The owner, if she changes that decision. |
| `MESSAGES_URL`, `MESSAGES_SECRET` | Unset: private messages are off (no Messages link or button, no request to the service, `/messages` is the not-found page). Both or neither; the start refuses an address that is not an https origin without a path, and a key under 32 characters. | The owner, once the messages service is deployed and has the same key. |
| `WEEKLY_EMAIL` | Unset (no Monday email) unless the owner has turned it on; `on` starts it the next Monday. | The owner. |
| `WELCOME_EMAIL` | `off` while the owner has the welcome email paused (her decision, 2026-12-17): approving emails nobody. Remove the line and restart to turn it back on. | The owner. |
| `NOTIFY_NEW` | Unset: the notifications new with TWCN-19 (replies, loves, Guestbook notes, event reminders, guests accepting, headshot decisions, new members and events in a constellation, the admins' headshot, guest and form alerts and morning summary) and the daily and weekly summaries send nothing. `on` once the owner has approved their wording (`src/features/notifications/texts.ts`). | The owner. |
| `NOTION_API_KEY`, `NOTION_MEMBERS_SOURCE` | Unset: the home page's North Brooklyn band shows no member count. A Notion integration's key (shared with the club's member list) and that list's data source id; the server counts the rows whose Person type is Member, keeps the answer 15 minutes, and sends the browser only the number (`src/features/member-count/`). | The owner, whenever the count should show. |
| `NOTION_EVENTS_SOURCE` | Unset: the club's Notion events calendar is not written to. With `NOTION_API_KEY` above (the integration must also be shared with the calendar), the calendar's data source id; an admin's save or cancel of an event on the club's own calendar then writes the event's title and its start and end there, one way, after it has committed (`src/features/cal/notion-mirror.server.ts`). | The owner, when the calendar should follow the site. |
| `PAYMENTS_ENABLED` | Unset: no membership payment and no ticket sale. `true` only after `docs/STRIPE-SETUP.md`'s setup (one command, `scripts/stripe-setup.ts`), live checks and dry run pass; the start refuses without the two values below. | The owner, after `docs/STRIPE-SETUP.md`. |
| `MEMBERSHIP_STRIPE_SECRET_KEY`, `MEMBERSHIP_STRIPE_WEBHOOK_SECRET` | Unset until the owner hands them over (`docs/STRIPE-SETUP.md` step 9): the restricted live key and the live webhook's secret. | The owner. |
| `MEMBERSHIP_STRIPE_API_URL` | Never set in production: the start refuses it. | Nobody. |
| `AI_HELPER`, `AI_HELPER_MODEL` | Unset: the Lexicon's AI parts are off. `AI_HELPER_MODEL=fake` is the local stand-in, which the start refuses. Not before the privacy policy names them (`docs/LEGAL-PAGES-REQUIRED.md`). | The owner. |
| `ANTHROPIC_BASE_URL` | Unset: calls go to Anthropic's own API. With `AI_HELPER` on, the start refuses any other address, since the privacy policy says members' words go to Anthropic and nowhere else. | Nobody. |
| `ANTHROPIC_API_KEY` | Unset in `app.env` (Eve doesn't use it: her Fireworks key is in `eve.env`); needed here only with `AI_HELPER`. | The owner, with `AI_HELPER`. |

Event tickets have no setting of their own: they sell only while `PAYMENTS_ENABLED` is `true`. Bring a guest has
none either: it is on while an admin's guest waiver on `/admin/guests` is not empty, and off while it is.

Before `PAYMENTS_ENABLED=true` (a blocker, found in the sandbox run, TWCN-18): **the site's key refunds without a
person's approval.** Make one 50-cent refund on a payment of the club's with the live site key, as
`docs/STRIPE-SETUP.md` step 7 says. If Stripe answers `approval_required`, every admin **Refund** button fails until
the approval rule (on the account, or the key's own) is lifted. Payments stay off until it is.

## Before step 1 (all must be true)

- [ ] **The launch-prep pull request (TeddyJubu/TWC-Natasa#144, which brought this file) is merged and deployed** while the
      PIN is still on, ahead of launch for soak time once the owner agrees (with `SITE_PIN` set it changes nothing on the
      server): `readlink /opt/twc-natasa-releases/current` is its merge commit or later, and `curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/healthz` gives `200`.
- [ ] **Legal pages live**: `/privacy`, `/terms`, `/code-of-conduct` no passage still marked for the owner or a lawyer (`docs/LEGAL-PAGES-REQUIRED.md`).
      Check: each gives `200`, the footer links all three, and `curl -s https://thewomenscollective.club/privacy | grep -c 'Draft, not in effect'` (and the other two) gives `0`.
- [ ] **Edge injection closed** (README "Hosting and deploy", GAP-1): Cloudflare password, 2FA and API tokens rotated,
      members and audit log reviewed, the `cf-w-416feb67` script deleted, no Snippets, Zaraz, Apps or rules rewriting
      HTML, Rocket Loader and Email Obfuscation off (Email Obfuscation turned off 2026-12-07; the `/cdn-cgi/` check stays, since it
      comes back with a click). Check: `curl -s -H 'Accept: text/html' https://thewomenscollective.club/ | grep -ci betaflight` gives `0` (Cloudflare injects only into an answer to a client that accepts HTML), and so do
      `curl -s https://thewomenscollective.club/join | grep -c '/cdn-cgi/'` (a form page, open behind the PIN) and
      `curl -s -H 'Accept: text/html' https://thewomenscollective.club/ | grep -c '/cdn-cgi/'` (the coming-soon front): Email Obfuscation inserts `/cdn-cgi/…/email-decode.min.js`
      and turns addresses into `/cdn-cgi/l/email-protection` links. Both are same-origin, so the CSP doesn't stop them; `smoke-cutover`
      flags the script (any same-origin `<script src>` outside `/assets/` and the coming-soon front's `/__soon/site.js`). It also reports
      Cloudflare Web Analytics' beacon (`static.cloudflareinsights.com`), which Cloudflare injects with the page's nonce and whose
      reports the app's `connect-src` refuses: the owner decides whether it stays (allow its origin, with a test) or goes.
- [ ] **Backups and alerts** (README "Backup", "Alerts"): last night's `journalctl -u twc-natasa-backup --since yesterday` ends with `off-site copy: … is up to date`;
      `twc-natasa-alert "Test alert" "Testing the TWC alert email."` reaches the admins.
- [ ] **Restore drill passed on** `2026-12-07` (on that night's backup; within the last 7 days on launch day, else run it again and
      write the new date here): `twc-natasa-restore-drill` printed `PASS restore drill`.
- [x] **HSTS on the apex**: resolved by the apex move. The apex is the app, whose own header (`strict-transport-security: max-age=31536000`,
      no `includeSubDomains`) it now sends; `curl -sI https://thewomenscollective.club/ | grep -ci strict-transport-security` prints `1`.
- [ ] **Uptime monitors on the apex** (Better Stack): 5355504 on `https://thewomenscollective.club/healthz`, and 5366539 on
      `https://thewomenscollective.club/status/mail` (keyword `ok`; it answers 503 `stuck` when mail is stuck), pointed there by the
      apex move's step 7 (`docs/APEX-MOVE.md`). On `new.*` they would stay green while the apex is down, since the old
      address serves both in place for good.
- [ ] **Caddy matches the repository**: `systemctl start twc-natasa-drift.service` reports no `differs` line for the TWC blocks.
- [ ] **The smoke check passes behind the PIN**: `cd /opt/twc-natasa-releases/current && bash -c 'read -rsp "PIN: " SMOKE_PIN && export SMOKE_PIN && exec bun scripts/smoke-cutover.ts --open-home'` (`--open-home` while `PIN_COMING_SOON=home`; type the PIN at the silent prompt, so it stays out of the shell history and the process list, and it goes when that shell ends). Since the apex move every row passes (the old apex addresses, the coming-soon front a visitor sees, new.* sent to the apex),
      except the analytics beacon's line until the owner has decided on it (the edge-injection item above).
- [x] **The apex's old addresses**: since the apex move the app answers them (`legacyRedirect`, `src/server/old-host.ts`):
      the old `.html` pages go to their pages, `/apply` to `/join`, `/login` to `/auth`, and `/` is the app's home for a
      visitor without the PIN too (`PIN_COMING_SOON=home`; the coming-soon page with `on`), then everyone's at step 4.
- [ ] **The visitor's address reaches the app** (`CLIENT_IP_HEADER`, the per-IP limits): `sqlite3 -readonly /var/lib/twc-natasa/data/twc.db "select count(*), coalesce(sum(ipAddress is null or ipAddress in ('', 'unknown')), 0) from session"`
      prints `0` as its second number, and a request that skips Cloudflare is refused:
      `curl -s -o /dev/null -w '%{http_code}\n' --resolve thewomenscollective.club:443:<the server's address> https://thewomenscollective.club/healthz` gives `403`, and the same for `new.thewomenscollective.club`.

## 1. Back up everything the launch touches

```sh
TS=$(date -u +%Y%m%dT%H%M%SZ)
sqlite3 /var/lib/twc-natasa/data/twc.db ".backup '/var/backups/twc-natasa/pre-launch-$TS.db'"
sqlite3 /var/backups/twc-natasa/pre-launch-$TS.db 'pragma quick_check'      # ok
cp -p /etc/twc-natasa/app.env /etc/twc-natasa/app.env.before-launch-$TS
cp -p /opt/nbwc/Caddyfile /opt/nbwc/Caddyfile.before-launch-$TS
tar -czf /var/backups/twc-natasa/pre-launch-uploads-$TS.tgz -C /var/lib/twc-natasa/data uploads   # step 2 deletes the demo members' upload folders
echo $TS                                                                    # keep it for the undos below
```

**Check:** `quick_check` prints `ok`, and `ls -l /var/backups/twc-natasa/pre-launch-$TS.db /var/backups/twc-natasa/pre-launch-uploads-$TS.tgz /etc/twc-natasa/app.env.before-launch-$TS /opt/nbwc/Caddyfile.before-launch-$TS` lists all four, and `tar -tzf /var/backups/twc-natasa/pre-launch-uploads-$TS.tgz | head` lists `uploads/avatars/…` and `uploads/feed/…`.
**Undo:** nothing to undo; these are the copies the later undos use.

## 2. Remove the demo members

They share one known password: with the PIN gone anyone could sign in as one and read the members-only directory.

```sh
cd /opt/twc-natasa-releases/current
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --remove --dry-run   # the count, nothing removed
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --remove --confirm
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --check              # exit 0
```

The dry run prints `<n> real account(s); demo rows: users <n>, …` and `DRY RUN: would remove the demo rows above and their upload folders.` With the demo seeded that is `users 100`. A restore of the live backup on 2026-12-07 had `users 0`: the demo isn't on live, so `--confirm` removes nothing and `--check` passes. Run the step anyway, since that is the check. The removal deletes every
`@demo.twc.invalid` account with its applications, posts, loves, replies, sessions and upload folders, and rewinds the
catalogue numbers if no real member was numbered after them (README "Demo data"; tested in `src/server/demo-seed.test.ts`).

**Check:** `--check` exits `0`, and
`sqlite3 /var/lib/twc-natasa/data/twc.db "select count(*) from \"user\" where email like '%@demo.twc.invalid'"` prints `0`.
**Undo:** never copy the snapshot over the live database: `/join` and the other forms stay open behind the PIN, so it would drop every real application, message and sign-up since step 1. Demo members are only needed behind the PIN; if you go back behind it and want them again, seed them anew as README "Demo data" says (`scripts/seed-demo.ts --confirm`, which refuses while any demo row is left). The snapshot is for undoing a removal that went wrong: read what you need from it with `sqlite3`, row by row. A folder removed by mistake comes back from the uploads archive alone: `tar -xzf /var/backups/twc-natasa/pre-launch-uploads-$TS.tgz -C /var/lib/twc-natasa/data uploads/<bucket>/<id>`, then `chown -R www-data: /var/lib/twc-natasa/data/uploads/<bucket>/<id>`.

## 3. Caddy: the PIN-era headers on both app blocks

Do this right before step 4: until the PIN comes off, the PIN page already says `noindex` itself. The change is its own
pull request, "launch day: drop the PIN-era Caddy headers" (TeddyJubu/TWC-Natasa#145), merged only now: the nightly drift
check compares the server's blocks with main, so merged earlier it would report them as differing every night. It drops
the `header { … }` block from both proxy blocks, the apex's `deploy/caddy/thewomenscollective.club.caddy` and the old
address's `deploy/caddy/new.thewomenscollective.club.caddy`, which stay the same after their first line
(`src/app/caddy-rules.test.ts`): `X-Robots-Tag "noindex, nofollow"` goes, and the app's own tested `X-Content-Type-Options`,
`Referrer-Policy` and `Permissions-Policy` are no longer doubled.

**3a. Merge the pull request and wait for the deploy.** Merge TeddyJubu/TWC-Natasa#145, then wait for
`twc-natasa-deploy.timer` to deploy it (or start `twc-natasa-deploy.service`).
*Check:* `grep -cE '^[[:space:]]*X-Robots-Tag[[:space:]]' /opt/twc-natasa/deploy/caddy/new.thewomenscollective.club.caddy /opt/twc-natasa/deploy/caddy/thewomenscollective.club.caddy`
prints `0` for each (a comment naming the header doesn't count), and
`curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/healthz` gives `200`.
*Undo:* revert the pull request on GitHub; the next deploy brings the `header { … }` block back into the checkout.

**3b. Install the block, with an undo copy.**

```sh
cp -p /opt/nbwc/Caddyfile /opt/nbwc/Caddyfile.before-launch-caddy-$TS
```

In `/opt/nbwc/Caddyfile`, replace the `thewomenscollective.club { … }` block with
`/opt/twc-natasa/deploy/caddy/thewomenscollective.club.caddy` and the `new.thewomenscollective.club { … }` block with
`/opt/twc-natasa/deploy/caddy/new.thewomenscollective.club.caddy` (only those two blocks; the file is shared with other
projects).
*Check:* `diff /opt/nbwc/Caddyfile.before-launch-caddy-$TS /opt/nbwc/Caddyfile` shows only each block's `header { … }`
lines and their comment, twice.
*Undo:* `cp -p /opt/nbwc/Caddyfile.before-launch-caddy-$TS /opt/nbwc/Caddyfile`.

**3c. Validate.** `caddy validate --config /opt/nbwc/Caddyfile`.
*Check:* it ends `Valid configuration`. *Undo:* if not, 3b's undo; Caddy is still running the old file.

**3d. Reload Caddy** as for any block change (README "Hosting and deploy").
*Check:* `curl -sI https://thewomenscollective.club/healthz | grep -ci x-robots-tag` and
`curl -sI https://new.thewomenscollective.club/healthz | grep -ci x-robots-tag` (served in place there) both print `0`, and
`curl -sI https://thewomenscollective.club/healthz | grep -ci '^permissions-policy'` prints `1`. That one is the app's
(`camera=(), microphone=(), geolocation=(), payment=()`); the PIN-era block's own, with `interest-cohort=()` instead of
`payment=()`, is the one gone: `curl -sI https://thewomenscollective.club/healthz | grep -i '^permissions-policy'` shows `payment=()`.
*Undo:* 3b's undo, validate, reload.

**3e. Run the drift check.** `systemctl start twc-natasa-drift.service`, then `journalctl -u twc-natasa-drift -n 20`.
*Check:* no `differs` line (for the two app blocks or anything else). *Undo:* nothing to undo; a `differs` line for a block
means 3b pasted something else, so paste it again and repeat 3c to 3e.

## 4. Lift the PIN

```sh
sed -i '/^SITE_PIN/d' /etc/twc-natasa/app.env
grep -c '^SITE_PIN' /etc/twc-natasa/app.env      # 0
systemctl restart twc-natasa
systemctl is-active twc-natasa                   # active
```

A restart that fails with `Demo members are still in the database` means step 2 didn't happen: run it, then restart.

**Check:**
- `curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/` gives `200` with no cookie, and the body has no PIN form: `curl -s https://thewomenscollective.club/ | grep -c '/__pin'` prints `0`.
- `curl -sI https://thewomenscollective.club/` has one each of `content-security-policy`, `permissions-policy`, `referrer-policy`, `x-content-type-options`, `strict-transport-security: max-age=31536000`, and no `x-robots-tag`; the same for `/about`.
- The form pages now carry the site's nav: `curl -s https://thewomenscollective.club/join | grep -c 'aria-label="Main"'` prints `1` (it printed `0` behind the PIN).
- `curl -sI https://thewomenscollective.club/calendar.ics | grep -i cache-control` says `public, max-age=300`.
- `curl -sI 'https://thewomenscollective.club/review?t=x'` (and `/spotlight?t=x`) gives `404` with `cache-control: private, no-store` and `x-robots-tag: noindex`; `/members` redirects (`307`) to `/directory` with `x-robots-tag: noindex`.
- A hashed asset from the page (`curl -sI https://thewomenscollective.club/assets/<name>.js`) has `cache-control: public, max-age=31536000, immutable`.
- `cd /opt/twc-natasa-releases/current && bun scripts/smoke-cutover.ts --launch` passes (as root, from the release, which holds the script) (it also fails on any `X-Robots-Tag` on the apex's home page, and leaves out the coming-soon rows, which end with the PIN).
- In a private window: sign in from `/auth?next=/events`; she lands on `/events` without a full page reload, and the header is the full nav.

**Undo (back behind the PIN):** `cp -p /etc/twc-natasa/app.env.before-launch-$TS /etc/twc-natasa/app.env`, `systemctl restart twc-natasa`; then step 3's undo. `curl -s https://thewomenscollective.club/ | grep -c '/__pin'` prints `1` again.

## 5. Search engines

```sh
curl -s https://thewomenscollective.club/robots.txt | grep -E '^(Allow|Sitemap):'       # Allow: /  and  Sitemap: https://thewomenscollective.club/sitemap.xml
curl -s https://thewomenscollective.club/sitemap.xml | grep -c '<loc>'              # the public pages
curl -s https://thewomenscollective.club/sitemap.xml | grep -c -- '-demo-'          # 0
```

Then, by hand: in Google Search Console add the domain property `thewomenscollective.club` (a DNS TXT record in
Cloudflare), submit `https://thewomenscollective.club/sitemap.xml` and request indexing of `/` (and a recrawl, after
the edge injection). In Bing Webmaster Tools import the site from Search Console and submit the same sitemap.

**Check:** both consoles show the sitemap as read, with no error. **Undo:** remove the sitemap in each console; after
going back behind the PIN, use Search Console's Removals for the site until it is public again.

## 6. The first hour

Run the live check first ("After every deploy" below), with a test member. Then watch, every 10–15 minutes:
- `journalctl -u twc-natasa --since '-15 min' | grep -iE 'error|failed|refus'`: nothing new beyond the usual.
- `curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/healthz` and `/status/mail` give `200`; the uptime monitors stay Up.
- The outbox drains: `sqlite3 /var/lib/twc-natasa/data/twc.db "select status, count(*) from outbox group by status"` shows no growing `pending`, `queued` or `erase_queued` (an email, a newsletter sign-up and a newsletter removal waiting) and no new `failed` or `capped`.
- 5xx at the edge: Cloudflare → Analytics → Traffic, status codes, for the apex (and `new.*`, whose pages now only redirect); Caddy's log for the app block if one is configured.
- Sign-ups and applications arrive: `sqlite3 /var/lib/twc-natasa/data/twc.db "select count(*) from \"user\" where createdAt > strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 hour')"` and the admin Inbox and Applications.
- Rate limits: a burst of `429` in Cloudflare's analytics from one country or ASN is a bot; add a WAF rule rather than loosening the app's limits.

Roll back (step 4's undo) on any of: `/healthz` down for more than 2 minutes, `/status/mail` `stuck`, a member's data
showing to a visitor, or a page that fails for everyone.

## 7. Thirty days later: delete the launch data copies

Step 1's database snapshot and uploads archive hold member data, and the nightly backup's 30-day cleanup matches
neither name. Once the launch has held for 30 days, delete those two, and only copies older than 30 days, so a newer
set from a relaunch stays; a member who deleted her account since is then kept no longer than the nightly backups keep
her:

```sh
find /var/backups/twc-natasa -maxdepth 1 \( -name 'pre-launch-*.db' -o -name 'pre-launch-uploads-*.tgz' \) -mtime +29 -print -delete   # +29: 30 whole days or more
```

Keep `app.env.before-launch-*` and `Caddyfile.before-launch-*`/`Caddyfile.before-launch-caddy-*`: they hold no member
data, the nightly backups don't contain them, and they are what step 3's and step 4's undos restore.

**Check:** it printed the step-1 files by name, and `ls -l /var/backups/twc-natasa/pre-launch-*` lists none from the launch's `$TS` (only a newer set from a relaunch, if any).
**Undo:** none. The snapshot and archive are only needed for step 2's undo, and after 30 days the nightly backups (`nightly-*.db`, `uploads-*.tgz`, kept 30 days) are the restore point.

## After every deploy: the live check

`scripts/live-check.ts` walks the live site in Chromium the way a visitor and a member would, and stops at the first
thing that is wrong. Run it after every deploy, and after step 4 on launch day. It runs from a checkout with its
dependencies installed (`bun install`; it uses `@playwright/test` from the devDependencies, nothing in the app bundle)
on a Linux box or Mac with Chromium: Playwright's own (`bunx playwright install chromium`) or one named by
`CHROMIUM_PATH`. Not on the VPS.

What it checks, with a screenshot of each step:
- `/membership`: each arch's price and terms, monthly and yearly, as `src/features/membership/plans.ts` sets them.
- `/join`: zip 11103 finds Western Queens, its "Join Western Queens" opens the form in Queens, the plan step lists
  Guest, Member and Business at their prices, and choosing Member opens step 1.
- `/constellations`: the same zip search.
- `/events`: the upcoming list, and the detail page of one event of each access kind listed (members, guests,
  ticketed) with its "Who it's for" facts.
- `/calendar.ics`, read by a real iCalendar parser (ical.js) as a subscribed calendar app reads it: every event once by
  its UID, starting before it ends, linked to the site's own event page, a cancelled one marked both ways, and no
  call's link anywhere.
- With a test member: signing in; `/account`'s welcome (or, once her card is in the directory, that it isn't shown);
  three Lexicon answers saved and picked for her card, read back after a reload, her card turned to show them on its
  back, and all put back; a market listing added, read back and removed; the week's question card; "View directory
  card" showing what she has (a card with nothing on its back, as a new member's is, is a front with Learn more and
  nothing to turn); `/directory` opening and closing the first other member's profile dialog that has facts in it; that member's profile page, every page of her book in its index; its Share dialog (the link on the site's own origin, the QR code);
  its cover's buttons in the spec's order (Say hi, Book a coffee, Introduce me, Share) and Book a coffee's dialog,
  closed with Cancel so nothing is sent; her badges (one to three, each once) and her Articles and socials tab when
  she has them; the first upcoming event's Bring a guest as the server answers it (nothing while the guest waiver is
  unwritten, or which plan has it, or the form, never sent); `/account/billing`'s words (while payments are off, that
  they aren't open yet); `/feed` with the composer and its Looking-for posts flagged; `/calendar` naming its month,
  with its events or its empty month and the Members' calendar card; and signing out. Every one of these reads only.

The test member is an account made for the run and deleted after it, so no real member's page is touched:
1. Sign up at `/auth` with an address you control, and confirm it.
2. In Admin → People, approve her. Her tier stays Member, the default (a Guest has no market). Leave her without an
   admin role.
3. Run the check (type the PIN cookie value and her password at the silent prompts, so they stay out of the shell
   history and the process list; leave the PIN prompt empty once the PIN is off):

```sh
bash -c 'read -rsp "PIN cookie value (empty if none): " PIN_COOKIE_VALUE; echo; read -rsp "Test member password: " MEMBER_PASSWORD; echo
  export MEMBER_PASSWORD; [ -n "$PIN_COOKIE_VALUE" ] && export PIN_COOKIE_NAME=twc_pin PIN_COOKIE_VALUE
  exec env BASE_URL=https://thewomenscollective.club MEMBER_EMAIL=<her address> OUT_DIR=live-check-out \
    node --experimental-strip-types scripts/live-check.ts'
```

4. Delete her: Admin → People → her Details → **Remove member**.

The PIN cookie value is the `twc_pin` cookie the browser holds after typing the PIN (devtools → Application →
Cookies). Without `MEMBER_EMAIL` and `MEMBER_PASSWORD` only the public pages are walked. `LIVE_CHECK_ORIGIN` is only for
trying the script on a local build (that build's `APP_URL`); leave it unset against the live site.

**Reading it:** each step prints `ok` or `FAIL <step>: <what was wrong>`; the exit code is 0 when all passed, 1 at
the first failure or when an undo failed, 2 for a missing or wrong setting. `OUT_DIR` holds one screenshot per step (the failing step's
included) and `results.json`: each step's result and time, the failed step and whether every undo held. Neither the
output nor the file holds the PIN cookie or the password. **Undo:** what it changes it puts back, after a failure too;
if a line says `UNDO FAILED`, put that thing back by hand on her `/account` (or just remove her, step 4). Nothing
else is written: it answers no question, RSVPs to nothing and sends no form.

### The early header click

`e2e/early-click.spec.ts` clicks the header's Events and Membership links with real mouse input 0, 100 and 300 ms after
each page loads, the click TWCN-8 found dead on the live site. It only reads pages. Run it from the same checkout with
the same settings as the live check (type the PIN cookie value at the silent prompt; leave it empty once the PIN is off):

```sh
bash -c 'read -rsp "PIN cookie value (empty if none): " PIN_COOKIE_VALUE; echo; export PIN_COOKIE_VALUE
  exec env BASE_URL=https://thewomenscollective.club bunx playwright test e2e/early-click.spec.ts'
```

It runs in the installed Google Chrome (`playwright.config.ts`). On a machine without Chrome, set `CHROMIUM_PATH` to
a Chromium, as for the live check: for Playwright's own (`bunx playwright install chromium`), the path that
`node -e 'console.log(require("@playwright/test").chromium.executablePath())'` prints.

Six lines `ok`, exit code 0. A test that fails on its first line ("still the PIN page?") had no valid PIN cookie.

### Checked on the build, not here

What these cover runs in CI on every build, against the built server and stand-ins, and needs nothing on the live site:
a newsfeed photo over 8 MB shrunk in the browser and posted (`e2e/feed-photo.spec.ts`), the feed's body limits
(`test-built/body-limit.test.ts`), the calendar feed when an event moves or is cancelled (`test-built/calendar-feed.test.ts`:
the same UID at the new time a minute later, nothing doubled) and the newsletter's way out at Beehiiv
(`test-built/beehiiv.test.ts`: one opt-in, never a reactivation, deletion with the account). On the live site, once
after launch, post one photo from a phone camera to the feed and delete it.

## Before launch, and after a change to a busy page: the load check

`scripts/load-check.ts` measures the built app under load on a copy of the demo community, locally. It never touches
the live site: it builds nothing and calls nothing outside the machine it runs on. It starts the built server
(`bun run build` first) on a fresh data folder with the stand-in Cal, seeds the same demo world as the end-to-end
suite (100 members, 160 feed posts, 107 applications), and then does three things:
- It records, in Chromium, the reads that `/directory`, `/feed`, `/account`, a member profile, `/events` and an event
  page make for a signed-in member. Then it replays each page as views (the HTML plus those reads) at rising
  concurrency, spread across `--members` accounts.
- It sends the seven body-taking routes (RSVP, feed post, application, contact, guestbook note, Book a coffee, lead
  form) at per-minute rates with every rate limit left on, each visitor from its own client IP, while `--background`
  workers keep viewing pages.
- It samples the server's RSS every second and searches the server's log for `SQLITE_BUSY`.

```sh
bun run build
node --experimental-strip-types scripts/load-check.ts --out load-check-out
# Linux, the VPS's share: pin the server to 4 CPUs and the generator to the rest
taskset -c 4-9 node --experimental-strip-types scripts/load-check.ts --cpus 0-3 --out load-check-out
```

Options: `--levels 1,2,4,8,16,32,64` (concurrent viewers), `--seconds 15` per level, `--members 12`,
`--background 8`, `--write-minutes 3`, `--rates rsvp=30,feedPost=10,application=6,contact=6,guestbookNote=10,bookCoffee=10,leadForm=6`
(per minute), `--cal-ms 150` (how slowly the stand-in Cal answers an RSVP), `--give-up-ms 10000`, `--timeout-ms 15000`.
`--members` is 3 or more: the first is the Business member who receives the leads. While it records, requests to
anything but the app (the account page's map tiles) are aborted.
Playwright's Chromium, or `CHROMIUM_PATH`.

**Reading it:** one line per page and level gives views a second, p50 and p95 per view, how many failed (an error or a
timeout), and how many "met a limit", which counts apart from failures. A limit is a 429 or a server function's
refusal with 429 or 409: a refusal comes back as a 200 carrying `twc-refusal`, and is counted by the status inside it.
The 409s are the one-per-pair rules: one guestbook note to a member, and one coffee ask or two leads to her at a time. After those comes one line per write
route (ok, limited, failed), then memory at the start, the peak and the end, and the `SQLITE_BUSY` count.
`load-check-out/` holds `load-check.json` (every number, plus the RSS samples by phase) and `server.log`.

`/account` meets Better Auth's own per-IP limit on `/api/auth/list-accounts` when one address reloads it many times a
second. That is the limit working, not something a member does. On macOS the listen backlog
(`kern.ipc.somaxconn`, 128) resets connections once about 64 viewers each run a page's reads at once. Read
`ECONNRESET` there as the Mac's limit, and measure that level on Linux.

Measured 2026-12-07 on an M-series Mac (unpinned; the server is one Node process, so its JavaScript uses one core
either way), 24 members, 8 s a level. p50 / p95 per view:

| Page | ×1 | ×4 | ×16 | ×64 |
|---|---|---|---|---|
| `/directory` (5 reads) | 7 / 9 ms | 21 / 26 | 83 / 92 | 328 / 353, 30 of 1614 reset |
| `/feed` (8) | 8 / 9 | 26 / 33 | 105 / 135 | 413 / 491, 13 of 1237 reset |
| `/account` (18) | 13 / 15 | 45 / 57 | 180 / 205 | 557 / 2162, 46 of 761 reset |
| a profile (9) | 13 / 15 | 41 / 50 | 157 / 183 | 644 / 701 |
| `/events` (1) | 4 / 6 | 14 / 16 | 52 / 58 | 205 / 239 |
| an event (3) | 5 / 6 | 17 / 19 | 63 / 71 | 251 / 289 |

Throughput levels off from ×4 (about 190 views/s for `/directory` and 90 for `/account`), so latency after that
grows with the queue. The writes at the default rates, beside 8 viewers, were all 2xx with none limited: RSVP 174 /
192 ms (150 of it the stand-in Cal), feed post 11 / 40, application 7 / 15, contact 6 / 14, guestbook note 11 / 39,
Book a coffee 12 / 39, lead form 17 / 39. RSS went from 168 MB to 890 MB and stayed flat through the writes.
`SQLITE_BUSY` appeared 0 times, and the log had no error lines.

At five times those rates, with 4 members and 16 viewers, nothing failed and RSVP, application and contact stayed
unlimited. Feed posts met the per-member limit (21 of 51), and guestbook notes, coffee asks and leads met their
per-pair and per-sender rules (409s and 429s): the limits working, with 3 senders. There was still no `SQLITE_BUSY`.
