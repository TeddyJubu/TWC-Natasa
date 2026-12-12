# Moving the site to the apex

The owner's decision (2026-12-11, "Move, stay private"): the app moves from `https://new.thewomenscollective.club` to
`https://thewomenscollective.club` and stays behind the site PIN. A visitor without the PIN sees the coming-soon pages
at `/` and `/constellations` (served by the app's PIN gate, `PIN_COMING_SOON=on`); every other closed page, `/admin`
(the pages' Log in) included, is the PIN page. `new.*` sends every page to the same path and query on the apex and keeps
answering what emails, calendars, consoles and open tabs still call there. Lifting the PIN stays its own launch step
(`docs/LAUNCH.md`).

Nothing changes on the server until the steps below: with today's `app.env` (no `APP_OLD_URLS`, no `PIN_COMING_SOON`)
the code answers exactly as before. Every step is a setting, a Caddy block or a console entry; none is a rebuild.

## What does what

| Setting / file | Effect |
|---|---|
| `PIN_COMING_SOON=on` | Without the PIN, `/` and `/constellations` are the coming-soon pages (`deploy/apex-coming-soon/`, read from the release, their addresses rewritten to this origin and their files under `/__soon/`), with a 200; every other closed page is still the PIN page (`src/server/coming-soon.ts`). |
| `PIN_COMING_SOON=home` | Instead of `on` (the owner's "Home only", 2026-12-12): without the PIN, `/` and `/constellations` are the app's own pages, with no member on them; every other page, the `/__soon/` files included, is behind the PIN (see "The open home"). |
| `APP_URL=https://thewomenscollective.club` | The site's one origin: emailed links, Better Auth (Google's redirect URI is `${APP_URL}/api/auth/callback/google`), canonicals, the sitemap. |
| `APP_OLD_URLS=https://new.thewomenscollective.club` | The old origin stays trusted (CSRF, Better Auth) and its host is answered by `src/server/old-host.ts`: a page read gets a `301` to the apex, path and query kept, `no-store` (so an undo is immediate); calls (`/api`, `/_serverFn`, every write) are served in place; the one-click unsubscribe, calendar feeds, Stripe's webhook, `/sw.js`, the manifest, `/healthz`, `/status/mail`, `/assets/*`, `/media/*` and the icons are served in place for good. Uploaded event covers saved under the old origin keep resolving to their files (`src/server/covers.ts`). The old static apex's addresses (`/apply`, `/login`, `/about.html`…) go to their pages. |
| `APP_OLD_CALLS=redirect` | Later, once no console names `new.*`: the old host's calls get a `308` to the apex (the kept list above still never moves). |
| `deploy/caddy/thewomenscollective.club.caddy` | The cutover PR makes it the app's proxy block under the apex's name (Cloudflare-only rule, noindex while private, 21 MiB, `reverse_proxy 172.18.0.1:8788`). No DNS change: the apex is already proxied by Cloudflare to this server and already has its certificate. |

## Pre-flight (the day before; read-only unless marked)

1. **The code is live.** The PR with `APP_OLD_URLS` is merged and deployed:
   `grep -c oldHostRedirect /opt/twc-natasa-releases/current/server.mjs` prints `1` or more.
2. **Rehearsal (Captain, on the server).** From the running release, against a scratch copy of the app on
   `127.0.0.1:8799` with the move's settings and no mail, Cal, Stripe or Gmail keys:
   ```sh
   cd /opt/twc-natasa-releases/current && bash scripts/apex-move-rehearsal.sh scratch   # ends "0 failed"
   ```
   It checks the apex front with and without the PIN, the old host's redirects and kept addresses, the CSRF check for
   both origins and the bridge address. Then validate the Caddy change on a copy, never the live file:
   ```sh
   C=$(docker ps --format '{{.Names}} {{.Image}}' | awk '/caddy/{print $1; exit}')
   cp -p /opt/nbwc/Caddyfile /tmp/Caddyfile.apex-rehearsal   # paste the cutover PR's two blocks over theirs in this copy
   diff /opt/nbwc/Caddyfile /tmp/Caddyfile.apex-rehearsal    # only the apex block, and new.*'s /assets line
   docker cp /tmp/Caddyfile.apex-rehearsal "$C":/tmp/Caddyfile.apex-rehearsal
   docker exec "$C" caddy validate --config /tmp/Caddyfile.apex-rehearsal --adapter caddyfile   # Valid configuration
   ```
3. **Counts that decide small steps (Captain, read-only).**
   ```sh
   sqlite3 -readonly /var/lib/twc-natasa/data/twc.db 'select count(*) from push_subscriptions'
   grep -oE '^(GOOGLE|GMAIL)_[A-Z_]+=' /etc/twc-natasa/app.env      # names only: which Google clients are on
   grep -oE '^PAYMENTS_ENABLED=' /etc/twc-natasa/app.env
   ```
4. **Owner, Google Cloud console, at least a few hours before** (Google can take hours to apply a change). In the
   member sign-in OAuth client, add the redirect URI `https://thewomenscollective.club/api/auth/callback/google` (and
   `https://thewomenscollective.club` under JavaScript origins if any are listed). If admin Mail's client exists, add
   `https://thewomenscollective.club/api/gmail/callback`. Keep the `new.*` URIs: both work side by side.
5. **Owner, Cloudflare.** Decide Web Analytics: Cloudflare injects its beacon into the app's pages, whose CSP refuses
   its report, so the apex stops counting once the app serves it. Either allow it in the app's CSP (a code change) or
   turn its automatic injection off. Check that no WAF, rate-limit, Transform, Snippet or Worker rule is scoped to
   `new.thewomenscollective.club` only; give each the apex too.
6. **Backups.** `systemctl start twc-natasa-backup.service` and check it passed.

## Cutover (Captain; about 15 minutes, one sitting, before 05:15 UTC's drift run)

Copies first, for the undo:
```sh
TS=$(date -u +%Y%m%dT%H%M%SZ); echo $TS
cp -p /opt/nbwc/Caddyfile /opt/nbwc/Caddyfile.before-apex-app-$TS
cp -p /etc/twc-natasa/app.env /etc/twc-natasa/app.env.before-apex-app-$TS
```

**1. The coming-soon front.** Add `PIN_COMING_SOON=on` to `app.env`, `systemctl restart twc-natasa`. New.*'s `/` now
shows the coming-soon pages to a visitor without the PIN (Log in still leads to the PIN page).
```sh
curl -s https://new.thewomenscollective.club/ | grep -c /__soon/              # 1 or more
curl -s https://new.thewomenscollective.club/admin | grep -c 'action="/__pin"' # 1
```

**2. The apex block.** Merge the cutover PR; within 5 minutes `/opt/twc-natasa` carries it. Paste
`deploy/caddy/thewomenscollective.club.caddy` over the apex block and `deploy/caddy/new.thewomenscollective.club.caddy`
over new.*'s in `/opt/nbwc/Caddyfile` (edit in place: the container mounts the single file, so never `mv` or `sed -i`),
validate and reload Caddy as for any block change. The apex is now the app, still with `APP_URL` at new.*: pages and the
coming-soon front work; only a sign-in on the apex is refused until step 3.
```sh
curl -sI https://thewomenscollective.club/ | grep -iE '^(HTTP|via|strict-transport|x-robots-tag)'   # 200, via Caddy, HSTS, noindex
curl -s https://thewomenscollective.club/ | grep -c /__soon/                                       # 1 or more
O=$(dig +short www.thewomenscollective.club A | head -1)
curl -s -o /dev/null -w '%{http_code}\n' --resolve thewomenscollective.club:443:$O https://thewomenscollective.club/healthz   # 403: Cloudflare only
```

**3. The origin.** In `app.env`: `APP_URL=https://thewomenscollective.club` and
`APP_OLD_URLS=https://new.thewomenscollective.club`; `systemctl restart twc-natasa`.
```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' 'https://new.thewomenscollective.club/about?x=1'   # 301 https://thewomenscollective.club/about?x=1
bash /opt/twc-natasa-releases/current/scripts/apex-move-rehearsal.sh live                                # 0 failed
```
Then by hand in a browser: enter the PIN on the apex, sign in with a password and with Google, open an event with an
uploaded cover, open `/admin`.

**4. Drift.** `systemctl start twc-natasa-drift.service`, then `journalctl -u twc-natasa-drift -n 20`: no `differs`.

**5. Cloudflare.** Caching → Purge Everything (the old static `robots.txt`, `/site.css` and fonts, and any asset 404
the old `immutable` header kept).

**6. Push.** If step 3 of the pre-flight counted any subscription, and the owner agrees, end them so nobody gets two of
each notification once she turns them on again on the apex:
`sqlite3 /var/lib/twc-natasa/data/twc.db 'delete from push_subscriptions'`.

**7. Monitors (Captain or owner, Better Stack).** Point the `new.*/healthz` and `new.*/status/mail` monitors at the apex
(the old ones stay green whatever the apex does, since new.* serves both in place); the apex monitor now gets the
coming-soon front's 200.

**8. The redirect hosts (Captain, same day).** In `/opt/nbwc/Caddyfile`, point `join.*`, `members.*`, `admin.*` and
`crm.*` at `https://thewomenscollective.club` instead of `new.*` (path and query as they keep them today). They work
meanwhile, through one more hop.

**9. The notice (owner).** Members and admins with the PIN: the site is at thewomenscollective.club now; old links still
work; enter the PIN and sign in once there; notifications, if they had them, need turning on again.

## Afterwards

- **Owner, consoles, within days:** admin Mail's consent screen home page and privacy policy to
  `https://thewomenscollective.club/` and `…/google-data`; if a Stripe webhook endpoint exists, edit its URL to
  `https://thewomenscollective.club/api/stripe/webhook` (editing keeps its signing secret; `scripts/stripe-setup.ts`
  run with `APP_OLD_URLS=https://new.thewomenscollective.club` stops with a conflict rather than make a second one) and the portal's return link with it.
- **Captain, once every console names the apex:** `APP_OLD_CALLS=redirect` in `app.env`, restart. A week later the owner
  may remove the `new.*` redirect URIs from the Google clients.
- **A later PR:** retire the `/opt/nbwc/site` lines from `deploy/installed-files` when that folder is archived.
- **Never:** remove `new.*`'s DNS record, Caddy block or certificate. Calendar feeds, one-click unsubscribes in sent
  mail and printed QR codes keep naming it.

## The open home (`PIN_COMING_SOON=home`)

The owner's "Home only" (2026-12-12): a visitor without the PIN reads the app's real home page and `/constellations`;
the rest of the site stays behind the PIN and out of search.

- **What she gets.** Both pages with a 200, `Cache-Control: private, no-store` and `X-Robots-Tag: noindex, nofollow`.
  No member, card, portrait, lead's name or count: the page is marked `pinless`, so her browser answers the roster, the
  program and "who is looking" with nothing, without asking the server (whose functions stay behind the PIN). Join goes
  to `/join` (open); Log in to `/auth` (open). Every other link (Events, Membership, About…, and the footer) loads from
  the server and gets the PIN page. Their share image, `/og-image.jpg`, is open too, so a link preview shows it.
- **A PIN holder** gets the same pages with her members, as before.
- **Switch it on (Captain):** in `app.env`, `PIN_COMING_SOON=home` in place of `PIN_COMING_SOON=on`, then
  `systemctl restart twc-natasa`. **Roll back:** `PIN_COMING_SOON=on` again (the coming-soon pages), restart.
- **Check:**
  ```sh
  curl -sI https://thewomenscollective.club/ | grep -iE '^(HTTP|cache-control|x-robots-tag)'   # 200, private, no-store, noindex, nofollow
  curl -s https://thewomenscollective.club/ | grep -c 'pinless:!0'                         # 1
  curl -s https://thewomenscollective.club/ | grep -c -e /__soon/ -e /media/roster/ -e 'action="/__pin"'   # 0
  curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/constellations   # 200
  curl -s https://thewomenscollective.club/events | grep -c 'action="/__pin"'                 # 1: the PIN page
  curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/__soon/site.css  # 401
  FRONT=home bash /opt/twc-natasa-releases/current/scripts/apex-move-rehearsal.sh live         # 0 failed (or the beacon line)
  ```
  and `smoke-cutover.ts --open-home` with `SMOKE_PIN`. In a private window: the home page shows, Events asks for the PIN.

## Rollback (minutes, at any step)

Settings first, so new.* stops sending people to the apex, then Caddy:
```sh
cp -p /etc/twc-natasa/app.env.before-apex-app-$TS /etc/twc-natasa/app.env && systemctl restart twc-natasa
cp -p /opt/nbwc/Caddyfile.before-apex-app-$TS /opt/nbwc/Caddyfile     # cp writes in place: the bind mount sees it
# validate and reload Caddy as for any block change
curl -s https://thewomenscollective.club/ | diff - /opt/nbwc/site/index.html && echo apex static again
curl -s -o /dev/null -w '%{http_code}\n' https://new.thewomenscollective.club/about   # 401: the PIN page, no redirect
```
Then purge Cloudflare's cache, and revert the cutover PR on `main` before the next 05:15 UTC drift run (or accept one
`differs` email). Nothing was cached: the old host's redirects are `no-store` and HTML is never kept at the edge.
Sessions and PIN cookies made on the apex stay there, so people sign in again on new.*. A rollback after step 1 alone
is removing the `PIN_COMING_SOON` line and restarting.

## What people notice

- Everyone with the PIN enters it once more on the apex and signs in again: both cookies belong to the host that set
  them (no `Domain`, deliberately, so they never reach `cal.*` and the other subdomains).
- An applicant with an unsent `/join` draft on new.* finds an empty form on the apex (the draft is in new.*'s browser
  storage).
- A tab left open on new.* keeps working (its calls, chunks and images are served in place) until it loads a new page,
  which lands on the apex.
- Push notifications set up on new.* stop (step 6) and are turned on again on the apex.
- Links in emails already sent (confirm, reset, review, Spotlight, guest, RSVP, pay, unsubscribe) keep working: their
  tokens are in the query or the fragment, which the 301 keeps, and none is signed with the host.
