# The Women’s Collective

The website and member area for The Women’s Collective: a marketing site, a membership application
(`/join`), a member directory (`/directory`; signed out, a visitor's page of it), a member account page (`/account`) and an admin area
(`/admin`) for reviewing applications, members, neighborhoods and headshot bookings.

**North star:** women entrepreneurs in Queens belong to a community that helps their businesses grow.
Metric: people who submit a completed membership application each month.

See [ARCHITECTURE.md](ARCHITECTURE.md) for how it fits together and [AUDIT-TASKS.md](AUDIT-TASKS.md) for
open work. Rules for coding agents live in [AGENTS.md](AGENTS.md).

## Stack

- TanStack Start + TanStack Router (file-based routes in `src/routes/`) and TanStack Query
- React 19 + TypeScript
- Tailwind CSS v4 and the in-repo design system in `src/design-system/`, which app code imports only
  through the `@/index` barrel (ESLint-enforced)
- One Node server (`server.mjs`, srvx) that renders pages, serves `dist/client`, and runs every data read and
  write as a TanStack Start server function
- SQLite (`node:sqlite`) in one file, `${DATA_DIR}/twc.db`; uploads in `${DATA_DIR}/uploads/`
- Better Auth on the same database: email + password with email verification, optional Google
- Vitest + Testing Library + jsdom

History: the site was first built in Lovable on Lovable Cloud, then ran on a Supabase project; both were
dropped in November 2026 (Phases 8 and 9 in AUDIT-TASKS.md). The old member records live in Notion; the new database started empty.

## Source layout

```
src/design-system/   tokens, components, effects (attachable; imports nothing from outside)
src/index.ts         the design-system barrel (`@/index`)
src/ui/              the component library every page takes its controls from (docs/agents/components.md)
src/features/        domain modules: fns.ts (server functions), *.server.ts (their server-only code),
                     queries, mutations, mappers (members, events, neighborhoods, applications, admin, auth)
src/server/          server-only core: db.ts, auth.server.ts, guard.ts (who may do what), media.ts, email.ts
src/app/             app wiring: auth client and events, layout, SEO, security headers, route tests
src/routes/          pages (`_authenticated/` needs a session, `_authenticated/_admin/` an admin),
                     plus /api/auth/* (Better Auth) and /media/* (uploads)
src/showcase/        preview-only specimens and demo members (/colors, /typography, /components; 404 in production)
db/migrations/       SQLite migrations, applied in order at startup
server.mjs           the production server
```

## Toolchain

Pinned in the repository, the versions the server runs:

- **Node 22.23.3** for the app: `.node-version` (fnm reads it) and `engines` in `package.json`.
- **bun 1.3.4**: `packageManager` in `package.json`.
- **Node 24.22.3** for Eve: `eve/.node-version` and `engines` in `eve/package.json`.

CI installs Node from `.node-version` and the same bun. `src/app/toolchain.test.ts` checks that the pins agree with each
other and with the workflow.

Before every build the deploy prints the server's `node` and `bun` next to the commit's pins and refuses a commit whose
pins differ, emailing "node v…, but the commit pins v…". Eve's rebuild refuses an `/opt/node-24/bin/node` that is not
`eve/.node-version`'s. So a toolchain upgrade is one pull request that changes the pin, and the server gets the same
version installed before that pull request merges (until then the deploy refuses it and the site stays as it is).
A commit with no pin, such as a revert of the pins themselves, is built with what the server has; the line says
"pinned nothing".
Locally any Node 22.13 or newer runs the app and the tests.

## Run locally

```sh
bun install
echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)" >> .env.local   # once; the server won't start without it
bun run dev        # http://localhost:8080 — creates ./data/twc.db on first request
```

Without Cloudflare email settings, verification and password-reset emails (with their links) are printed to the
dev server's console, so you can sign up and click through locally. To try the production build:

```sh
bun run build
APP_URL=http://localhost:8788 BETTER_AUTH_SECRET=$(openssl rand -base64 32) bun run start   # http://127.0.0.1:8788
```

In a sandbox, bun may need writable temp and cache directories, e.g.
`BUN_TMPDIR=$TMPDIR BUN_INSTALL_CACHE_DIR=$TMPDIR/bun-cache bun install`.

## Environment

**Public (tracked `.env`, baked into the browser bundle at build time):**

| Variable | What it does |
|---|---|
| `VITE_GOOGLE_AUTH` | `true` lets `/auth` show "Continue with Google"; it shows only while the server also has both `GOOGLE_*` values (read at run time). Anything else, or unset, hides it. |

**Server (never in a tracked file):** set them in the service's environment or in `.env.local` at the repo root
(gitignored; `bun run start` and `bun run dev` read it). The shape is in `.env.example`. A few are described in
their own sections (`SITE_PIN`, `ADMIN_ALERT_TO`, the outbox's and Eve's); `docs/LAUNCH.md` ("The server's settings on
launch day") lists every one the server reads, with its value on the live server.

| Variable | Required | What it does |
|---|---|---|
| `APP_URL` | Yes | The public origin, e.g. `https://new.thewomenscollective.club`. Links in emails use it, and Better Auth and the CSRF check trust it as the only origin (plus `http://localhost:8080` and the same address under `localhost`/`127.0.0.1` outside production): a browser that sends no `Sec-Fetch-Site` (Safari before 16.4) is judged by its `Origin` against it. In production the server refuses to start unless it is an `https://` origin. Pages read it at run time too (`src/app/site-url.ts`, audit A-20): every page's absolute `og:image` (`public/og-image.jpg`, the 1200×630 logo card, with its size and alt), the canonical and `og:url` of the indexable public pages (`/`, `/about`, `/join`, `/auth`; the list is in `src/app/seo.ts`) and of each active neighborhood and event, the JSON-LD that needs absolute URLs, `/events`' subscribe links, `/sitemap.xml`, and `robots.txt`, `llms.txt` and `llms-full.txt` (`src/server/site-text/`, where `{{APP_URL}}` stands for it). When it is not an http(s) origin, pages leave out those absolute tags and the text files use relative addresses; no URL is guessed. |
| `APP_OLD_URLS` | No | The origins the site used to be served at, separated by spaces or commas, e.g. `https://new.thewomenscollective.club` once `APP_URL` is the apex (the move: `docs/APEX-MOVE.md`). Each stays trusted like `APP_URL` (Better Auth and the CSRF check), and a request whose `Host` is one of them is answered by `src/server/old-host.ts` before the PIN gate: a page read (`GET`/`HEAD` outside `/api` and `/_serverFn`) gets a `301` to the same path and query on `APP_URL`, `no-store` so an undo takes effect at once; a call is served in place (see `APP_OLD_CALLS`); the one-click unsubscribe (`/api/unsubscribe`), the calendar feeds (`/api/calendar/*`, `/calendar.ics`), `/sw.js`, the manifest and `/healthz` are always served in place, since emails, calendar apps and browsers keep them and follow no redirect for them. In production the server refuses to start unless each is an `https://` origin other than `APP_URL`'s. Unset (today): no host is redirected. |
| `APP_OLD_CALLS` | No | `redirect` sends an old host's calls (anything under `/api` or `/_serverFn`, and every request that is not a `GET` or `HEAD`) to `APP_URL` with a `308`, which keeps the method and body. Anything else (the default) serves them in place: set it only once every console names `APP_URL` (Google's two OAuth clients, Stripe's webhook; `docs/APEX-MOVE.md`). |
| `PIN_COMING_SOON` | No | `on`: while `SITE_PIN` is set, a visitor without the PIN who reads `/` or `/constellations` sees the coming-soon pages (`deploy/apex-coming-soon/`, rewritten to this origin and served by the gate with the files they load under `/__soon/`; `src/server/coming-soon.ts`) instead of the PIN page. Every other closed page, `/admin` (the pages' Log in) included, still gets the PIN page. `home` instead (the owner's "Home only", 2026-12-12): a visitor without the PIN reads the app's own `/` and `/constellations` (the gate lets those two through, `PIN_FRONT_PAGES` in `src/server/pin-open.ts`; the share image `/og-image.jpg` is open whenever the PIN is on; `private, no-store` and `X-Robots-Tag: noindex, nofollow` on both), with no member on them: the page is marked `pinless` (`src/app/site-preview.ts`), so her browser asks nothing behind the PIN (the roster, the program and who is looking answer empty without a request) and every link to a page behind the PIN becomes a full page load, which the gate answers with the PIN page. Everything else, the `/__soon/` files included, stays behind the PIN. Off unless set; `on` again is the rollback. |
| `BETTER_AUTH_SECRET` | Yes | **Secret**, at least 32 characters: `openssl rand -base64 32`. Signs sessions and tokens; the server refuses to start without it (in every environment, tests included). Changing it signs everyone out. |
| `DATA_DIR` | No | Where `twc.db` and `uploads/` live; default `./data`. |
| `CLIENT_IP_HEADER` | No | The one request header that names the visitor's address for every rate limit; default `cf-connecting-ip`, which Cloudflare sets. Set it only if the proxy in front changes. |
| `LEXICON_EVERYONE` | No | `on` lets a profile tab set to "Everyone" count as public. Off (unset) by default: "Everyone" is read as "All members" (owner decision 2026-11-24), and no visitor read of a member exists yet either way. |
| `MESSAGES_URL`, `MESSAGES_SECRET` | No | **Secret** (the second). Private messages between members (`docs/agents/messages.md`): the messages service's own https address with no path (`MESSAGES_URL`, on Vercel) and the key, at least 32 characters (`openssl rand -base64 32`), that the site signs its notes to the service with and the service checks them by (`MESSAGES_SECRET`, the same value in the service's own environment). Both or neither: a production start refuses one alone, an address that is not an https origin, and a short key. Unset, the default: no Messages link or button, no request to the service, nothing added to the pages' Content-Security-Policy, and `/messages` is the not-found page. |
| `WEEKLY_EMAIL` | No | `on` sends the weekly question's Monday email (from Monday 09:00 New York time, through the outbox; a member not reached that day is reached later in the week, until Sunday 20:00) to approved members with a confirmed address who have not answered it, have not switched it off on `/account` and have not said no to collective email (a newsletter consent of 0). At most half of `OUTBOX_PER_HOUR` of it waits at a time, so other mail never queues behind it; turning it off drops what has not gone yet. Off (unset) by default: nothing is sent and the checkbox is not shown. |
| `WELCOME_EMAIL` | No | `off` pauses the welcome email: approving an application or a member (on `/admin` or through Eve) still approves, queues no welcome, and the page says so. Nobody approved meanwhile is written to when it is lifted; their welcomes are sent on purpose. A welcome an admin sends herself still goes. Unset: every approval queues its welcome. |
| `NOTIFY_NEW` | No | `on` sends the notifications new with TWCN-19 and the daily and weekly summaries (from 09:00 New York time, hourly sweep; `docs/agents/notifications.md`). Off until the owner approves their wording in `src/features/notifications/texts.ts`. |
| `NODE_ENV` | On the server | `production`: without Cloudflare email settings, emails are skipped (not printed) and the server warns once at startup. |
| `HOST`, `PORT` | No | Where `bun run start` listens; default `127.0.0.1:8788`. |
| `CF_EMAIL_ACCOUNT_ID` | For email | Cloudflare account id for the Email Sending API. |
| `CF_EMAIL_API_TOKEN` | For email | **Secret.** Cloudflare API token with email sending permission. |
| `BEEHIIV_API_KEY`, `BEEHIIV_PUBLICATION_ID` | For the newsletter | **Secret** (the first; Beehiiv → Settings → API). The second is the publication's `pub_…` id. Both set lets the home page's letter sign-up (`POST /api/newsletter`) and an application that ticked the newsletter and email-consent boxes subscribe the person. Without them nothing is sent or recorded: the sign-up answers 503 ("We couldn't add you just now") and an application's opt-in goes nowhere — after adding them, `scripts/newsletter-backfill.ts` adds those applicants to the list without Beehiiv's confirmation email (a count without `--confirm`). |
| `EMAIL_FROM` | No | Sender address; defaults to `info@thewomenscollective.club`. Inboxes show it as "The Women's Collective" (`senderName` in `src/features/mail/senders.ts`). |
| `AI_HELPER` | No | `true` turns on the Lexicon's AI parts, "Help me write it" and the "You both" summary (`docs/superpowers/specs/2026-12-07-lexicon-ai-design.md`), only when `ANTHROPIC_API_KEY` is set too. Unset, nothing calls a model, no button shows and "You both" stays the plain line. |
| `EVE_ADMIN_WRITES` | No | `on` lets Eve, the admin assistant, prepare changes for an admin to confirm (TWCN-20). Off (unset) by default: Eve only reads, lists no change, and Confirm on a change still waiting is refused (Cancel still works). Eve herself is on while `EVE_SHARED_SECRET` is set (README "Eve"); `AI_HELPER` doesn't govern her. |
| `NOTION_API_KEY`, `NOTION_MEMBERS_SOURCE` | No | The home page's North Brooklyn member number: a Notion integration's key (shared with the club's member list) and that list's data source id. The server counts the rows whose Person type is Member, keeps the answer 15 minutes, and sends the browser only the number; unset or failing, no number is shown (`src/features/member-count/`). |
| `NOTION_EVENTS_SOURCE` | No | The club's Notion events calendar, kept as a one-way mirror of the site's events (with `NOTION_API_KEY` above, the integration shared with that calendar): the calendar's data source id. An admin's save or cancel of an event on the club's own calendar writes its title and its start and end there, after it has committed and never failing it, and tries again later when Notion is down; unset, or without the key, nothing is written (`src/features/cal/notion-mirror.server.ts`, `docs/agents/cal-events.md`). |
| `ANTHROPIC_API_KEY` | With `AI_HELPER` | The model provider's key for the AI parts. Server environment only. |
| `AI_HELPER_MODEL` | No | The model the AI parts call; `claude-haiku-5-5` when unset. Outside production, `fake` selects a local stand-in (`src/server/ai-fake.ts`) that needs no key and reaches no network: it answers from the prompt, for local runs, renders and e2e. A production start refuses it. |
| `ANTHROPIC_BASE_URL` | Never in production | Read by the model provider itself. With `AI_HELPER` on, a production start refuses any value but Anthropic's own `https://api.anthropic.com`: members' words go to Anthropic and nowhere else. For a local render, use `AI_HELPER_MODEL=fake` instead. |
| `PAYMENTS_ENABLED` | No | `true` turns membership payments on (being built: `docs/superpowers/specs/2026-12-07-membership-payments-design.md`). Unset, the site behaves as without them. In production it needs the two values below, or the server refuses to start. |
| `MEMBERSHIP_STRIPE_SECRET_KEY`, `MEMBERSHIP_STRIPE_WEBHOOK_SECRET` | For payments | **Secret.** The club's own Stripe account (not Cal's): a restricted key (`rk_live_…` in production; `rk_test_…` in a sandbox) and the membership webhook's signing secret (`whsec_…`). `MEMBERSHIP_STRIPE_API_URL` points the client at a stand-in, for tests only; production refuses it. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | For Google | **Secret** (the second). Both set turns on Google sign-in. In Google Cloud, allow the redirect URI `${APP_URL}/api/auth/callback/google`. |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_ACCOUNT`, `GMAIL_TOKEN_KEY` | No | Admin Mail on Nataša's Gmail (`docs/GMAIL-MAIL-SETUP.md`). All four or none: unset, there is no Mail tab and no call to Google; a partial set warns at start and stays off. **Secret**: the client secret and the token key (`openssl rand -base64 32`, which encrypts the stored Gmail token). `GMAIL_ACCOUNT` is the one Gmail address that may connect. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | No | Browser push (Account → Notifications, `docs/agents/notifications.md`). All three or none: unset, there is no push button, no service worker and nothing sent; a partial set warns at start and stays off. **Secret**: the private key. Make the P-256 pair with the one-line `node -e` command in `docs/LAUNCH.md`'s settings table; `VAPID_SUBJECT` is a `mailto:` (or `https:`) address the push services can reach the club at. |
| `CLUB_ADDRESSES` | No | The addresses whose mail admin Mail shows, comma-separated: a reply goes out from the one the message came to, and Compose offers each as its From (`EMAIL_FROM` first). Default `info@,support@,hello@thewomenscollective.club`. |
| `CAL_API_KEY` | For gatherings and booking | **Secret.** The Cal owner's API key. Server-only. |
| `CAL_API_URL` | With the key | Cal's API origin, without `/v2`. On the VPS: `http://172.18.0.1:3181`. |
| `CAL_WEB_URL` | With the key | Cal's public origin: `https://cal.thewomenscollective.club`. |
| `CAL_WEB_PRIVATE_URL` | On the VPS | Cal's web app on the private network, `http://172.18.0.1:3180`, so an RSVP can pass on the visitor's IP. |
| `CAL_ACCOUNTS`, `CAL_DEFAULT_ACCOUNT` | No | **Secret** (the first). Several businesses, as JSON `{name: {apiKey, apiUrl?, webUrl?}}`. Replaces `CAL_API_KEY`; turns on the business switcher in admin. |

Emails (all through `sendEmail()` in `src/server/email.ts`, Cloudflare Email Sending): the email-verification link
on sign-up, the password-reset link, and the welcome email when an admin approves an application (or a member,
via her newest application), unless `WELCOME_EMAIL=off` pauses it. A decline sends a kind email only when the admin picks **Decline and send email** in
the decline dialog, which shows the exact message; **Decline without email** and undo-decline send nothing, and a
failed send keeps the decline and tells the admin the person hasn’t been told. Without the two `CF_EMAIL_*` values
nothing is sent and `/admin` says so ("Approved — email not sent (email isn’t set up)"). Every admin also gets an email when a contact message, a
partnership inquiry or a member review arrives (the review alert names the member and their choice, never the answers).
A send gets 10 seconds; one that fails or runs out of time leaves one line in the server's log,
`[email] send failed (status 403, code 10001)` (the HTTP status and the error code, or `timeout`; never an address):
`journalctl -u twc-natasa | grep 'email\] send failed'`.

The outbox (`src/server/outbox.ts`, migration 0035; audit section 4.4, task S-14) is the way out for mail that
announces a change: `enqueueEmail()` writes a row in the same transaction as the change, so the request answers once
the row is stored, and one worker in the app sends it (through `sendEmail()`), retries a failure after 1, 5 and 15
minutes, then 1 and 3 hours (six tries in all; then `failed`, with an `outbox.failed` row in `audit_log`), and records
the outcome on the row. A send cut off by a restart is sent again once its two-minute claim runs out, so in that one
case a mail can arrive twice. Caps (audit A-19): at most 10 mails to one address in 24 hours (the rest are `capped`,
never sent, and logged as `outbox.capped`) and 200 in all per hour (the rest wait); the server settings
`OUTBOX_PER_RECIPIENT_DAY` and `OUTBOX_PER_HOUR` change them. Finished rows go 30 days after they finish, and deleting
an account deletes the rows to her address. The event change and cancel mails are on it (E-15a), under the topic `event:<uid>` (migration
0036): a cancel retires the event's unsent mails, a later move replaces each person's, and a "can't go" retires hers; the application,
contact, form and newsletter sends move onto it in M-7a, the decision mails in M-7b.

`GET /status/mail` is its deep check for an outside monitor: `200 ok`, or `503 stuck` when a mail has waited unsent
more than 15 minutes or one failed for good within the last day. A mail Cloudflare refuses for its address (code 10205,
"recipient suppressed": it bounced before) fails at once, is not retried and never counts as stuck (migration 0078):
it is one address's problem, shown on her row in the admin as "not sent: this address bounced before". It says nothing else, is open past the site PIN, and
is not the deploy's health check (`/healthz` stays "ok" only, so a mail outage never fails or rolls back a release).
Server steps (none are needed for the deploy; the monitor is P-10's):

1. After the deploy, `curl -s -o /dev/null -w '%{http_code}\n' https://thewomenscollective.club/status/mail`
   prints `200`.
2. To watch it, add an HTTP monitor in Better Stack on that address that alerts on any status but 200 (undo: delete
   the monitor).

Newsletter: `queueSubscription()` (`src/server/beehiiv.ts`) is the only way to Beehiiv. It needs an explicit `true`,
skips any address already in `newsletter_subscribers` (the imported list has `consent` null and is never re-sent) and
never asks Beehiiv to reactivate someone who left. Applications need the newsletter answer **and** the email consent.
The opt-in is an outbox row (migration 0040): the request answers once it is stored, and the app's outbox worker calls
Beehiiv with its retries; an opt-in that fails six times is `failed` on its row and its address is free to opt in again.

`src/app/secrets.test.ts` fails the test suite if a tracked file assigns a value to `BETTER_AUTH_SECRET`,
`CF_EMAIL_API_TOKEN` or `GOOGLE_CLIENT_SECRET`, or if `.env` holds anything but `VITE_` values.
`/sitemap.xml` is a server route (`src/routes/sitemap[.]xml.ts`, built by `src/server/sitemap.ts`) at run time on `APP_URL`; `src/app/sitemap.test.ts` keeps it in step with the canonical list in `src/app/seo.ts`.

## Scripts

| Script | What it does |
|---|---|
| `bun run dev` | Dev server on http://localhost:8080 |
| `bun run typecheck` | `tsc --noEmit` over three programs, one after the other: the app (`tsconfig.json`), the admin chat's Eve client (`tsconfig.eve.json`) and what stands beside `src/` (`tsconfig.scripts.json`: the scripts, `e2e/`, `test-built/`, `cal-contract/`, the messages service and the config files; out of the app's run since 2026-12-29, which had reached its 2 GiB heap) |
| `bun run typecheck:eve` | `tsc --noEmit` over Eve itself (`eve/tsconfig.json`, `eve/agent`); needs `bun install` in `eve/` first. CI runs it in its own job |
| `bun run lint` | ESLint with type information (the promise rules), failing on any warning; `scripts/lint.ts` runs it once per group of directories, each failing past its live-heap budget |
| `bun run test` | Vitest: unit, route, server-function and access-rule tests (in-memory SQLite) |
| `bun run build` | Production build: `dist/server/server.js` + `dist/client/` |
| `bun run start` | Production server (`node server.mjs`) on `HOST:PORT` |
| `bun run test:built` | The built-server suite (`test-built/`): starts `node server.mjs` over `dist/` on a scratch `DATA_DIR` and checks it over HTTP. Needs `bun run build` first |
| `bun run test:browser` | The browser pass (`e2e/browser-pass.spec.ts`), the member flows (`e2e/member-flows.spec.ts`), the admin flows (`e2e/admin-flows.spec.ts`), the automation builder's steps and map (`e2e/automations.spec.ts`) and the payment chain (`e2e/payments.spec.ts`): the built server in headless Chrome against a stand-in Cal (and Stripe). Needs `bun run build` first and Google Chrome installed |
| `bun run test:slow` | The same Vitest suite on a slow server: every faked server function answers 60 ms late (`TWC_SLOW_FNS`, `src/test/fake-fns.ts`), so a test that passes only by timing fails. CI runs it in a job of its own |
| `bun run check` | typecheck + lint + test + build + test:built + test:browser (CI runs the same) |

## Database

SQLite through Node's built-in `node:sqlite` (Node 22.13 or newer). `src/server/db.ts` opens
`${DATA_DIR:-./data}/twc.db` (WAL, foreign keys on, 5 s busy timeout) and, at startup, applies every
`db/migrations/NNNN_name.sql` newer than `PRAGMA user_version`, each in its own transaction with its row in the
`schema_migrations` ledger (number, file name, SHA-256, when). It refuses to start on two files with one number, a
gap in the numbers, a file changed after the database ran it, or a file at or below the version the database never
ran; a database newer than the code (a rollback) is logged loudly and left alone. The first start on a database
with no ledger records every file up to its `user_version` as it is and runs only what is newer.

To change the schema: add `db/migrations/NNNN_short_name.sql` (next number, plain SQLite) and its line in
`db/migrations.sha256` (`shasum -a 256 NNNN_short_name.sql >> ../migrations.sha256`, run in `db/migrations`), never
edit an applied one, and cover what it changes with a test (access rules go in `src/server/policy.test.ts`). A
migration that rebuilds a table starts with the line `-- migrate: foreign_keys off`: it runs with foreign keys off
(so dropping the old table deletes no child rows) and must pass `pragma foreign_key_check` before it commits.
`src/server/migrate.test.ts` checks the folder against that list with no database, so the deploy gate stops a bad
set before a restart; tests run every migration against an in-memory database.

Who may read or write what is **not** in the database: it is the server functions' domain code (the
`*.server.ts` modules), each starting with `requireSession`, `requireMember` or `requireAdmin` from
`src/server/guard.ts`. The database keeps integrity: foreign keys, CHECK constraints and the triggers that don't
depend on who acts (see `0001_init.sql`).

### Linking rows to accounts

An application or an imported member record belongs to the verified account with the same address. The app links
them when the account is made or verified, before an admin decides on the application, at each sign-in and after an import
(`claimForAccount` in `src/features/members/claim.ts`). Rows that were left unlinked before that existed are linked
at the member's next sign-in; `scripts/claim-accounts.ts` does it for everyone at once. It prints counts only, never a
name or an address, and writes nothing without `--apply`. A pending profile becomes approved only where an admin's
approval or the old site's member record is already on file; an approved or declined profile never moves. It sends
no email.

On the VPS, after the deploy that brings the script (the live server can keep running):

```sh
sqlite3 /var/lib/twc-natasa/data/twc.db ".backup '/var/backups/twc-natasa/pre-claim-$(date +%F).db'"
cd /opt/twc-natasa-releases/current
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/claim-accounts.ts          # dry run: the counts
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/claim-accounts.ts --apply  # then a second run prints zeros
```

### Sign-in for admins

An admin signs in as a member does: her confirmed email and her password (owner's decision, 2026-12-21, over
2026-12-15's emailed code, audit A-23). There is no second step, no second account and no shorter admin session: the
admin role (`user_roles`, granted from `ADMIN_EMAILS`, see "Admins") is the whole difference, and it opens `/admin` and
Eve for her signed-in session. Admin power therefore rests on one password. What guards it: the role is granted only to
a confirmed address, wrong passwords lock an account for 15 minutes after ten (`src/server/ceilings.ts`), the reset
link goes to the same mailbox, so that mailbox is what guards admin tools (keep it on its own strong password and
the mail provider's own two-step sign-in), and Eve's writes still run only on the admin's own Confirm and with
`EVE_ADMIN_WRITES=on`. An admin who turned the old code on keeps two unused marks (`user.twoFactorEnabled`,
`session.secondFactor`, migration 0038): nothing reads them and she signs in with her password alone; its `twoFactor`
table went in migration 0092. A Google sign-in, where it is switched on, is an admin's too once Google confirms an address on `ADMIN_EMAILS` (before,
it never was), so Google's own account for that mailbox guards admin tools as well. An address Google hasn't verified is
refused (no user, no link, no session), and Google links to an existing account only when its address is confirmed here
(`src/server/auth.server.ts`, `src/server/admin-google.test.ts`).

## Hosting and deploy

The site runs on our VPS (Ubuntu 24.04, Node 22): Caddy terminates TLS and proxies to the Node server at
`172.18.0.1:8788` (the Docker bridge address, so Caddy's container can reach it).

**Deploying is merging to `main`.** Every 5 minutes `twc-natasa-deploy.timer` runs `/usr/local/sbin/twc-natasa-deploy`.
It fast-forwards the checkout `/opt/twc-natasa` to `origin/main` (the hand-run scripts' installs and Eve use it),
then clones the commit into its own release folder, `/opt/twc-natasa-releases/<sha>`, and runs the gate there as the
build user `twc-build` (below), which can read neither `app.env` nor the data and isn't root: `bun install
--frozen-lockfile --backend=copyfile`, typecheck, lint, tests and build. Typecheck, lint and tests are skipped when GitHub
holds a passing `twc-check` status for that very commit (`twc-ship` ran the same steps on it before it reached `main`;
owner's decision, 2026-12-23: the second run took over half an hour); a commit without one, or no answer from GitHub, gets
the whole gate. The journal says which. The release is the build user's only while the gate
runs, then root's again, before anything reads it, and a release it left holding a symbolic link outside
`node_modules` or a hard link to a file with a link outside the release is refused there. The install and the build get a second try
after 30 seconds, since a registry hiccup or a killed worker is not the commit's fault; typecheck, lint and tests run once.
Any failure stops there, removes that release and leaves the running site untouched (a failed commit is tried once;
the next push retries, and so does `rm /var/lib/twc-natasa-deploy/failed-sha`), and the admins get an email naming
the commit and the failing step (Alerts, below).

On a good gate it snapshots the database to `/var/backups/twc-natasa/pre-deploy-*.db` (newest 20 kept) and runs the
new release's migrations on a copy of that snapshot (`scripts/migrate-rehearsal.ts`, run as the app's own user
`www-data` in `/var/lib/twc-natasa-deploy/rehearsal`, never as root): a migration that fails, or one
the runner refuses (an applied file changed or gone), stops the deploy there, with the site untouched. It copies the
previous release's built assets into the new one (and the older ones it carried, while they are less than a day old),
so a tab opened before the deploy still loads its chunks. Then it switches the link `/opt/twc-natasa-releases/current`
to the new release, restarts `twc-natasa.service` (which starts from that link) and smokes it: `GET /healthz` within
30 s, `GET /join` (open behind the PIN) with a nonce and one of its `/assets/` files, and a `POST /api/contact` with
the form's honeypot filled, which goes through the whole write path and answers 204 without storing or sending
anything. If the smoke fails it switches the link back to the release that was serving, when that one once passed its
smoke, else to the newest that did (listed in `/var/lib/twc-natasa-deploy/good-releases`), restarts, smokes it,
and emails
the admins what failed and whether the site answers again. Migrations apply themselves when the server starts, so
after a switch back the database stays migrated (older code runs on it: migrations only add). It keeps the new
release and the last good one before it; a release that failed its smoke stays until the next deploy, so it
can be started by hand. Logs: `journalctl -u twc-natasa-deploy` and
`journalctl -u twc-natasa`.

The deploy and backup scripts and their units are tracked in `deploy/twc-natasa/`; the installed copies in
`/usr/local/sbin` and `/etc/systemd/system` are what runs, and the deploy doesn't update them, so a change goes in
through the repo and is then installed by hand (Backup → Install). `src/app/deploy-scripts.test.ts` runs them against
fixtures with a fake `curl` and `rclone`, and the deploy's whole run (gate, retry, snapshot, rehearsal, assets, switch,
restart, smoke, switch back) with a fake `git`, `bun`, `node` and `systemctl` and every path pointed into a
scratch folder by its `TWC_*` settings. The app's unit is tracked too (`deploy/twc-natasa/twc-natasa.service`), and so
are both units' memory drop-ins `90-vps-budget.conf` (the deploy's: "Gate memory" below); `deploy/installed-files`
lists every file the server installs (Drift check, below). Rebuilding the server from the repository and the off-site
backup, in order: `docs/REBUILD.md`.

Layout on the VPS:

```
/opt/twc-natasa                  checkout of main: the hand-run scripts' installs, Eve (eve/), the restore drill's migrations
                                 (root:www-data 751; eve/ is root:twc-eve, 750, once Eve has its own user)
/opt/twc-natasa-releases         the releases (root:www-data 751: the build user reaches its own by name, lists none)
/opt/twc-natasa-releases/<sha>   a release: the commit's files, installed and built (the newest two are kept)
/opt/twc-natasa-releases/current the running release (a link; the service's working directory)
/etc/twc-natasa/app.env          server env: APP_URL, DATA_DIR, BETTER_AUTH_SECRET, CF_EMAIL_*, EMAIL_FROM, HOST,
                                 PORT, NODE_ENV, SITE_PIN, ADMIN_ALERT_TO, ADMIN_EMAILS, CAL_*, GOOGLE_*, BEEHIIV_*,
                                 GMAIL_* (when admin Mail is on), EVE_SHARED_SECRET (root:www-data, 640; at launch: docs/LAUNCH.md)
/var/lib/twc-natasa/data/twc.db  the database (+ -wal/-shm while running); uploads/ beside it
/etc/twc-natasa/eve.env          Eve's env: EVE_SHARED_SECRET, FIREWORKS_API_KEY (root:twc-eve, 640)
/etc/twc-natasa/offsite.env      the off-site copy's R2 key and bucket (root:root, 600; shape in deploy/twc-natasa/)
/etc/twc-natasa/backup.key       the age key the off-site copies are encrypted with (root:root, 600; never backed up)
/var/backups/twc-natasa/         pre-deploy snapshots, nightly-*.db and uploads-*.tgz (30 days)
```

`twc-natasa.service` runs `node server.mjs` as `www-data` on `172.18.0.1:8788`, the Docker bridge, so Caddy's
container can reach it; so can any other container on that bridge, which is why `/api/eve-tools` answers this machine
only and srvx's `trustProxy` is never set (it would let any of them name the request's host). Caddy's
`thewomenscollective.club` block in `/opt/nbwc/Caddyfile` proxies to it, and that host is the site's one origin,
`APP_URL` in `app.env`: emailed links, Better Auth and the CSRF check all use it (`src/server/config.ts`). Since the apex
move (`docs/APEX-MOVE.md`) the `new.thewomenscollective.club` block, the same block under the site's old name, proxies to
it too: the app sends that host's pages to the apex with a 301 and answers its calls and kept addresses in place
(`APP_OLD_URLS`, `src/server/old-host.ts`). While the PIN is on, a visitor without it gets the coming-soon pages at the
apex's `/` and `/constellations` from the app's own gate (`PIN_COMING_SOON=on`, `deploy/apex-coming-soon/`), or the app's own
home and constellations pages with no member on them (`PIN_COMING_SOON=home`); the static
copy in `/opt/nbwc/site` is no longer served. Moving the site to another host means changing
`APP_URL` (with the old origin in `APP_OLD_URLS`) and restarting: canonicals, JSON-LD, `robots.txt`, `sitemap.xml` and the llms files follow it, with no rebuild
(a browser or crawler may keep its copy of the sitemap and the text files for up to the hour they are cached). Traffic arrives through Cloudflare, then Caddy, so rate limits (Better Auth's and every per-IP limit) key on
`CF-Connecting-IP` alone, or the header `CLIENT_IP_HEADER` names; a sender's `X-Forwarded-For` is never read, and a
request without the header (Eve, which reaches the app on the bridge) shares one `unknown` bucket. Wrong PINs (50 an hour from everyone)
and failed sign-ins per account (10 in 15 minutes) are also counted in the database (`failed_attempts`,
`src/server/ceilings.ts`), so neither a new address nor a restart earns more guesses. Both app blocks start
with the rule in `deploy/caddy/app-cloudflare-only.caddy`: a request from outside Cloudflare's ranges gets a 403, so nobody
can skip Cloudflare and send their own `CF-Connecting-IP`. The ranges are a copy of https://www.cloudflare.com/ips/
read on 2026-12-05; when Cloudflare adds one, add it to that file and to both blocks. The deploy's health check and Eve
reach the app on the bridge address and never pass Caddy.

The proxy rules in `deploy/caddy/` are copies of what is pasted into `/opt/nbwc/Caddyfile` (a file shared with other
projects, so only inside the TWC blocks, inline, no import): the three whole site blocks as the server has them
(the app's `thewomenscollective.club.caddy`, its copy under the old name `new.thewomenscollective.club.caddy`, which is
the same after the first line, and `cal.thewomenscollective.club.caddy`) and each rule on its own with why it is
there (`app-cloudflare-only.caddy`, `cal-host-closed-paths.caddy`). To change one: change the block file (and the rule's
file) here, then on the server back the Caddyfile up with a timestamp, paste the block over the server's (a change to the app's
block is a change to both app blocks, pasted in the same step),
`caddy validate --config /opt/nbwc/Caddyfile`, and reload Caddy. `src/app/caddy-rules.test.ts` checks the files
(Cloudflare's list as dated in the file, each rule inside its block, the two app blocks the same after their first line); the nightly drift check compares the server's
blocks with them (below).

### Upload size at the door (once, by hand)

The app's block caps a request body at `max_size 21MiB`, at least the app's own largest limit (`MAX_BODY` in
`src/server/edge.ts`: a newsfeed post, four 5 MiB photos and 64 KiB of text), so the app's limit is the one that
applies and Caddy only stops what is bigger; `src/app/caddy-rules.test.ts` holds the two together. Until this is
installed the server's block says `8MB`, which refuses a feed post over 8 MB before the app sees it, and the drift
check reports the block as differing. As root, after the pull request that brings it has been deployed (so
`/opt/twc-natasa` holds the block file):

1. **Keep the Caddyfile.** `TS=$(date -u +%Y%m%dT%H%M%SZ); cp -p /opt/nbwc/Caddyfile /opt/nbwc/Caddyfile.before-max-size-$TS`.
   *Undo:* nothing to undo; this is the copy the later undos use.
2. **Paste the block.** Replace the `new.thewomenscollective.club { … }` block in `/opt/nbwc/Caddyfile` with
   `/opt/twc-natasa/deploy/caddy/new.thewomenscollective.club.caddy` (only that block; the file is shared with other
   projects), then `diff /opt/nbwc/Caddyfile.before-max-size-$TS /opt/nbwc/Caddyfile` shows only the comment and the
   `max_size` line. *Undo:* `cp -p /opt/nbwc/Caddyfile.before-max-size-$TS /opt/nbwc/Caddyfile`.
3. **Check and reload.** `caddy validate --config /opt/nbwc/Caddyfile`, then reload Caddy as for any block change
   above. `systemctl start twc-natasa-drift.service` then reports no `differs` line for the block, and a newsfeed post
   with photos over 8 MB in all goes through. *Undo:* step 2's undo, then validate and reload again.

### Installing releases (once, by hand)

The deploy that builds releases (`twc-natasa-deploy`) and the app's unit that starts from them
(`twc-natasa.service`) go in together, with the timer stopped. Each step says how to undo it. As root, after the
pull request that brings them has been deployed by the old deploy (so `/opt/twc-natasa` holds these files):

1. **Room on the disk.** `df -h /opt /var/cache` shows at least 2 GB free on `/opt`. A release holds its own
   `node_modules` (about 650 MB, copied, not linked from a cache, since the build user's gate) and two are kept, plus
   one while it builds. *Undo:* nothing changed.
2. **Stop deploys.** `systemctl stop twc-natasa-deploy.timer`, then wait until
   `systemctl is-active twc-natasa-deploy.service` prints `inactive`. *Undo:* `systemctl start twc-natasa-deploy.timer`.
3. **Keep the installed copies.**

   ```sh
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   cp -p /usr/local/sbin/twc-natasa-deploy /usr/local/sbin/twc-natasa-deploy.before-releases-$TS
   cp -p /etc/systemd/system/twc-natasa-deploy.service /etc/systemd/system/twc-natasa-deploy.service.before-releases-$TS
   cp -p /etc/systemd/system/twc-natasa.service /etc/systemd/system/twc-natasa.service.before-releases-$TS
   ```

   *Undo:* nothing to undo; these are the copies every later undo uses.
4. **Install the deploy and make the first release.** The app keeps running from the checkout through this step (its
   unit is still the old one), so the deploy's restart and smoke run the same code as now.

   ```sh
   cd /opt/twc-natasa
   install -m 755 deploy/twc-natasa/twc-natasa-deploy /usr/local/sbin/
   install -m 644 deploy/twc-natasa/twc-natasa-deploy.service /etc/systemd/system/
   systemctl daemon-reload
   rm /var/lib/twc-natasa-deploy/deployed-sha      # deploy the current commit again, as a release
   systemctl start twc-natasa-deploy.service; journalctl -u twc-natasa-deploy -n 40 --no-pager
   ```

   The journal shows `[rehearsal] nothing to run on the copy` and ends with `deployed <sha>`, and
   `readlink /opt/twc-natasa-releases/current` names that sha. *Undo:* put the two `.before-releases-$TS` copies back
   (`cp -p … /usr/local/sbin/twc-natasa-deploy`, `cp -p … /etc/systemd/system/twc-natasa-deploy.service`),
   `systemctl daemon-reload`, `git -C /opt/twc-natasa rev-parse HEAD > /var/lib/twc-natasa-deploy/deployed-sha`
   (the checkout is still built), `rm -rf /opt/twc-natasa-releases` and `git -C /opt/twc-natasa worktree prune`.
5. **Start the app from the release.**

   ```sh
   install -m 644 deploy/twc-natasa/twc-natasa.service /etc/systemd/system/
   systemctl daemon-reload && systemctl restart twc-natasa
   systemctl show -p WorkingDirectory twc-natasa      # /opt/twc-natasa-releases/current
   curl -s -o /dev/null -w '%{http_code}\n' http://172.18.0.1:8788/healthz   # 200
   curl -s http://172.18.0.1:8788/join | grep -c 'nonce="'                   # 1 or more
   ```

   Then open the site through Cloudflare and sign in. *Undo:* `cp -p` the unit's `.before-releases-$TS` copy back,
   `systemctl daemon-reload && systemctl restart twc-natasa`; the app runs from the checkout again, which step 4 left
   built. Then step 4's undo.
6. **Deploys back on.** `systemctl start twc-natasa-deploy.timer`. *Undo:* step 2.
7. **Watch the first real one.** On the next merge to main, `journalctl -u twc-natasa-deploy -f` shows the gate in
   `/opt/twc-natasa-releases/<sha>`, the rehearsal, `deployed <sha>`; `ls /opt/twc-natasa-releases` holds
   the two newest releases and `current`.
8. **One forced rollback.** Point `current` back at the older release and restart, as Rollback → "Faster, on the
   VPS" says, check `/join`, then point it forward again the same way and restart. (The deploy's own switch-back on
   a failed smoke is covered by `src/app/deploy-scripts.test.ts`.)

After step 6 the checkout's `node_modules` and `dist/` are no longer rebuilt; run the hand-run scripts from
`/opt/twc-natasa-releases/current` (the sections above say so). To go back to the old deploy for good after step 6:
stop the timer, put all three `.before-releases-$TS` copies back, `systemctl daemon-reload`,
`rm /var/lib/twc-natasa-deploy/deployed-sha` and `systemctl start twc-natasa-deploy.service`, which rebuilds the
checkout before it restarts the app from there; then start the timer again.

### The build user (once, by hand)

The gate runs the code a commit brings (its packages' install scripts, its tests, its build), so it runs as
`twc-build`: a system user in no group of the app's, with its own home `/var/lib/twc-natasa-build` for bun's cache.
The deploy clones the release (the build user can't read the checkout's `.git`), gives it to `twc-build` for the gate
(`runuser -u twc-build -- env -i PATH=… HOME=… XDG_CACHE_HOME=…`, so nothing of root's environment comes along), and
hands it back to `root` before it writes the asset list, sets the group and switches. The releases folder is 751 so
`twc-build` can reach its own release by name; every release is `o-rwx`, so it reads no other. Root then refuses the
release if the gate left a symbolic link outside `node_modules` or a hard link to a file with a link outside the release (links inside it are
fine: esbuild's install hard-links its binary to its platform package's) (root writes into the
release and gives it the app's group; `chown`, `chgrp` and `chmod -R` never follow a link). Packages are installed as copies
(`--backend=copyfile`), so giving the folder back changes nothing in the build user's cache. Without the user the
deploy refuses to build and emails "the build user twc-build"; so it does when `twc-build` is in any group but its own.
The migration rehearsal runs the release's code too, so it runs as the app's own user `www-data` (which runs that code
anyway and may read the database), on a copy in `/var/lib/twc-natasa-deploy/rehearsal` that it owns. Still run as
root: Eve's rebuild in the checkout.

To install, as root, after the pull request that brings this has been deployed (so `/opt/twc-natasa` holds these
files). Each step says how to undo it:

1. **Room.** `df -h /opt` shows at least 3 GB free: each kept release now holds its own copy of its packages (about
   650 MB) and its own clone of the repository. *Undo:* nothing changed.
2. **Stop deploys.** `systemctl stop twc-natasa-deploy.timer`, then wait until `systemctl is-active
   twc-natasa-deploy.service` prints `inactive`. *Undo:* `systemctl start twc-natasa-deploy.timer`.
3. **The user.** `useradd --system --user-group --create-home --home-dir /var/lib/twc-natasa-build --shell /usr/sbin/nologin twc-build`;
   `id twc-build` lists only the group `twc-build`. Each of these must fail with "Permission denied":
   `sudo -u twc-build cat /etc/twc-natasa/app.env`, `sudo -u twc-build ls /var/lib/twc-natasa/data`,
   `sudo -u twc-build cat /etc/twc-natasa/offsite.env`. `sysctl fs.protected_hardlinks` prints `= 1` (Ubuntu's
default: no user may hard-link a file it doesn't own), and `stat -c %A /var/lib/twc-natasa-deploy` ends in `x` (the
rehearsal, as `www-data`, passes through it). *Undo:* `userdel -r twc-build`.
4. **The deploy.**

   ```sh
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   cp -p /usr/local/sbin/twc-natasa-deploy /usr/local/sbin/twc-natasa-deploy.before-build-user-$TS
   install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-deploy /usr/local/sbin/
   ```

   *Undo:* `install -m 755 /usr/local/sbin/twc-natasa-deploy.before-build-user-$TS /usr/local/sbin/twc-natasa-deploy`.
5. **Deploys back on.** `systemctl start twc-natasa-deploy.timer`. *Undo:* step 2.
6. **Check on the next merge.** `journalctl -u twc-natasa-deploy -n 80` ends with `deployed <sha>`;
   `stat -c '%U:%G' /opt/twc-natasa-releases/current/package.json` prints `root:www-data`; and
   `ls -ld /var/lib/twc-natasa-build/.cache` shows `twc-build` as its owner (the gate's cache). If the gate fails
   there for a reason the commit doesn't explain, undo step 4 and send the journal.

### Gate memory (once, by hand)

The gate's typecheck gives each `tsc` run a 2 GiB heap (`--max-old-space-size=2048` in `package.json`'s `typecheck`;
the runs one after the other, never together), and so does each of its lint processes, which read the same three
programs for their promise rules. One `eslint .` kept about 2 GiB live at that heap by 2026-12-07 and ran out of it
(SYE-81): the checker keeps every type a rule asked about, so one process grows with every file it lints.
`scripts/lint.ts` therefore lints one group of directories per process, one after the other, and fails a group whose
heap, live after a full collection, passes `BUDGET_MB` (1536 MB, three quarters of the heap); each run prints every
group's number, and a group near it is split there. On 2026-12-06 the app's run kept about 1.0 GiB
live, at the old 1 GiB cap, and died there on the server ("Ineffective mark-compacts near heap limit") while the next
commit passed; Eve's needs about 0.4 GiB. The deploy unit's drop-in
(`deploy/twc-natasa/twc-natasa-deploy.service.d/90-vps-budget.conf`) gives the whole gate `MemoryHigh=2560M` and
`MemoryMax=3G`, room for that heap and node's own memory beside it; `src/app/gate-memory.test.ts` holds the two
together. `twc-natasa-deploy.timer` fires every 5 minutes, so stop it **before** the pull request that brings the
drop-in is merged; otherwise the merged commit's gate can run under the old `MemoryMax=1400M` before the new drop-in is
in. Then merge, install, and resume. As root:

1. **Stop deploys, before merging.** `systemctl stop twc-natasa-deploy.timer`, then wait until `systemctl is-active
   twc-natasa-deploy.service` prints `inactive`. Merge the pull request only after this. *Undo:* `systemctl start
   twc-natasa-deploy.timer`.
2. **Keep the installed copy.** `cp -p /etc/systemd/system/twc-natasa-deploy.service.d/90-vps-budget.conf /root/90-vps-budget.conf.before-gate-memory-$(date -u +%Y%m%dT%H%M%SZ)`.
   *Undo:* nothing to undo; this is the copy step 3's undo uses.
3. **Install the drop-in, from the merged commit** (once the pull request is merged).

   ```sh
   git -C /opt/twc-natasa fetch -q origin main
   git -C /opt/twc-natasa show origin/main:deploy/twc-natasa/twc-natasa-deploy.service.d/90-vps-budget.conf > /root/90-vps-budget.conf.new
   grep -x 'MemoryMax=3G' /root/90-vps-budget.conf.new && install -m 644 /root/90-vps-budget.conf.new /etc/systemd/system/twc-natasa-deploy.service.d/90-vps-budget.conf
   systemctl daemon-reload
   ```

   `systemctl show twc-natasa-deploy.service -p MemoryHigh -p MemoryMax` prints `MemoryHigh=2684354560` and
   `MemoryMax=3221225472`. *Undo:* copy step 2's file back over it and `systemctl daemon-reload`.
4. **Deploys back on.** `systemctl start twc-natasa-deploy.timer`; the next run deploys the merged commit.
   `journalctl -u twc-natasa-deploy -n 80` ends with `deployed <sha>`, and no line says `heap out of memory`; the next
   drift check reports nothing for the drop-in. *Undo:* step 1.

### Drift check

Every file the server runs from this repository is listed in `deploy/installed-files`, with where it is installed: the
units and their drop-ins (the memory budgets `90-vps-budget.conf` included), the scripts in `/usr/local/sbin`, Cal's
`/opt/cal/compose.yaml` and the three TWC site blocks of `/opt/nbwc/Caddyfile` (the app's at the apex, its copy at `new.*`, and Cal's). Every night at 05:15 UTC
`twc-natasa-drift.timer` runs `/usr/local/sbin/twc-natasa-drift`, which compares each installed file with the copy in
the checkout `/opt/twc-natasa` (which the deploy keeps at `main`) byte for byte, and each site block (from its first
line to the first line that is only `}`) with its file. It also reports any unit, drop-in or script installed under
the app's names (`twc-natasa*`, `twc-eve*`, files and links alike) that the list doesn't name; a `.before-*` copy kept for an undo is not
reported. It reads only, and never touches another site's block. The night's findings are in
`journalctl -u twc-natasa-drift`; the admins get an email ("Server files differ from the repository") when the list
changes, and none while it stays the same. A failure of the check itself emails through `OnFailure=`.

Each line, and how to settle it:

- `differs: <installed> (from <file>)`: someone changed the server's copy, or a merged change waits to be installed.
  `diff /opt/twc-natasa/<file> <installed>` shows which; install the repository's copy (its section says how), or bring
  the server's change into the repository in a pull request.
- `not installed: …`: the file is missing on the server (or the change that adds it waits to be installed).
- `differs: the block '<host>' in /opt/nbwc/Caddyfile`: paste the block file over the server's block, as above.
- `not tracked: …`: a unit, drop-in or script made on the server only. Add it to the repository and to
  `deploy/installed-files` in a pull request, or remove it from the server.

The two memory budgets are on the server already. A new server gets them, before the units start, with
`install -D -m 644 /opt/twc-natasa/deploy/twc-natasa/twc-natasa.service.d/90-vps-budget.conf /etc/systemd/system/twc-natasa.service.d/90-vps-budget.conf && install -D -m 644 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-deploy.service.d/90-vps-budget.conf /etc/systemd/system/twc-natasa-deploy.service.d/90-vps-budget.conf && systemctl daemon-reload`
(*undo:* `rm` both and `systemctl daemon-reload`); the order of a whole rebuild is the rebuild runbook's. The apex
coming-soon site's two pages (`index.html`, `constellations/index.html`) and everything they load are listed too, at
`/opt/nbwc/site`: no longer served since the apex move, they stay on disk for its undo, and the repository's copy leads
(the app's gate serves it, `deploy/apex-coming-soon/README.md`). Their lines go in the pull request that archives that folder.

Not checked: `/etc/systemd/system/service.d/10-vps-default.conf` (the server's default for every service, not this
app's), the env files and keys (secrets, never in the repository), and the server's other projects.

To install, as root, after the pull request that brings it has been deployed (so `/opt/twc-natasa` holds these files):

1. **The files.** `install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-drift /usr/local/sbin/ && install -m 644 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-drift.service /opt/twc-natasa/deploy/twc-natasa/twc-natasa-drift.timer /etc/systemd/system/ && systemctl daemon-reload`.
   *Undo:* `rm /usr/local/sbin/twc-natasa-drift /etc/systemd/system/twc-natasa-drift.{service,timer} && systemctl daemon-reload`.
2. **A first run.** `systemctl start twc-natasa-drift.service; journalctl -u twc-natasa-drift -n 40`. Expected: either
   "every installed file matches the repository", or only lines for changes that wait to be installed (each has its
   section; settle them, then run it again). The first findings are emailed once. *Undo:* nothing changed.
3. **Nightly.** `systemctl enable --now twc-natasa-drift.timer`; `systemctl list-timers twc-natasa-drift.timer` shows
   the next 05:15 UTC. *Undo:* `systemctl disable --now twc-natasa-drift.timer`.
4. **Check that it alerts.** `cp -p /etc/systemd/system/twc-natasa-deploy.timer /root/deploy.timer.keep && echo '# drift test' >> /etc/systemd/system/twc-natasa-deploy.timer && systemctl start twc-natasa-drift.service`:
   an email lists `differs: /etc/systemd/system/twc-natasa-deploy.timer`. Then put it back:
   `cp -p /root/deploy.timer.keep /etc/systemd/system/twc-natasa-deploy.timer && rm /root/deploy.timer.keep && systemctl start twc-natasa-drift.service`
   prints that every file matches. *Undo:* the `cp` back.

### Rollback

- **A bad deploy:** `git revert` the commit on `main` and push; the timer deploys the revert like any commit (a
  revert is a fast-forward). While it builds, the old release keeps running, since a failed gate never restarts.
- **Faster, on the VPS:** point the link back at the previous release and restart:
  `ls -1t /opt/twc-natasa-releases` names it (the other sha folder), then
  `ln -sfn /opt/twc-natasa-releases/<good sha> /opt/twc-natasa-releases/current.new && mv -T /opt/twc-natasa-releases/current.new /opt/twc-natasa-releases/current && systemctl restart twc-natasa`.
  Then push the matching revert to `main`; the next run deploys it (until then it sees the bad commit as deployed).
- **Data:** every deploy snapshots the database first (`/var/backups/twc-natasa/pre-deploy-*.db`, newest 20) and
  there are nightly copies. Migrations only add, so older code runs on a newer database; restore a snapshot only to
  undo bad data: stop `twc-natasa`, keep the current file aside, copy the snapshot to `twc.db` (remove `-wal`/`-shm`),
  then start it again.
- **Back behind the PIN:** put the `SITE_PIN` line back in `app.env` (the `app.env.before-*` copies keep the old
  one) and `systemctl restart twc-natasa`.

### Private preview (site PIN)

While `SITE_PIN` is set in `app.env`, every request — pages, `/api`, `/media`, static files — needs the PIN first
(`src/server/site-pin.ts`, run first in `server.mjs`). The PIN page posts to `/__pin`, which sets an HttpOnly cookie
holding a hash of the PIN for 30 days and returns the visitor to the page she asked for (so emailed links still work
after the PIN). Only the icons, `/healthz` and the forms are open: `/join`, `/review`, `/contact`, `/partnerships`, `/spotlight`, `/f/*`, sign-in, what they post to and the six server functions they call, plus the members' calendar feed `/api/calendar/*`, which calendar apps fetch without a cookie and whose token is checked on every fetch (`src/server/pin-open.ts`). Changing the PIN signs everyone out of the preview; removing
it (and restarting `twc-natasa.service`) opens the site. The PIN lives only in `app.env`: this repository is public.

Without the PIN cookie, a page read gets the PIN page; a server-function or `/api` call, or any other request that is not a
`GET` or `HEAD`, gets a plain-text `401` with the body
`PIN_REQUIRED` and the header `X-TWC-Gate: pin`, so the app's own calls fail as errors rather than reading the PIN page as
data.

Before the PIN, or anything else, reads a path, `server.mjs` refuses one that is not written the way the router reads
it (`src/server/canonical.ts`): a doubled slash, a `..`, an encoded dot or slash, or a trailing encoded space, as in
`/f/..%20`, gets a plain `400 Bad request.` A browser never sends such a path for a link on this site; a hand-typed
`/join//` now gets the 400 where it used to be forwarded to `/join` (a single trailing slash still is).
**Before removing it, remove the demo members** (below): they share one known password, so the moment the PIN is
gone anyone could sign in as one and read the members-only directory.

### Roster (real members on the canvas pages)

The canvas pages' member charts, cards and strips read the club's real members from `${DATA_DIR}/roster/`:
`roster.json` (`{"consent": ["Full Name"], "leads": {"NB": "…", "WQ": "…"}, "members": [{"name", "email", "hood", "constellation", "file", "role"?,
"business"?, "founder"?, "line"?, "industry"?, "founding"?}]}`) and the `.webp` photos it names (lowercase `a-z0-9-` file names). Each entry
follows the member it names (the owner's answer to question 29, audit A-30): `email` is her account's address here, and
the entry shows, with its photo, only while that account is an approved member listed in the directory. Declined,
unlisted, deleted or with no `email`, she is off every chart, card and strip, and a lead's seat says only that it is
taken; nothing in the file needs editing when she leaves. While `SITE_PIN` is on, an entry with no `email` at all shows
too (owner, 2026-12-19), unless an account in the same name is not approved and listed: add the `email` once she has an
account, so the entry follows it, and take the entry out if she asks to be removed. `"founding": true` puts the Founding member badge on an entry with no `email`; with one, her account's flag decides. The email itself never leaves the server. Her `line` shows on
her card, and on `/directory` signed in her `line`, `industry` and `founder` too, for an entry with her `email`, and a member whose tier reads the directory also gets a "View profile" link there; signed out, `/directory` shows only up to six members who said yes (their own "Show my name and photo to visitors" switch on `/account`, or the founder and leads in `consent` below, by name), drawn at random on every visit, never this list. It is
member data, so it is **never committed** (this repository is public) and never under `public/` or `src/`: on the
VPS it lives beside the database, and its photos are served only by `/media/roster/<file>`, typed by their bytes
with `nosniff` as uploads are (a file that is no PNG, JPEG or WebP is a 404). Approved
members and admins see it, and while `SITE_PIN` is on so does anyone past the PIN; with the PIN lifted, anyone else gets only the names of the founder and leads listed in
`consent`: add a full name, exactly as in `leads`/`members`, once that person agrees, and remove it if they change their
mind. Without it their seat says "Name kept private" (`src/features/roster/`). Without the folder the pages show open seats. Copy it up (from a machine with the files) and keep it readable by
the service:

```
scp -r roster/ vps:/var/lib/twc-natasa/data/ && ssh vps 'chown -R www-data: /var/lib/twc-natasa/data/roster'
```

**Server step for audit A-30 (after deploying the release that keys entries; until it is done the canvas pages show no
members). Never upload the keyed file before that deploy: the release before it sends every field of an entry but the
file name, so members would receive each other's sign-in addresses.**

1. Deploy the release that keys entries, and confirm it is live (`/healthz`).
2. On a machine with the roster files, add `"email": "<her account's address>"` to each entry in `roster/roster.json`
   (the address she signs in with; an admin finds it in All members).
3. Copy the folder up with the `scp` line above.
4. Open `/constellations` as an approved member: each member who is listed in the directory shows; one who is not is
   missing, as intended.

### Demo data (preview only)

`scripts/seed-demo.ts` fills the preview with exactly 100 made-up members so the directory, member pages, `/account`
and the newsfeed have something to show: every name ends in " (Demo)", every email is `demo-NNN@demo.twc.invalid`
(`.invalid` never receives mail), 92 approved (88 listed in the members-only directory, 4 unlisted), 5 pending and 3 declined, with
stock portraits (randomuser.me, women 0–99; ten left on the initials mat), about 160 feed posts over 60 days with
Picsum (Unsplash) photos, loves, replies, and their applications (newsletter always "no"). The email domain is the
only marker: the script never updates or deletes anything else, never creates an admin, and never sends mail or calls
Beehiiv. All demo accounts share one password. Images download once into `${DATA_DIR}/demo-cache/` (outside
`uploads/`, so `/media` never serves it and the backup skips it); `--offline` uses only the cache. If the VPS can't
reach those hosts, fill the cache locally and `scp` it to the same path.

On the VPS (as the service user, so uploads and cache belong to it; the live server can keep running):

```sh
sqlite3 /var/lib/twc-natasa/data/twc.db ".backup '/var/backups/twc-natasa/pre-demo-$(date +%F).db'"
cd /opt/twc-natasa-releases/current
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data \
  node --experimental-strip-types scripts/seed-demo.ts --confirm            # add --dry-run to see the plan first
```

It prints a random password for the demo accounts once, on your terminal. To choose the password yourself, hand it over
in the environment, never on the command line. Written there after `env`, it is one of `sudo`'s own arguments, and
`sudo` stays in the server's process list, readable by every user there, for as long as the script runs; `--password`
puts it in `node`'s arguments the same way. Instead, let the service user's own shell ask for it (bash: `read -s` is
not in plain `sh`):

```bash
# Type it at the blank prompt; nothing is echoed. It exists only inside this one command: never in an argument
# list, never in your own shell, and it needs nothing from the sudo policy.
sudo -u www-data bash -c 'read -rs DEMO_PASSWORD && export DEMO_PASSWORD &&
  DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --confirm'
```

`--confirm` is required whenever the database holds a real account. It refuses to seed twice: `--remove` deletes every
demo account, application, post, love, reply, session and upload folder (including anything a tester posted as a
demo) and rewinds the catalogue numbers if no real member was numbered after them; `--reseed` does both in one go;
`--check` prints the counts and exits 1 while any demo row is left. Admin activity rows testers created stay
(append-only). Never commit the password or the cache. `--password` is for a local run only.

Locally: `DATA_DIR=./.dev-data node --experimental-strip-types scripts/seed-demo.ts`.

**Before launch** (lifting `SITE_PIN`), with the full `DATA_DIR` each time (`--check`, `--remove` and `--dry-run`
refuse a database that doesn't exist, so a missing `DATA_DIR` fails instead of checking an empty one):

```sh
cd /opt/twc-natasa-releases/current
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --remove --confirm
sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data node --experimental-strip-types scripts/seed-demo.ts --check  # exit 0
sqlite3 /var/lib/twc-natasa/data/twc.db "select count(*) from \"user\" where email like '%@demo.twc.invalid'"  # 0
```

The `sqlite3` count is the authoritative cross-check.

### Import and backfill scripts

Three one-off scripts in `scripts/` bring old data into the app's database or finish something a missing setting left
undone. Each runs on Node (bun has no `node:sqlite`), on the VPS as the service user from the running release
(`/opt/twc-natasa-releases/current`, which has the installed packages), with the
live server running; each prints counts and never a row's contents, and running one again only does what is still
left, except that `import-forms` also brings the forms it imported before back to the CRM's definition. Back the database up first:

```sh
sqlite3 /var/lib/twc-natasa/data/twc.db ".backup '/var/backups/twc-natasa/pre-import-$(date +%F).db'"
cd /opt/twc-natasa-releases/current
```

- **`scripts/import-legacy.ts`**: the old site's applications, members, newsletter subscribers, Spotlight answers and
  form submissions, from the old data folder. `--dry-run` prints the report and changes nothing; `--inbox-new` leaves
  imported contact messages as new instead of archived; a file missing from `--dir` is skipped with a note.

  ```sh
  sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data \
    node --experimental-strip-types scripts/import-legacy.ts --dir /opt/nbwc/data --dry-run
  ```

- **`scripts/import-forms.ts`**: the CRM's custom forms and their old answers, so the old `/f/*` links keep working.
  `--crm-db` is a copy of the CRM's SQLite database; `--published-dir`, `--submissions` and `--held` are optional
  (the script's header says what each is). `--dry-run` as above; it prints ids, slugs and types, never an answer.

  ```sh
  sudo -u www-data env DATA_DIR=/var/lib/twc-natasa/data \
    node --experimental-strip-types scripts/import-forms.ts --crm-db <crm.db> --dry-run
  ```

- **`scripts/newsletter-backfill.ts`**: sends on to Beehiiv the applicants who opted in to the newsletter while the
  Beehiiv settings were missing, through the same consent and already-known checks as a new application, with no
  confirmation or welcome email. Without `--confirm` it only prints how many there are; with it, it queues them in the
  outbox and the running app sends them asynchronously (each one's row shows `sent` or, after six tries, `failed`,
  which frees the address for a later run). It needs the Beehiiv key, so
  Node reads the settings (`DATA_DIR` too) from `app.env` itself (`--env-file`, as data): never put the key on the
  command line, where `ps` shows it to every user of the server. Node's env-file reader ends a value at an unquoted
  `#`, so a value holding one must be quoted in `app.env`. `tsx` (a devDependency) resolves the script's `@/` imports.

  ```sh
  sudo -u www-data node --env-file=/etc/twc-natasa/app.env --import tsx scripts/newsletter-backfill.ts
  sudo -u www-data node --env-file=/etc/twc-natasa/app.env --import tsx scripts/newsletter-backfill.ts --confirm
  ```

### Launch checklist (lifting the preview)

Launch is unsetting `SITE_PIN` and restarting the app, never a rebuild: the pages read the PIN per request. The
runbook, with what must be true first, each step's check and its undo, and the list of everything that behaves
differently behind the PIN, is [docs/LAUNCH.md](docs/LAUNCH.md).

### Cal scheduling

Gatherings and appointments live in a self-hosted Cal on this VPS, at `https://cal.thewomenscollective.club` (API v2 at
`/api/v2`). Compose project `cal` in `/opt/cal`: `cal-web`, `cal-api`, `cal-postgres`, `cal-redis`, under 3 GB in all, with
web and API on `172.18.0.1:3180` and `:3181` only. The compose file is tracked at `deploy/cal/compose.yaml`. Secrets are in
root-only `/opt/cal/.env`, `/opt/cal/.api-key` and `/opt/cal/.owner-login`. The owner is `twc`; public sign-up is closed.

Cal's own event pages (`/events`, `/events/*`) and its community-events API (`/api/community-events`, with its RSVP route)
answer 404 on `cal.thewomenscollective.club`: the Cal host's block has the rule in
`deploy/caddy/cal-host-closed-paths.caddy` before its `/api/v2` handle. The site reads Cal and sends RSVPs over the
private gateway (`CAL_API_URL`, `CAL_WEB_PRIVATE_URL`), never through that host, so `CAL_WEB_PRIVATE_URL` must stay
set: without it the site's RSVPs go to the public host and get that 404. To check from outside: `curl -s -o /dev/null -w '%{http_code}\n'
https://cal.thewomenscollective.club/events` prints 404, and a POST to `/api/community-events/<uid>/rsvp` does too.

| Page | What it is |
|---|---|
| `/events`, `/events/<slug>` | Public list, month calendar, event page and RSVP. An event is a Draft (admins only, until published), Link only (opens only by link, with `noindex`), Members only (approved members and admins, signed in) or Public. |
| `/embed/events` | A bare list for framing. Same-site only until a partner origin is added to `frame-ancestors`. |
| `/book`, `/book/<type>` | Pick a time and book. |
| `/rsvp#token=` | A guest's own link to her RSVP, emailed with the confirmation of an answer (sent while the event is scheduled, published and still ahead): her answer, how to join while she is Going or Maybe, and one change (the change emails a fresh link). `noindex`. |
| `/booking/<uid>?seat=` | The attendee's private manage link: reschedule, cancel, add guests. Never server-rendered, always `noindex`. |
| `/admin/events`, `/new`, `/<uid>` | Create (as a Draft, which only admins can open, until published to everyone, to members or to anyone with its link), duplicate, edit and cancel events; RSVPs with filter, CSV and totals; the waitlist. Cancelling, or moving an upcoming event's time or place, emails everyone Going, Maybe or waiting through the outbox (a draft's move emails nobody; if who that is can't be read from Cal, the change is refused and nothing changes); a spot opening on a full event with a waitlist emails the admins. A waitlist is deleted 30 days after its event ends. |
| `/admin/appointments` | Cal bookings and appointment types. Headshot requests stay in `/admin/bookings`. |
| `/calendar.ics` | The club's public calendar feed (below). |
| `/api/calendar/<token>.ics` | A member's private calendar feed (below). |

Posts go through `/api/gatherings/<uid>/rsvp`, `/api/gatherings/<uid>/rsvp-link`, `/api/gatherings/manage`, `/api/book` and `/api/booking/<uid>`, each CSRF-checked and rate-limited. A guest's RSVP
emails her a confirmation through the outbox, with her link and, for Going or Maybe, how to join: the public event page never shows a call's link, only her own `/rsvp` page does. Cal
has no API to delete a community event: cancel it, and remove a test one from Cal's database by its exact slug.

Event covers are served from `/media/covers/<uid>`: the app downloads the https address saved on the event once, checks it
and keeps a copy in `${DATA_DIR}/uploads/covers/` (at most 200 files and 50 MB). A cover must be a JPG, PNG or WebP of at most
5 MB and 4096px, on a public host. Anything else shows the date tile. To change a picture, link a new address: a new picture
at the same address isn't fetched again. An uploaded cover is stored in `${DATA_DIR}/uploads/event-covers/` instead, kept and backed up.

An event takes RSVPs in one place, chosen in its editor under "Where people RSVP": this site, Partiful or Luma. With a Partiful
or Luma link, the event page has one button that opens it in a new tab, our own RSVP and waitlist are closed, and our counts and
names are hidden from visitors and members. Paste Luma's embed code too (on the event's Manage page in Luma, under More) and
its form can open on our page, after a tap. Only the link's address is kept, never the part after `?`, which can carry a guest's
own key. Nobody who already answered here is moved, deleted or told.

Redeploy Cal: images are built off this VPS by the fork's `twc-vps-images.yml` workflow (branch `deploy/twc-vps`), never here,
because the disk is small. Load the new images and run the Cal contract against them (below) with
`twc-natasa-cal-contract <new tag>`; only when it passes, set `CAL_IMAGE_TAG` in `/opt/cal/.env`, then:

```sh
cd /opt/cal && flock /run/lock/vps-heavy.lock docker compose -p cal up -d
```

Cal's database is backed up every night with the app (Backup: `/var/backups/twc-natasa/cal-YYYYMMDD.dump`, copied
off-site to R2 and checked by the restore drill). By hand:

```sh
(umask 077; docker exec cal-postgres pg_dump -U cal -d cal -Fc > /var/backups/twc-natasa/manual-cal-$(date +%F).dump)
```

Restore into a stopped web and API: `docker exec -i cal-postgres pg_restore -U cal -d cal --clean --if-exists < <file>`.

The E2E happy path never runs against the real Cal, because Cal emails the club inbox as host for every booking,
whoever the attendee is. Run it by hand on a staging app connected to a sandbox Cal whose host email isn't the club's:
create a listed test event and event type, then
`E2E_SANDBOX_CAL=yes E2E_ATTENDEE_EMAIL=… E2E_BASE_URL=… E2E_PIN_COOKIE=… E2E_EVENT_SLUG=… E2E_EVENT_TITLE=… E2E_TYPE_SLUG=… E2E_TYPE_TITLE=… bun run test:e2e`.
It skips itself for any `thewomenscollective.club` site or attendee. Remove the test data afterward.

`bun run test:e2e` also runs `e2e/early-click.spec.ts`, which needs nothing set: after `bun run build` it starts the build
itself and clicks header links with real mouse input 0, 100 and 300 ms after each page's `load` event, counted from when it has
read the page's heading and found the link (a few milliseconds), so it covers TWCN-8's dead early click from ~0.3 s down.
Locally it puts the build behind a PIN of its own and takes the cookie the PIN form gives. With `BASE_URL` (and the `twc_pin` cookie as `PIN_COOKIE_VALUE` behind the PIN, the live check's settings; `E2E_BASE_URL` and `E2E_PIN_COOKIE` still work) it clicks on that deployment instead, sending nothing (docs/LAUNCH.md, "The early header click").

### Cal contract

`bun run test:cal-contract` (`cal-contract/`) runs the app's own Cal code against a sandbox Cal, with nothing stubbed: it
saves a public event, reads it back and lists it, RSVPs to it, lists the RSVP, reads an unknown event as not found, reads
the event types, and cancels the event, which stays listed, marked cancelled. The unit tests fake Cal's answers; this
is what checks that the fork still gives them, so it is run against each release of the fork before that release replaces the live Cal (audit O-17). It needs the
sandbox's `CAL_CONTRACT_API_URL` (Cal's API origin, without `/v2`), `CAL_CONTRACT_WEB_URL` (its web, for RSVPs) and
`CAL_CONTRACT_API_KEY`, and skips itself without them. It fails, rather than skipping, on any `thewomenscollective.club`
host and the live Cal's gateway ports (`172.18.0.1:3180`, `:3181`), since it writes events and RSVPs and Cal emails its
host for each (`cal-contract/target.ts`, tested in `src/app/cal-contract-target.test.ts`).

On the VPS, `twc-natasa-cal-contract <CAL_IMAGE_TAG>` (as root, under `/run/lock/vps-heavy.lock`) runs it against a
sandbox Cal on that tag's images: compose project `cal-sandbox` (`deploy/cal-sandbox/compose.yaml`, installed as
`/opt/cal-sandbox/compose.yaml`), with its own empty Postgres and Redis and Mailpit for every email, web and API on
`127.0.0.1:3190` and `:3191` only, never behind Caddy. It writes the sandbox's `.env` fresh (random secrets, nothing
from `/opt/cal/.env`), starts web (whose start runs Cal's migrations), seeds one owner and one API key the way the fork
stores one (the SHA-256 hex of the key after `cal_`; only the hash reaches the database, on stdin), starts the API, runs
the suite as `twc-build` from a fresh clone of `/opt/twc-natasa` with the key in its environment, and removes the
sandbox, its volume, its `.env` and the clone whatever the outcome (an earlier sandbox it can't remove first stops the
run). It never holds member data or a restored dump. It exits 0 only when the suite passed and the sandbox is gone
(`src/app/deploy-scripts.test.ts`). The sandbox needs about 2.9 GB while it runs and nothing between runs.

Installing it (once, as root):

1. **The files.** `install -d -m 700 /opt/cal-sandbox && install -m 600 /opt/twc-natasa/deploy/cal-sandbox/compose.yaml
   /opt/cal-sandbox/compose.yaml && install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-cal-contract
   /usr/local/sbin/`. *Undo:* `rm -r /opt/cal-sandbox /usr/local/sbin/twc-natasa-cal-contract`.
2. **A first run on the live tag.** `twc-natasa-cal-contract "$(sed -n 's/^CAL_IMAGE_TAG=//p' /opt/cal/.env)"` ends
   with "the Cal contract passed against cal-web:…" (the first start runs every Cal migration, so allow 10 to 15
   minutes). `docker ps -a --filter name=cal-sandbox` then lists nothing and `ls -A /opt/cal-sandbox` only
   `compose.yaml`. A failed run prints the sandbox's last 200 lines from `api` and `web` before it removes the sandbox,
   and the suite prints the first answer from Cal that wasn't OK, with its status and the first 2,000 characters of its
   body, or the first call that got no answer, with its error. The deploy never installs this script: after a change to it, install it again as in step 1. *Undo:* `docker
   compose -p cal-sandbox -f /opt/cal-sandbox/compose.yaml down -v` (the script does this itself) and `docker image rm
   axllent/mailpit:v1.21`.
3. **The drift check.** The next `twc-natasa-drift` run lists both files as matching (`deploy/installed-files`).
   *Undo:* none needed.

### Public calendar feed

Google (`calendar/render?cid=<webcal>`) and Apple or Outlook (`webcal://`) subscribe to `https://<site>/calendar.ics`
(the canvas `/events` of 2026-12-18 no longer shows the "Subscribe to our calendar" panel; the feed itself is unchanged), our own feed (audit A-33; the owner's answer to question 21: no Google sync,
so the hand-kept Google calendar the buttons used to open is no longer linked). The server builds it from Cal on each
fetch: the listed events from 30 days back, cancelled ones marked cancelled, each with its page as its link; never a
members-only, Link only or draft event, and a call's link is "Online". It is behind the site PIN like every public page,
`public, max-age=300` (`private` while the PIN is on); if Cal can't be read, or only a stale copy or a list cut short
(more than 1,000 events in a period) is at hand, it answers 503 rather than an empty or partial calendar.

### Members' calendar feed

On `/account` (the Members' calendar card) and `/calendar`, an approved member or admin can "Subscribe to the members'
calendar": the site makes her a private link, `https://<site>/api/calendar/<token>.ics`, shows it once with buttons for Google
and for Apple or Outlook, and keeps only its SHA-256 (`calendar_feeds`, migration 0025). "Get a new link" replaces it and
"Turn off" deletes it; deleting her account deletes it too. The feed holds public and members-only events from 30 days
back, cancelled ones marked cancelled, never a Link only one or a draft. Every fetch checks that the link's owner is still an
approved member or admin, so it stops the moment she isn't; any link that doesn't open gets the same 404. If Cal can't be
read, or would list more than 1,000 events in a period, the feed answers 503, so calendar apps keep their last copy
instead of losing events. It shares the pages' one-minute cache, so a change can take a minute longer to reach it. Google refreshes a subscribed
calendar on its own schedule, up to a day; the card says so.

The token is in the path, so it must not reach a log. The app logs no request paths. **Rollout step for the owner**
(Caddy, on the VPS, not done by the pull request): check whether the TWC site blocks write an access log,
`grep -n 'log' /opt/nbwc/Caddyfile`. If either app block (the apex's or `new.*`'s) has a `log` directive, back the
Caddyfile up with a timestamp and add the redaction inside that `log` block, keeping its `output` and wrapping its
current format (`json` below; use `console` if that is what it had):

```caddyfile
log {
	# output … (unchanged)
	format filter {
		wrap json
		fields {
			request>uri regexp ^/api/calendar/[^/?]+ /api/calendar/REDACTED
		}
	}
}
```

Then `caddy validate --config /opt/nbwc/Caddyfile`, reload Caddy, fetch a made-up link
(`curl -s -o /dev/null -w '%{http_code}' https://thewomenscollective.club/api/calendar/test.ics` gives `404`) and check
the newest log line shows `/api/calendar/REDACTED`. With no `log` directive Caddy writes no access log and nothing is
needed. While launch step 6 hasn't removed Caddy's own `Referrer-Policy` line, it may replace the feed's
`no-referrer` (`curl -sI` the link to see); calendar apps send no referrer anyway.

### Eve (admin assistant)

Eve runs as its own service because it needs Node 24 and the app runs on Node 22. Until it is set up, the Eve button
still shows on admin pages and says Eve isn't set up; nothing else changes.

Eve runs as its own system user, `twc-eve`, in no group of the app's: it reads `eve/` and `eve.env` and nothing of the
app's, so not `app.env` (`root:www-data` 640), the data folder or the rest of the checkout, and its unit also hides
`app.env` and `/var/lib/twc-natasa` from it. Once the group `twc-eve` exists, the deploy gives `eve/` that group,
keeps the checkout at 751 and gives everything else in it to `www-data`, with nothing for others. Eve's packages are
installed with `--backend=copyfile`, never bun's default links into its cache: a linked file is the same file as the
app's copy of that package, and its group would be whichever install the deploy set last, so one of the two
services could no longer read it.

To turn it on, as root:

1. **Stop deploys and install this deploy** (the installed one predates Eve's user and would take `eve/` back to
   `www-data`): steps 1 and 2 of "Moving Eve to its own user" below, leaving out what names `twc-eve.service`
   (its `systemctl stop` and the copy of its unit), which isn't installed yet. *Undo:* their undos.
2. **Build.** Install Node 24 at `/opt/node-24`, then
   `cd /opt/twc-natasa/eve && bun install --frozen-lockfile --backend=copyfile && EVE_TELEMETRY_DISABLED=1 /opt/node-24/bin/node node_modules/.bin/eve build`.
   *Undo:* `rm -rf /opt/twc-natasa/eve/node_modules /opt/twc-natasa/eve/.output`.
3. **The user.** `useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin twc-eve`.
   *Undo:* `userdel twc-eve`.
4. **The secret.** Generate one (`openssl rand -base64 48`). Put it in `/etc/twc-natasa/app.env` as `EVE_SHARED_SECRET`,
   and in a new `/etc/twc-natasa/eve.env` (`root:twc-eve`, 640) with the same `EVE_SHARED_SECRET`, plus `FIREWORKS_API_KEY`.
   *Undo:* remove both.
5. **Files and unit.** `mkdir -p /opt/twc-natasa/eve/.eve && chown -R twc-eve:twc-eve /opt/twc-natasa/eve/.eve && chgrp -R twc-eve /opt/twc-natasa/eve && chmod -R g+rX,o-rwx /opt/twc-natasa/eve && chmod 751 /opt/twc-natasa`,
   then `install -m 644 /opt/twc-natasa/deploy/eve/twc-eve.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now twc-eve.service && systemctl restart twc-natasa.service`.
   *Undo:* `systemctl disable --now twc-eve.service`.
6. **Check and deploys back on:** steps 7 and 8 below.

#### Eve evals

`eve/evals/club/` checks that Eve answers from the app's reads and says so when the app doesn't record something:
one eval per kind of answer, with every tool stubbed with records shaped like the app's reads, so no app and no
member data are involved. They call the real model, so they are not part of CI. To run them on a developer machine:
export `FIREWORKS_API_KEY` in the shell, then `cd eve && node_modules/.bin/eve eval club` (`--list` names them without running). Only
`eve dev`'s own loopback caller may stub tools (`localDev()` in `eve/agent/channels/eve.ts`); under `eve start`, which
the server runs, every request still needs the app's token.

Three of them, `flyer-clean`, `flyer-questions` and `flyer-answered`, check what Eve does with an event flyer (a clean
reading becomes one `create_event_from_flyer` proposal; open questions become a question and no proposal; her answer then
becomes one proposal that carries it). `read_flyer`, the tool that reads
the picture, is stubbed there, so no picture is sent anywhere; in production it is the one tool that calls Fireworks
with an image (an admin's attached "Event flyer" only, `FIREWORKS_API_KEY` from `eve.env`, as for the chat itself).

#### Limits and retention

Owner's answer, 2026-12-05 (audit A-37): a daily cap per admin, and conversations gone after 30 days.

- **A daily cap per admin.** Each admin may send Eve `EVE_DAILY_MESSAGES` messages per UTC day (default 300). The app
  counts them in `eve_usage` and answers 429 past the cap, saying when it opens again. A message Eve didn't take is not counted, and Stop is
  never counted, nor is the note the chat sends Eve after Confirm or Cancel (the server writes it; TWCN-21). To change the cap, set `EVE_DAILY_MESSAGES=<n>` in `/etc/twc-natasa/app.env` and
  `systemctl restart twc-natasa.service`. *Undo:* remove the line and restart.
- **Eve acts only for the admin talking to her** (TWCN-20). Each message an admin sends grants Eve her identity for
  15 minutes, tied to that admin's own session: every call Eve makes re-reads the session, so signing out, a session
  that has expired, the admin role being taken away or a quiet quarter of an hour ends it, whatever holds `EVE_SHARED_SECRET`. A restart of the app
  ends every grant; the admin's next message makes a new one. Changes (only with `EVE_ADMIN_WRITES=on`) are capped at
  60 prepared and 60 confirmed per admin per 10 minutes, a card waits an hour, Undo is offered for an hour, and each confirmed one is in /admin → Activity, "through Eve".
- **A ceiling per conversation.** Once one conversation has spent 400,000 new input or 40,000 output tokens in all
  (`limits.sessionUsage` on `total` in `eve/agent/agent.ts`), Eve pauses with a budget prompt. The chat can't
  answer it: it ends the conversation, says so, and the next message starts a new one.
- **Retention.** A conversation ends a day after its last message (`sessionTimeoutMs`), and Eve then requests
  deletion of its run data (`experimental.workflow.retention: 0`). The app ends any conversation older than 30 days:
  on its next message (which then goes to a new one, the chat saying Eve doesn't see the earlier messages), and in a
  sweep at most once an hour from any admin's chat, which also catches one nobody returns to. **Check once after the first deploy that has this:** run
  `du -sh /opt/twc-natasa/eve/.eve/.workflow-data` now and again two days after a test conversation. If it never
  shrinks, the Workflow World on the server doesn't delete, and a sweep is needed. Report that; don't delete files by
  hand while Eve runs.

#### Moving Eve to its own user (once, by hand)

Until 2026-12, Eve ran as `www-data`, the app's user, which can read `app.env` and the database (audit A-21). On a
server set up before then, as root, in order, after the pull request that brings this has been deployed (so
`/opt/twc-natasa` holds these files; until the group `twc-eve` exists the deploy does what it did before). Each step
says how to undo it:

1. **Stop deploys and Eve.** `systemctl stop twc-natasa-deploy.timer`, wait until `systemctl is-active twc-natasa-deploy.service`
   prints `inactive`, then `systemctl stop twc-eve.service`. *Undo:* `systemctl start twc-eve.service twc-natasa-deploy.timer`.
2. **The deploy that keeps the layout.** Keep the installed copies, then install this commit's deploy (until step 4
   it does what the old one did):

   ```sh
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   cp -p /usr/local/sbin/twc-natasa-deploy /usr/local/sbin/twc-natasa-deploy.before-eve-user-$TS
   cp -p /etc/systemd/system/twc-eve.service /etc/systemd/system/twc-eve.service.before-eve-user-$TS  # if Eve is installed
   install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-deploy /usr/local/sbin/
   ```

   *Undo:* `install -m 755 /usr/local/sbin/twc-natasa-deploy.before-eve-user-$TS /usr/local/sbin/twc-natasa-deploy`.
3. **Eve's own copies of its packages.** Its `node_modules` may be bun's links into the cache the app's installs
   share; set the installed tree aside (outside the checkout, root-only, on the same disk) and install copies:

   ```sh
   OLD=/opt/twc-natasa-eve-before-copies-$TS; mkdir -m 700 "$OLD"
   cd /opt/twc-natasa/eve && mv node_modules .output "$OLD"/
   bun install --frozen-lockfile --backend=copyfile && EVE_TELEMETRY_DISABLED=1 /opt/node-24/bin/node node_modules/.bin/eve build
   find /opt/twc-natasa/eve -path '*/.eve' -prune -o -type f -links +1 -print | head   # prints nothing
   ```

   *Undo* (a failed install or build, or Eve not answering in step 7): `cd /opt/twc-natasa/eve && rm -rf node_modules .output && mv "$OLD"/node_modules "$OLD"/.output . && rmdir "$OLD"`.
4. **The user.** `useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin twc-eve`;
   `id twc-eve` lists only the group `twc-eve`. *Undo:* `userdel twc-eve` (its group goes with it).
5. **Eve's files.** `chown -R twc-eve:twc-eve /opt/twc-natasa/eve/.eve && chgrp -R twc-eve /opt/twc-natasa/eve && chmod -R g+rX,o-rwx /opt/twc-natasa/eve && chmod 751 /opt/twc-natasa && chgrp twc-eve /etc/twc-natasa/eve.env`.
   *Undo:* `chown -R www-data:www-data /opt/twc-natasa/eve/.eve && chgrp -R www-data /opt/twc-natasa/eve && chmod 750 /opt/twc-natasa && chgrp www-data /etc/twc-natasa/eve.env`,
   then undo step 4: the deploy goes by whether the group `twc-eve` exists, so while it does, the next deploy would
   give `eve/` back to it.
6. **The unit.** `install -m 644 /opt/twc-natasa/deploy/eve/twc-eve.service /etc/systemd/system/ && systemctl daemon-reload && systemctl start twc-eve.service`.
   *Undo:* `install -m 644 /etc/systemd/system/twc-eve.service.before-eve-user-$TS /etc/systemd/system/twc-eve.service && systemctl daemon-reload`,
   then undo steps 5 and 4 and `systemctl restart twc-eve.service`.
7. **Check.** Each of these must fail with "Permission denied":
   `sudo -u twc-eve cat /etc/twc-natasa/app.env`, `sudo -u twc-eve ls /var/lib/twc-natasa/data`,
   `sudo -u twc-eve cat /opt/twc-natasa/package.json`. If the second one lists the folder, close it to others
   (`chmod o-rwx /var/lib/twc-natasa /var/lib/twc-natasa/data`) and run it again. Then
   `ps -o user= -p "$(systemctl show -p MainPID --value twc-eve.service)"` prints `twc-eve`, Eve answers a
   question on any `/admin` page, and `systemctl restart twc-natasa.service` brings `/healthz` back with 200 (the
   app still reads all of its own packages). *Undo:* steps 6, 5, 4 and 3.
8. **Deploys back on.** `systemctl start twc-natasa-deploy.timer`; after the next deploy, `stat -c '%a %G' /opt/twc-natasa /opt/twc-natasa/eve`
   prints `751 www-data` and `750 twc-eve`, and Eve still answers. Then `rm -rf "$OLD"` (step 3's set-aside tree).
   *Undo:* step 1.

The app answers Eve's own route, `/api/eve-tools`, only to a caller on the server itself: a peer whose address is on
one of the server's own interfaces (Eve calls `http://172.18.0.1:8788` from the host and arrives from the host's public
address, which is the server's own); Caddy's container, any other container, and so everyone on the internet, gets a 404. To check after a deploy, on the server:
`curl -s -o /dev/null -w '%{http_code}\n' -X POST http://172.18.0.1:8788/api/eve-tools` prints `401` (the route
answered: no token), and the same against `https://thewomenscollective.club/api/eve-tools` from anywhere prints
`404`. If Eve reports "The app answered 404", the first command tells whether this is why.

Eve keeps its data in one folder only, `/opt/twc-natasa/eve/.eve`, the one path its unit's `ReadWritePaths` opens
(besides the private `/tmp` and `/var/tmp` of `PrivateTmp`, gone when it stops; the rest of the system is read-only to
it), owned `twc-eve:twc-eve` as step 5 leaves it; everything else under `eve/` it only reads, through its
group. Conversations are stored in `eve/.eve/.workflow-data`, so include that folder in the retention and backup decisions.
Messages and the records Eve reads go to Fireworks (DeepSeek V4.1 Flash 1214) to generate answers.

**Deploys rebuild Eve.** Once Eve's unit is installed (`/etc/systemd/system/twc-eve.service`) and enabled (an Eve
turned off with `systemctl disable --now twc-eve.service` stays off), a deploy whose commit changes `eve/` rebuilds it
in the checkout after the app's release has passed its smoke: step 2's install (with `--backend=copyfile`) and build,
the `eve/` group and modes, `eve/.eve` given back to `twc-eve:twc-eve` when that user exists (the build runs as root
and writes there, so step 5's `chown` again), `systemctl restart twc-eve.service`, an HTTP answer from `127.0.0.1:8790` within 30
seconds, and the unit still active 10 seconds later. It records the `eve/` tree it built in
`/var/lib/twc-natasa-deploy/eve-built-tree`; a commit that leaves `eve/` as built leaves Eve running, and the first
deploy after this is installed rebuilds once. A failed build, or an Eve that doesn't answer or stay up, emails the
admins ("Eve not updated with …"), leaves the app's deploy standing and forgets the recorded tree, so the next commit,
whatever it changes, rebuilds; nothing retries before it, so after such an email run step 2's build and step 5's `chown`/`chgrp`/`chmod`
of `eve/` by hand, then `systemctl restart twc-eve.service`, or leave it to the next commit's deploy.

### Backup

Every night at 04:15 UTC `twc-natasa-backup.timer` runs `/usr/local/sbin/twc-natasa-backup`
(`deploy/twc-natasa/twc-natasa-backup`):

1. **On the VPS**, in `/var/backups/twc-natasa`, kept 30 days: `nightly-YYYYMMDD.db` (SQLite's online backup, named only
   after `quick_check` passes), `uploads-YYYYMMDD.tgz` (`uploads/` without `uploads/covers/`, which the app downloads
   again from each event's cover address, and `roster/`, the canvas pages' members, which exist nowhere else), and `cal-YYYYMMDD.dump` (Cal's Postgres: `pg_dump -Fc` run inside `cal-postgres` over
   its local socket, so no password is read, kept only once `pg_restore --list` reads it). One of each a day: a rerun
   keeps them and only retries what failed. A failed Cal dump still lets the app's files go off-site, then fails the run.
2. **Encrypted**: each of the last 7 days' files is encrypted with [age](https://age-encryption.org) to the backup key
   as `<file>.age`, once: the `.age` file is kept beside its plain file with the same date and expires with it, and a
   rerun never makes it again (age's output differs on every run, so a remade file would no longer match R2's copy).
3. **Off the VPS**: `rclone copy` of only the `.age` files of the last 7 days to the `nightly/` folder of a Cloudflare R2 bucket. It copies,
   never syncs, so nothing is deleted here or there; `--immutable` refuses to overwrite a different file, and the 7 days
   let a missed night catch up; an `rclone check` then compares each file's size and MD5 with R2's copy (for a file over 200 MiB, the MD5 rclone stored with it). Off-site retention is R2's own: a bucket lock keeps every object under `nightly/` for
   30 days, so not even the VPS's key can delete or overwrite one (a compromised server can't wipe the copies), and a
   lifecycle rule deletes it after 31.

**The backup key** is `/etc/twc-natasa/backup.key` (root-only, 600), on the server and nowhere else unless someone
copies it: it is outside every backed-up folder, on purpose. **If the server is lost, the key is lost with it, and
every off-site copy becomes unreadable, unless a copy of the key is kept somewhere else.** On the server,
`twc-natasa-backup --key` prints where the key is and its public half (`age1…`), and does nothing else; a kept copy
is the right one when `age-keygen -y <copy>` prints the same public half. The R2 token alone can't read a backup.

Any failure exits non-zero and `OnFailure=` emails the admins (Alerts). The pre-deploy snapshots stay on the VPS only.
Not in it: `DATA_DIR/demo-cache/` (demo portraits `scripts/seed-demo.ts` downloads again; gone at launch) and Eve's
conversations (`eve/.eve/.workflow-data`). A failed run's `.tmp` files are cleared by the next one.

Why R2 and rclone: the club's Cloudflare account already exists, R2 has no egress fees and has bucket locks, and rclone
is one apt package (Ubuntu 24.04's 1.60 speaks R2) that checks each upload's hash. The key is an R2 token for this one
bucket, and lives only in root-only `/etc/twc-natasa/offsite.env`, read by the script (never a command line or a log).

By hand: `sqlite3 /var/lib/twc-natasa/data/twc.db ".backup '/var/backups/twc-natasa/manual-$(date +%F).db'"`.

Restore: `systemctl stop twc-natasa`, copy the backup over `twc.db` (delete `twc.db-wal`/`-shm`), put the uploads
and the roster back (`tar -C /var/lib/twc-natasa/data -xzf uploads-YYYYMMDD.tgz`), `chown -R www-data:www-data` the data folder,
`systemctl start twc-natasa`. From off-site, the newest night: the restore drill's scratch folder holds it already
decrypted (keep that folder until the restore is done, then `rm -rf` it). Another night: fetch its files into an empty
folder, `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone copy "twcr2:$TWC_OFFSITE_BUCKET/nightly" <empty folder>
--include "*-YYYYMMDD.*.age" --s3-no-check-bucket'`, then decrypt each there:
`age -d -i /etc/twc-natasa/backup.key -o nightly-YYYYMMDD.db nightly-YYYYMMDD.db.age` (and the same for `uploads-` and
`cal-`). Cal: Cal
scheduling → restore.

**Restore drill.** `twc-natasa-restore-drill` (as root on the VPS) downloads the newest `nightly-*.db.age` and its
`uploads-*.tgz.age` and `cal-*.dump.age` from R2 into a new `/var/tmp/twc-restore-drill.*/download`, decrypts them with
the backup key (and fails when it can't), restores the first two into
`…/data`, a scratch `DATA_DIR`, and checks them: the copy is at most 2 days old (`--max-age-days N`, counted in hours
from 04:15 UTC on its date), `integrity_check` is `ok`, `user_version` is set and not past the code's
last migration, row counts of `user`, `user_roles`, `profiles`, `applications`, `inbox_messages` and
`newsletter_subscribers` with at least one admin, the uploads archive lists and unpacks every file, its
`roster/roster.json` parses and every photo it names is there (and the archive has a roster whenever the server does),
and the same night's
`cal-*.dump` lists with `pg_restore --list` (in `cal-postgres`) with table data in it. It refuses a
folder inside the live `/var/lib/twc-natasa` or one that isn't empty, and ends with `PASS restore drill` or exits 1 on
the first `FAIL`. The scratch folder is member data: `rm -rf` it after. Run it after installing, then once a quarter.
Locally, against a fixture: `TWC_MIGRATIONS=db/migrations deploy/twc-natasa/twc-natasa-restore-drill --from <folder with
nightly-YYYYMMDD.db, uploads-YYYYMMDD.tgz and cal-YYYYMMDD.dump, each as is or as .age> <empty folder>` (the test suite
does this, with a fake `docker` and `age`; `TWC_BACKUP_KEY` names the key).

The drill doesn't restore Cal's dump. To prove it end to end (by hand, a few minutes, on the VPS), into a throwaway
Postgres that is never on Cal's network:

```sh
d=/var/tmp/twc-restore-drill.<suffix>/download   # from the drill above
docker run -d --name cal-drill --network none -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_USER=cal postgres:17-alpine
sleep 5 && docker exec -i cal-drill pg_restore -U cal -d cal --no-owner < $d/cal-*.dump
docker exec cal-drill psql -U cal -d cal -c 'select count(*) from "Booking"'
docker rm -f cal-drill
```

**Install** (as root, in this order; nothing is installed until then):

1. *Alerts*: Alerts → Install, below. The backup's failure email needs it.
2. *R2 bucket*: Cloudflare → R2 → Create bucket `twc-natasa-backups`. In its Settings: Bucket lock rules → Add rule
   (`keep-30-days`, prefix `nightly/`, retain 30 days); Object lifecycle rules → Add rule (`expire-31-days`, prefix
   `nightly/`, delete objects 31 days after upload).
3. *Token*: R2 → Manage API tokens → Create API token: Object Read & Write, applied to `twc-natasa-backups` only. Keep
   its Access Key ID and Secret Access Key, and the S3 endpoint `https://ACCOUNT_ID.r2.cloudflarestorage.com`.
4. *VPS*: `apt-get install -y rclone jq age` (`jq` is there already; the drill reads `roster.json` with it), make the
   backup key with `(umask 077; age-keygen -o /etc/twc-natasa/backup.key)` and keep a copy of it off the server (above),
   then `install -m 600 -o root -g root deploy/twc-natasa/offsite.env.example
   /etc/twc-natasa/offsite.env` from `/opt/twc-natasa` and fill in the values with an editor (never `echo`, which keeps
   them in the shell history). Check: `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone lsf
   "twcr2:$TWC_OFFSITE_BUCKET" --s3-no-check-bucket'` exits 0.
5. *Backup*:

   ```sh
   cd /opt/twc-natasa
   cp /etc/systemd/system/twc-natasa-backup.service /etc/systemd/system/twc-natasa-backup.service.before-offsite
   install -m 755 deploy/twc-natasa/twc-natasa-backup deploy/twc-natasa/twc-natasa-restore-drill /usr/local/sbin/
   install -m 644 deploy/twc-natasa/twc-natasa-backup.service deploy/twc-natasa/twc-natasa-backup.timer /etc/systemd/system/
   systemctl daemon-reload && systemctl start twc-natasa-backup.service
   journalctl -u twc-natasa-backup -n 20
   ```

   Check: the journal ends with `off-site copy: twcr2:twc-natasa-backups/nightly is up to date` and
   `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone lsl "twcr2:$TWC_OFFSITE_BUCKET/nightly"'` lists the last
   week's files (`nightly-`, `uploads-` and `cal-`, each ending `.age`). The lock: `rclone deletefile` of one of them must be refused (if it isn't, the lock rule is missing;
   the next night uploads it again).
6. *Drill*: `twc-natasa-restore-drill` prints `PASS restore drill`; then `rm -rf /var/tmp/twc-restore-drill.*`.

#### Encrypting the off-site copy (once, by hand)

Until 2026-12 the off-site copies went to R2 unencrypted (audit A-16). On a server set up before then, as root, after
the pull request that brings this has been deployed (so `/opt/twc-natasa` holds these files). Each step says how to
undo it:

1. **age.** `apt-get install -y age`; `age --version` prints 1.0 or later. *Undo:* `apt-get remove -y age` (after
   undoing step 4).
2. **The key.** `ls /etc/twc-natasa/backup.key` must say it doesn't exist (if it does, stop: a key is already there,
   and replacing it would make what it encrypted unreadable). Then
   `(umask 077; age-keygen -o /etc/twc-natasa/backup.key) && chown root:root /etc/twc-natasa/backup.key`;
   `stat -c '%a %U:%G' /etc/twc-natasa/backup.key` prints `600 root:root`. *Undo:* `rm /etc/twc-natasa/backup.key`,
   only before step 4: from then on the nightly timer runs the new script, which encrypts with it, so keep it, or what
   went off-site can't be read.
3. **A copy off the server.** `twc-natasa-backup --key` (after step 4) names the file; copy it somewhere that isn't this
   server and check it with `age-keygen -y <copy>`, which prints the same `age1…` line. *Undo:* nothing changes here.
4. **The scripts.** Keep the installed copies, then install this commit's:

   ```sh
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   cp -p /usr/local/sbin/twc-natasa-backup /usr/local/sbin/twc-natasa-backup.before-encryption-$TS
   cp -p /usr/local/sbin/twc-natasa-restore-drill /usr/local/sbin/twc-natasa-restore-drill.before-encryption-$TS
   install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-backup /opt/twc-natasa/deploy/twc-natasa/twc-natasa-restore-drill /usr/local/sbin/
   ```

   *Undo:* `install -m 755 /usr/local/sbin/twc-natasa-backup.before-encryption-$TS /usr/local/sbin/twc-natasa-backup`
   and the same for `twc-natasa-restore-drill`.
5. **A run.** `systemctl start twc-natasa-backup.service; journalctl -u twc-natasa-backup -n 20 --no-pager` ends with
   `off-site copy: twcr2:twc-natasa-backups/nightly is up to date`; `ls /var/backups/twc-natasa/*.age` lists the last
   7 days' files, and `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone lsl "twcr2:$TWC_OFFSITE_BUCKET/nightly"' | grep '\.age$'`
   lists them in R2. *Undo:* step 4's undo, then `find /var/backups/twc-natasa -maxdepth 1 -name '*.age*' -delete` (the
   old script's 30-day cleanup doesn't know them); the `.age` files already in R2 stay until they expire (the lock), which is harmless.
6. **The drill.** `twc-natasa-restore-drill` prints `ok   nightly-YYYYMMDD.db.age decrypts` (and the same for the other
   two) and ends with `PASS restore drill`; then `rm -rf /var/tmp/twc-restore-drill.*`. *Undo:* nothing changes here.

The unencrypted copies uploaded before step 5 stay in R2 until the lifecycle rule deletes them, 31 days after each
upload; the bucket lock keeps anyone, this server included, from deleting them sooner.

### Cal's images

Cal's `cal-web` and `cal-api` images (about 17 GB together, the tag in `/opt/cal/.env`'s `CAL_IMAGE_TAG`) are built by
the fork's workflow, whose artifacts last 3 days, so the server itself was their only lasting copy (P-11 rehearsal).
`twc-natasa-cal-images` (`deploy/twc-natasa/`) keeps one off it:

- **When**: the nightly backup runs it after a good night (never after a failed one). It makes an archive only when R2
  has no whole one for the current tag (`cal-<tag>.ids.age` and its archive); retention pruning runs every time. Its
  failure never fails the backup; the backup emails the admins ("Cal's images were not archived off-site") and the
  next night tries again. One run at a time: a second waits for the first (`/run/lock/twc-natasa-cal-images.lock`).
- **What**: `docker save` of both images, through `zstd -T1 -3` (or `gzip` where zstd is missing) and `age` to the backup
  key (README "Backup"), into a scratch folder under `/var/tmp` that is removed whatever happens, then `rclone copy` to
  `twcr2:twc-natasa-backups/cal-images/cal-<tag>.tar.zst.age` (or `.tar.gz.age`), checked, and last
  `cal-<tag>.ids.age` (both images' ids, encrypted too, which makes the archive whole; whatever R2 has of a tag that
  isn't whole is deleted and made again). Compression, encryption and upload run at nice 19 and idle IO; the save holds
  `/run/lock/vps-heavy.lock` (waiting up to an hour for a deploy); `docker save`'s reading is dockerd's, at its own
  priority, as in the rehearsal's server-to-server copy, which kept the site at 2–5 ms.
- **Kept**: the current tag and the newest other whole one, by exact file name; every other file under `cal-images/` is
  deleted (each tag's ids first, so an interrupted prune leaves an unwhole tag, never a stale one). These deletes are
  the one exception to the off-site copy never deleting: `cal-images/` is outside the bucket's two rules (the lock
  `keep-30-days` and the lifecycle `expire-31-days` both have the prefix `nightly/`, read from the bucket on
  2026-12-07), so nothing expires the archives and the script may delete them. No bucket change is needed. Unlike
  `nightly/`, a compromised server could delete them; the fork can still build them again.
- **Check**: `twc-natasa-cal-images --check [TAG]` streams the tag's archive (the newest whole one when no tag is
  given) from R2 through `age -d`, the decompressor and `tar -t`, and checks that both images' config blobs, named by
  their ids, are in it. It loads nothing, starts nothing and writes only its list of names to a scratch folder it
  removes, so it is safe on the live server; it ends with `PASS`.
- **Restore**: `twc-natasa-cal-images --restore [TAG]` downloads the tag's archive, decrypts it, `docker load`s it and
  checks both loaded image ids against the ones recorded; it ends with the `CAL_IMAGE_TAG` to set (docs/REBUILD.md
  step 6). It needs `zstd` for a `.zst` archive and the archive's size free under `/var/tmp`.

The backup unit's `TimeoutStartSec` is 3 hours, for a night that archives a new tag.

**Install** (as root, after this is deployed; the backup's encryption, R2 and alert steps already done):

1. **zstd.** `command -v zstd` prints `/usr/bin/zstd` (without it the archive is gzip, larger and slower). *Undo:* none.
2. **The scripts and the unit.** Keep the installed copies, then install this commit's:

   ```sh
   TS=$(date -u +%Y%m%dT%H%M%SZ)
   cp -p /usr/local/sbin/twc-natasa-backup /usr/local/sbin/twc-natasa-backup.before-cal-images-$TS
   cp -p /etc/systemd/system/twc-natasa-backup.service /root/twc-natasa-backup.service.before-cal-images-$TS
   install -m 755 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-backup /opt/twc-natasa/deploy/twc-natasa/twc-natasa-cal-images /usr/local/sbin/
   install -m 644 /opt/twc-natasa/deploy/twc-natasa/twc-natasa-backup.service /etc/systemd/system/
   systemctl daemon-reload
   ```

   `twc-natasa-drift` then reports nothing for these three. *Undo:*
   `install -m 755 /usr/local/sbin/twc-natasa-backup.before-cal-images-$TS /usr/local/sbin/twc-natasa-backup`,
   `install -m 644 /root/twc-natasa-backup.service.before-cal-images-$TS /etc/systemd/system/twc-natasa-backup.service`,
   `rm /usr/local/sbin/twc-natasa-cal-images`, `systemctl daemon-reload`.
3. **The first archive**, now rather than at 04:15, detached and as low as the backup runs it:
   `systemd-run --unit=twc-cal-images-first -p Nice=10 -p IOSchedulingClass=idle /usr/local/sbin/twc-natasa-cal-images`,
   then `journalctl -u twc-cal-images-first -f` until it ends with `Cal's images for <tag> are in
   twcr2:twc-natasa-backups/cal-images (<size>)`. `bash -c 'set -a; . /etc/twc-natasa/offsite.env; rclone lsl
   "twcr2:$TWC_OFFSITE_BUCKET/cal-images"'` lists `cal-<tag>.tar.zst.age` (or `.tar.gz.age`) and `cal-<tag>.ids.age`.
   *Undo:* the same `bash -c` with `rclone delete "twcr2:$TWC_OFFSITE_BUCKET/cal-images"` instead of `rclone lsl`.
4. **The check, on the live server** (it changes nothing there: no image is loaded or replaced):
   `systemd-run --unit=twc-cal-images-check -p Nice=19 -p IOSchedulingClass=idle /usr/local/sbin/twc-natasa-cal-images --check`,
   then `journalctl -u twc-cal-images-check -f` until it prints `ok   cal-web:<tag> sha256:… is in …`, the same for
   `cal-api`, and `PASS cal-<tag>.tar.zst.age decrypts, unpacks and holds both images` (a few minutes of one core
   for the decompression). `docker image inspect --format '{{.Id}}' cal-web:<tag> cal-api:<tag>` prints the same two
   ids. *Undo:* nothing changes.

### Alerts

`twc-natasa-alert` (`deploy/twc-natasa/`) emails the admins one plain-text message through the Cloudflare Email API,
the same call as `sendEmail()`: to `ADMIN_ALERT_TO`, else every admin account, with `CF_EMAIL_*` and `EMAIL_FROM` read
from `app.env` as data. The token reaches `curl` on its stdin, never a command line or a log. It sends:

- **A failed deploy**: `twc-natasa-deploy` mails the commit, the failing step (`bun run test`, the health check, …) and
  whether the site was restarted, once per commit, like the retry rule; and a `git fetch` that fails (an expired
  credential, DNS, GitHub) or a deploy refused for local changes in `/opt/twc-natasa`, once per streak (the next email
  comes after it has cleared), since both repeat every 5 minutes.
- **A failed backup or off-site copy**: `OnFailure=twc-natasa-alert@%n.service` on `twc-natasa-backup.service`.
- **A crash loop**: the same on `twc-natasa.service` (`twc-natasa.service.d/50-alert.conf`). The app restarts itself, so
  it fails only when systemd gives up on it: 5 starts within 5 minutes, set in that drop-in.
- **A deploy run the script could not report** (audit O-10): `OnFailure=twc-natasa-alert@%n.service` on
  `twc-natasa-deploy.service`, for a run killed at its 40-minute timeout or for memory, or broken before its own alert.
  A failure the script has emailed exits 3, which the unit counts as a success (`SuccessExitStatus=3`), so it is never
  mailed twice, and the 5-minute repeats of a fetch or local-changes streak stay one email. A failure whose own email
  did not go out exits 1, and systemd's alert tries too.

Install (as root, after this is deployed):

```sh
cd /opt/twc-natasa
cp /usr/local/sbin/twc-natasa-deploy /usr/local/sbin/twc-natasa-deploy.before-alert-$(date -u +%Y%m%dT%H%M%SZ)
install -m 755 deploy/twc-natasa/twc-natasa-alert deploy/twc-natasa/twc-natasa-deploy /usr/local/sbin/
cp /etc/systemd/system/twc-natasa-deploy.service /etc/systemd/system/twc-natasa-deploy.service.before-timeout-$(date -u +%Y%m%dT%H%M%SZ)
systemd-analyze verify deploy/twc-natasa/twc-natasa-deploy.service || exit 1
install -m 644 deploy/twc-natasa/twc-natasa-alert@.service deploy/twc-natasa/twc-natasa-deploy.service /etc/systemd/system/
install -D -m 644 deploy/twc-natasa/twc-natasa.service.d/50-alert.conf /etc/systemd/system/twc-natasa.service.d/50-alert.conf
systemctl daemon-reload
twc-natasa-alert "Test alert" "Testing the TWC alert email."
systemctl start twc-natasa-alert@check.service
```

Check: the first prints `alert sent to N recipient(s)` and both emails arrive (the second as "check failed on …");
`systemctl show twc-natasa -p OnFailure` names `twc-natasa-alert@twc-natasa.service.service`;
`systemctl show twc-natasa-deploy -p TimeoutStartUSec` gives `55min` (the deploy script's lock wait plus its whole gate need
it: under the old 40 minutes systemd killed a run on 2026-12-23); the next deploy's journal still ends with
`deployed <sha>` (or `already deployed <sha>`).

**The deploy's `OnFailure=`** (audit O-10; as root, after the release that brings it is deployed):

1. Stop the timer so no run starts while its script is replaced, and wait until `systemctl is-active twc-natasa-deploy`
   prints `inactive`: `systemctl stop twc-natasa-deploy.timer`. Then keep the unit and scripts as they are now:
   `ts=$(date -u +%Y%m%dT%H%M%SZ); cp /etc/systemd/system/twc-natasa-deploy.service /etc/systemd/system/twc-natasa-deploy.service.before-o10-$ts; cp /usr/local/sbin/twc-natasa-deploy /usr/local/sbin/twc-natasa-deploy.before-o10-$ts; cp /usr/local/sbin/twc-natasa-backup /usr/local/sbin/twc-natasa-backup.before-o10-$ts`
2. `cd /opt/twc-natasa && systemd-analyze verify deploy/twc-natasa/twc-natasa-deploy.service` (no output is good).
3. `install -m 755 deploy/twc-natasa/twc-natasa-deploy deploy/twc-natasa/twc-natasa-backup deploy/twc-natasa/twc-natasa-heartbeat /usr/local/sbin/`
4. `install -m 644 deploy/twc-natasa/twc-natasa-deploy.service /etc/systemd/system/ && systemctl daemon-reload && systemctl start twc-natasa-deploy.timer`
5. Check: `systemctl show twc-natasa-deploy -p OnFailure -p SuccessExitStatus` names
   `twc-natasa-alert@twc-natasa-deploy.service.service` and `3`; after the next timer run,
   `journalctl -u twc-natasa-deploy -n 5` ends with `already deployed <sha>` and the unit is not failed
   (`systemctl is-failed twc-natasa-deploy` prints `inactive`); `systemctl is-active twc-natasa-deploy.timer` prints
   `active`; `twc-natasa-drift` reports nothing for these files.

Undo: `systemctl stop twc-natasa-deploy.timer`, put the `.before-o10-$ts` copies back in place (`mv` each over the
installed file), `systemctl daemon-reload && systemctl start twc-natasa-deploy.timer`.
`twc-natasa-heartbeat` can stay: without `/etc/twc-natasa/heartbeats.env` it pings nothing.

**Heartbeats** (audit O-10, after P-7; the outside monitor's account). The deploy pings `DEPLOY_HEARTBEAT_URL` at the end
of every run that ends on its own (every 5 minutes, whether it deployed, had nothing to do or failed and emailed), and
the backup pings `BACKUP_HEARTBEAT_URL` only after a whole backup. A missing ping is what the monitor alerts on: a timer
that stopped, a run killed before its end, a night with no backup. `twc-natasa-heartbeat` reads the URLs as data from
`/etc/twc-natasa/heartbeats.env` (`heartbeats.env.example`), hands each to `curl` on stdin, and never fails the job: no
file or no line pings nothing.

1. In Better Stack, two heartbeats (set up 2026-12-07): `TWC deploy` (552024), every 300 s with a 3600 s grace (a deploy
   can hold the run for up to 55 minutes), and `TWC backup` (552025), every 86400 s with a 10800 s grace (it starts at
   04:15 UTC). Each URL carries its secret.
2. On the server, `/etc/twc-natasa/heartbeats.env` (`root:root`, 600) holds the two lines, `DEPLOY_HEARTBEAT_URL=https://…`
   and `BACKUP_HEARTBEAT_URL=https://…`, written with an editor, never `echo`ed on a command line (in place since
   2026-12-07). To make it anew: `install -m 600 -o root -g root /dev/null /etc/twc-natasa/heartbeats.env`, then edit it.
3. Check, after the install above: `twc-natasa-heartbeat deploy` prints nothing and `TWC deploy` shows a ping; within
   10 minutes it shows another from the timer. Don't run `twc-natasa-heartbeat backup` by hand: it would tell the monitor
   a backup ran. `TWC backup` shows its first ping after the next 04:15 UTC backup.

Undo: `rm /etc/twc-natasa/heartbeats.env` (nothing pings, nothing fails), then pause or delete the two heartbeats in the
monitor.

**Uptime monitors** (Better Stack, the owner's account; nothing on the VPS). They check from outside, through
Cloudflare like a visitor, so they also catch DNS, Cloudflare and Caddy failures. Cloudflare's own Health Checks need
the Pro plan and probe the origin, not the visitor's path. Both are open behind the PIN:

- 5355504 on `https://thewomenscollective.club/healthz`, which answers `200 ok` only when the app is up and its
  database opens.
- 5366539 on `https://thewomenscollective.club/status/mail`, keyword `ok` (it answers 503 `stuck` when mail is stuck).

Both watched `new.*` until the apex move (`docs/APEX-MOVE.md`, step 7 points them at the apex): `new.*` serves both
addresses in place for good, so a monitor left there stays green while the apex is down.

Check: both show Up in Better Stack, and a test alert reaches the owner's email. Reading a Down: a 503 `stuck` from
`/status/mail` is mail that is stuck (the `/status/mail` paragraph under "Environment"), and a 503 or no answer from `/healthz` is the app or its
database. A 403 while the site works in a browser is Cloudflare's bot protection challenging the monitor: a WAF skip
rule for that path is a Cloudflare change for the owner to make.

At launch (`docs/LAUNCH.md`), add a monitor on `https://thewomenscollective.club/`.

## Admins

Admins come from a list of addresses (owner's decision, 2026-12-15): `ADMIN_EMAILS` in `/etc/twc-natasa/app.env`,
comma-separated, never in the repo. An account on the list whose email is confirmed becomes an admin when the app
starts and, for an account made later, at its next sign-in (`src/server/admin-emails.ts`). Only a confirmed address
counts, so signing up with a listed address grants nothing until that inbox confirms it.

1. Add the address: `ADMIN_EMAILS=natasa@example.com, second@example.com`, then `sudo systemctl restart twc-natasa`.
2. She signs up (or signs in) with that address and confirms it.
3. She is an admin from that sign-in: her password opens the admin pages, as it opens a member's page ("Sign-in for admins", above).

An admin signing in lands on `/admin`, her one page: the club's dashboard, then her own profile, sign-in and settings.
`/account` leads there too. Every signed-in
page wears a solid "Admin" flag for her. Taking an address off
the list doesn't take the role away. To remove an admin, first take her address off `ADMIN_EMAILS` and restart (the
running app keeps the list it started with, and would give the role back at her next sign-in), then delete the role:
`sqlite3 /var/lib/twc-natasa/data/twc.db "delete from user_roles where role = 'admin' and user_id = (select id from \"user\" where lower(email) = 'her@example.com');"`

## CI

`.github/workflows/check.yml` runs on pull requests and on every push to `main` (each commit on `main` keeps its own
result); a branch is checked through its pull request only, so the main job, "typecheck, lint, test, build", runs once per
head. What GitHub requires on `main` is the `twc-check` status, which `twc-ship` gives a commit after the same steps
pass on the VPS (`docs/agents/deploy.md`), so this workflow is the second look, not the gate: Node from `.node-version` and bun 1.3.4 (Toolchain, above),
`bun install --frozen-lockfile`, then typecheck, build and the built-server suite. Lint runs beside it on two runners ("lint"), the unit suite on three ("unit tests"), and so do the browser specs, in four parts ("browser pass"). A second job, "eve
typecheck", installs `eve/` from `eve/bun.lock` and runs `bun run typecheck:eve`. Eve's prompt spec
(`eve/agent/generated/spec.json`) is checked against the component library it comes from by
`src/features/eve/genui/spec.test.ts`; after a component change, `WRITE_EVE_SPEC=1 bunx vitest run
src/features/eve/genui/spec.test.ts` rewrites it.
A third job,
"tests on a slow server", runs `bun run test:slow`, split over four runners, beside the required job (SYE-92): the unit suite with every faked
server function answering 60 ms late, so a test that only passes when the answer beats a fixed sleep or a synchronous
read fails on the pull request instead of at the server's deploy gate, whose test run is slow on CPUs it shares with
the live app. A fourth job,
"dependency audit", writes `bun audit` for the app and for `eve/` into the run's summary; it is a report: what it
finds never fails the run, and it is not a required check. The app's report leaves out the advisories recorded as not
reaching the server (SYE-40), so any advisory it shows is one not yet triaged; Eve's report leaves out nothing. The
recorded one, and why: GHSA-mrhx-c7xc-m3w5 (zod), for the two nested zod 3 copies that `src/app/zod.test.ts` lists,
with the shared copy held at the patched pin there. Every other package an advisory named is held at its patched version by
`src/app/advisories.test.ts`, which also keeps the workflow's list and this record the same. Dependabot (`.github/dependabot.yml`) opens one grouped update a month each for the app, `eve/` and
the workflow's actions, checked and reviewed like any other pull request (its alerts don't read `bun.lock`, which
is why the report is here). The app's update leaves out @ui-sdk, which stays on its exact pinned beta, and the majors
held until after launch, each with its reason in SYE-43; `src/app/ci-workflow.test.ts` keeps each held line above the
version installed, so a line goes once its update is taken.

The built-server suite (`bun run test:built`, `test-built/`) starts the build the way production runs it
(`node server.mjs`, `NODE_ENV=production`, a scratch `DATA_DIR`, random secrets) and checks over HTTP what the unit tests
cannot see: the middleware order, the security headers on pages, static files and refusals, the nonce on every inline
script, the refusal of a path the router would read differently, the PIN gate open and closed, the CSRF check, a public server function at its fixed id, a sign-up into a
freshly migrated database, and `/media`. It runs after the build, so it is not part of `bun run test` and the server's
deploy does not run it. A defect the audit found and a later task fixes is written as an expected failure (`it.fails`);
the fix turns it into a plain test.

The browser pass (`bun run test:browser`, `e2e/browser-pass.spec.ts`, audit O-16) starts the same build, against a
stand-in Cal API (`e2e/fake-cal.ts`: two events on one evening three days ahead, nothing fetched from anywhere else; the month view opens on their month), and opens it in headless
Chrome: the home page, `/join`, the events' month view and signing in on `/auth` to `/account`, with an account made
in the scratch database. Each page fails on a console error, an uncaught error, a failed request or a Content Security
Policy violation, and a self-check proves the watch sees a blocked inline script. It also holds the computed-style
checks the stylesheet tests can't make: the month grid's chip is 11px, one line (A-45), and the page's
`scroll-padding-top` is the sticky header's height, full and compact (A-46). The server's APP_URL stays
`https://built.test`, as production requires https, so the sign-in call is replayed from the test with that Origin.
It runs last in `bun run check` and in CI jobs of its own, never in the server's deploy, which has no browser.

The member flows (`e2e/member-flows.spec.ts`, SYE-85) run in the same step on their own build and stand-in Cal, with the
demo community seeded into the scratch database by the preview's own seed (`src/server/demo-seed.ts`, given a one-pixel
photo pool instead of its downloads, `e2e/demo-world.ts`). The first test is the after-deploy live check's member walk
(`memberSteps` in `scripts/live-check.ts`), so every build proves that script too; the rest walk what members do: a
Lexicon answer picked for her card shows on its back and on her profile; another member turns her card, opens each tab,
shares it, introduces her and leaves a Guestbook note she approves; a market listing added, seen on her profile and
removed; an article written, published and read on her profile and in the feed; a weekly question an admin sets, she
answers and another member sees; Bring a guest on a Coffee Connection (the stand-in Cal's third event), read the way the
live check reads it: nothing while the guest waiver is unwritten, the form once it is written, never sent; the guest
tier's locked directory and composer; and a visitor's 404 on a member's page
that signs her in and back to it. Each waits on what the page reads or says, never on time, and the whole file takes
under a minute. An admin's role and a member's tier are set in the database, as their own steps would.

The admin flows (`e2e/admin-flows.spec.ts`, SYE-91) run in the same step on the same world, with the stand-in Cal
keeping the events an admin creates and changes for the run: an admin signs in with her password alone and reaches the admin pages;
an application approved and given a tier, another declined through the email dialog and the decline undone; a contact
message read and archived in the Inbox; a member's neighborhood and tier changed in People, a review link made and the
members' CSV downloaded; an event created and its "Who it's for" set to members, guests and ticketed with both prices
and paid at the door, each shown on its public page; a form created, opened, answered by a visitor and its answer seen
and downloaded; a Monday Highlights pick; and the Activity rows those writes leave. Each waits on a role, a status or
the address, never on time.

The payment chain (`e2e/payments.spec.ts`, SYE-98) runs in the same step on its own world with payments on: the stand-in
Stripe (`e2e/fake-stripe.ts`, its one-button Checkout pages and its `bill`/`retry` for a trial's end, a renewal and Smart
Retries) posts its signed events to the server's webhook. Because `src/server/secret.ts` refuses a stand-in's address and
a test key in production, that world's server runs with `NODE_ENV=development` (emails printed, not sent); everything
else is the build. It walks an application for Member yearly with step 5's card, the admin's approval, the first
payment and the billing page's standing, price and dates; the founding free year; cancel, keep and
cancel again; upgrades to Business with a card that pays and one that fails then pays
on the retry; a failed renewal and its recovery; the admin's refund, Code of Conduct cancel and Business month with
their Activity rows; and a member's and a visitor's tickets, seated, then refunded when the event is cancelled.
