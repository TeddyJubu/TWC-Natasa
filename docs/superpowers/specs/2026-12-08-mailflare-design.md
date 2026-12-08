# Mailflare: club mail on Cloudflare, linked to the admin panel — design

Date: 2026-12-08. Status: **accepted** by the Captain with every §13 default (TWCN-17). The site's side is built behind
three off-by-default settings, with the outbox's Reply-To as migration 0066; the deploy and cutover are
[docs/MAILFLARE-SETUP.md](../../MAILFLARE-SETUP.md), run only with the owner's word. Nothing on the club's Cloudflare
account has been changed: every fact below about the account was read with GET requests and `dig`.

The owner's ask (2026-12-08): "integrate https://github.com/hieunc229/mailflare for our email system which will be
linked with the admin panel. mailflare can be deployed on cloudflare."

## Intent

The club's own addresses (info@, support@) become mailboxes the club owns on its Cloudflare account instead of
forwards into one person's Gmail, and the admins can read and answer that mail from /admin without sharing a
password. The site's own mail (sign-in links, alerts, welcomes, event changes) keeps working exactly as today, and
nothing the site does depends on Mailflare being up.

**Done when**

- A Mailflare instance runs on the club's Cloudflare account as its own Worker with its own D1 database and R2 bucket,
  holding info@ and support@ (support@ first, as the pilot).
- With the Mailflare settings set, /admin has a **Mail** section under Inbox: pick a mailbox, see its newest mail,
  search it, open one message as plain text, reply to it, or open it in Mailflare. A contact or partnership message
  in the Inbox gets **Reply by email**, which answers her from the club's mailbox.
- With the settings unset (the default), the site behaves exactly as today: no Mail section (`/admin/mail` is a 404),
  no reply button, no request to Mailflare, the same sends.
- Every Mailflare call is a server function behind `requireAdmin`, with the key only in the server's environment.
- The runbook (`docs/MAILFLARE-SETUP.md`) lets the Captain deploy it, connect the domain, cut over and undo, with the
  owner's word, without the builder touching the account.

## 1. Mail today (measured 2026-12-08)

DNS (`dig`) and the Cloudflare API (GETs on zone `thewomenscollective.club`, account `416feb67…`):

| Record | Value today |
| --- | --- |
| MX | `route1/2/3.mx.cloudflare.net` (Cloudflare Email Routing) |
| SPF (apex TXT) | `v=spf1 include:_spf.mx.cloudflare.net ~all` |
| DMARC | `v=DMARC1; p=none; rua=mailto:dmarc-reports@thewomenscollective.club;` |
| DKIM | `cf2024-1._domainkey` (Email Routing) and `cf-bounce._domainkey` (Email Sending) |
| Sending domain | Email Sending on the apex since 2026-09-20, return path `cf-bounce.thewomenscollective.club` (MX + SPF there), `drop_suppressed_recipients: false` |
| Sending account | quota 1,000 a day (19 used today), `recipient_mode: arbitrary` (so the account is on Workers Paid), reputation healthy |
| Email Routing rules | `info@` → forward to a gmail.com address; `hello@` → forward to a gmail.com address; `dmarc-reports@` → forward to a gmail.com address; catch-all **off** (drop) |

The server's mail settings (names only, from `/etc/twc-natasa/app.env`): `CF_EMAIL_ACCOUNT_ID`, `CF_EMAIL_API_TOKEN`,
`EMAIL_FROM`, `APP_URL`, `ADMIN_ALERT_TO`. No SMTP, Resend or SES setting exists.

| Flow | Who carries it today |
| --- | --- |
| Mail **to** info@, hello@, dmarc-reports@ | Cloudflare Email Routing, forwarded to Gmail |
| Mail **to** support@ | **Nobody.** There is no rule and the catch-all is off, so Cloudflare refuses it. (Natasa's site account was moved to support@ on 2026-12-07, so her password-reset and verification mails cannot arrive, and each attempt is a hard bounce on the club's sending account.) |
| The site's sign-in mail (verify, reset; `auth.server.ts` calls `sendEmail()` directly) | Cloudflare Email Sending REST API, from `EMAIL_FROM` (default info@) |
| Every other site mail (admin alerts via `notifyAdmins()`, confirmations, welcome/decline, event changes; all outbox rows) | the outbox worker → `sendEmail()` → Cloudflare Email Sending |
| Contact and partnership messages | stored in `inbox_messages` and shown in /admin Inbox; an alert goes to `ADMIN_ALERT_TO` (or every admin) |
| A human answering info@ | from Gmail (the account still has a token named "TWC Gmail SMTP - info", which suggests Gmail "send as info@" through Cloudflare; **not verified**) |
| Newsletter | Beehiiv, its own sending; untouched by this design |

### Already on the club's Cloudflare account

A Mailflare instance **already exists** on this same account: Worker `mailflare` (created and last deployed 2026-08-29),
custom domain `mailflare.teddyjubu.dev`, D1 `mailflare`, R2 `mailflare-raw`, queues `mailflare-inbound` and
`mailflare-outbound`, secrets for its own GitHub update button. It is **in use**: the `teddyjubu.dev` zone routes one
address to it. A second, renamed instance (`triplelabs-mail`, its own R2 bucket and three queues) is there too, which
shows the rename works on this account. The club zone routes nothing to either.

## 2. What Mailflare is, the parts that matter here

Read from the repository at `12ab561` (version 0.5.7, AGPL-3.0, one maintainer, no release tags). It is treated as
untrusted input: read, never run, never vendored here.

- A Next.js app on one Worker (`fetch`, `email`, `queue` and cron handlers), D1 for data, R2 for raw mail and
  attachments, queues for inbound/outbound/assistant, a Durable Object for live updates, Workers AI for the optional
  assistant. Receives through Email Routing (one routing rule per mailbox, pointing at the Worker); sends through the
  Worker's `send_email` binding (Cloudflare Email Sending), Resend or SES.
- Its runtime token `CF_TOKEN` lets it change the zone itself: connecting a domain enables Email Routing and writes
  MX/SPF/DKIM/DMARC; creating a mailbox adds that address's routing rule; **removing a domain in Mailflare deletes its
  routing rules and MX and can disable Email Routing and delete the sending subdomain** (the one the site sends
  through). So the undo below never uses Mailflare's domain removal.
- The Worker name, its self-service binding and `CF_EMAIL_WORKER_NAME` must agree; the README's "keep the name
  mailflare" is about that, and a renamed instance sets all three (as `triplelabs-mail` does).
- API (Bearer key): `GET /api/v1/messages` (key scope `read`; `mailboxId`, `q` in its search syntax, `limit` ≤ 100;
  returns whole message rows, text and HTML bodies included) and `POST /api/v1/send` (scope `send`; `mailboxId`,
  `from`, `to`, `subject`, `text`, `inReplyTo`, `references`, `threadId`; answers `{ messageId }` once
  queued, 422 for a suppressed recipient). A key can be limited to chosen mailboxes. There is no single-message GET
  in `/api/v1`; JMAP has one. **Every key is deleted** when that account's password or two-step sign-in changes.
- Its pages send `frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`: it cannot be framed by /admin without
  changing Mailflare, so there is **no iframe**.
- Licences (Paymug, mailflare.co/pricing, Nov 2026): **Community, $0**: one account, any number of its own
  (personal) mailboxes, no forwarding. **Pro, $29 once**: more accounts up to a seat limit, branding, forwarding.
  **Team, $249 once**: unlimited accounts and shared mailboxes (several logins on one inbox). Enforced in code
  (`getLicenseEntitlements`).

## 3. What moves and what stays

| | Today | Proposed |
| --- | --- | --- |
| support@ inbound | refused | **Mailflare mailbox** (pilot, first) |
| info@ inbound | Email Routing → Gmail | **Mailflare mailbox** (after the pilot) |
| hello@ inbound | → Gmail | stays a forward until the owner says otherwise; can become an alias of info@ later |
| dmarc-reports@ | → Gmail | stays a forward (Mailflare can parse DMARC reports; not needed now) |
| Admins answering club mail | Gmail, one person | /admin **Mail** (every admin), or Mailflare's own UI (the one club account) |
| Replies to contact/partnership messages | by hand from Gmail | **Reply by email** on the Inbox row, sent through Mailflare from info@ |
| Contact/partnership storage | `inbox_messages` | unchanged (still the record; Mailflare holds the reply thread) |
| Site sign-in mail (verify, reset) | Cloudflare Email Sending | **unchanged, never through Mailflare** (see §6) |
| Site outbox mail | Cloudflare Email Sending | **unchanged** by default; an optional Mailflare path is an owner decision (§6) |
| Admin alerts' destination | `ADMIN_ALERT_TO` | unchanged; if it is info@, alerts now land in the Mailflare info@ mailbox |
| Newsletter | Beehiiv | unchanged |

**One Community account, two personal mailboxes.** The club gets one Mailflare account (the club's, with a passkey
and two-step sign-in; Natasa or the owner holds it) owning info@ and support@. Every other admin reads and answers
through /admin, which needs no Mailflare login. That is why no licence is needed. If several people must log in to
Mailflare's own UI, that is the Team licence ($249 once) — an owner decision.

**Its own instance, not the existing one.** I recommend a new Worker `twc-mail` with D1 `twc-mail`, R2
`twc-mail-raw`, queues `twc-mail-inbound|outbound|agent` (+ `-inbound-dlq`), `CF_EMAIL_WORKER_NAME=twc-mail`, at
`mail.thewomenscollective.club`. Reasons: the existing `mailflare` holds the owner's own teddyjubu.dev mail and is
three months behind; the club's member mail should sit in a database that can be backed up, handed over or deleted
on its own; its runtime token can be limited to the club zone only. The rename is a change to `wrangler.jsonc`
only (names and bindings), kept in a private-to-the-club fork (see §8 for what AGPL asks of that).

## 4. The admin panel's side

All of it is server functions (`src/features/mail/fns.ts` → `mail.server.ts` through `serve()`), each starting with
`requireAdmin`. The browser never talks to Mailflare: no new body-taking route, no `API_ROUTES` or `CSRF_EXEMPT`
change, **no CSP change** (the "Open in Mailflare" links are plain navigations, which the CSP does not govern). No
migration: nothing from Mailflare is stored in `twc.db` except `audit_log` rows of ids.

**Settings** (server env, `src/server/config.ts`; all unset = off):

| Name | What |
| --- | --- |
| `MAILFLARE_URL` | Mailflare's https origin, e.g. `https://mail.thewomenscollective.club`. Unset = the whole feature is off. |
| `MAILFLARE_API_KEY` | A key of the club account with scopes `read` and `send` only, limited to the club mailboxes. Secret; server env only. |
| `MAILFLARE_MAILBOXES` | `info@thewomenscollective.club=<mailbox id>,support@…=<mailbox id>`; the first is the default From for replies. Ids are not secrets. |

The feature is on only when all three parse (https URL, a key, at least one well-formed pair); a partial set is off
and logs one line at start (names only). `mailflare.server.ts` is the one client: 10 s timeout per call like
`SEND_TIMEOUT_MS`, `redirect: "error"`, the key only in the Authorization header, and Mailflare's answers parsed with
zod into the few fields the panel shows. Its failures reach the browser only as `publicError`s:
`502 MAIL_UNAVAILABLE` ("Mailflare didn't answer. Try again in a minute.") for a timeout, network error or 5xx;
`502 MAIL_KEY_REFUSED` for its 401 ("Mailflare refused the site's key. A new one is needed: see
docs/MAILFLARE-SETUP.md."); `422 SUPPRESSED` for its suppressed-recipient answer; never Mailflare's own text.

**/admin/mail** (a new `AdminSection` `mail` in the Inbox area of `shell-nav.ts`, listed and routable only when on;
the admin counts query carries a `mail: boolean`):

- **List** (`listMail({ mailbox, q? })`): the mailbox picker (the configured addresses), the page's search box sent as
  Mailflare's `q` (≤ 200 characters), the 50 newest: from, subject, snippet, date, in/out, unread. Trash and
  Mailflare's spam verdict are left out (a "Show spam" toggle includes spam). Only the shown fields cross to the
  browser: never the HTML body, raw keys, spam signals.
- **Open** (`openMail({ mailbox, id })`): the plain-text body (cut at 100,000 characters), From, To, Cc, date, subject,
  drawn as text (React escapes it; nothing is linkified, no remote image loads). A message with no text part shows
  "This message has no plain-text version" and the Mailflare link. Because `/api/v1` has no single-message GET,
  `openMail` reads the mailbox's newest 100 and finds the id; an older message is found through search. The local
  spike tries JMAP `Email/get` with a `jmap`-scoped key; if it works, open (and mark read) use it instead and the key
  gains `jmap`.
- **Reply** (`replyMail({ mailbox, id, text })`): text 1–10,000 characters. The server reads the original again and
  builds everything else from it — To = its Reply-To or From, "Re: " + subject (once), `inReplyTo`, `references`,
  `threadId`, From = the mailbox it is in — so the browser chooses only the words. One `audit_log` row
  `mail.replied` (mailbox id, message id; never an address or the text). The draft is guarded by
  `useUnsavedGuard`.
- **Open in Mailflare**: `${MAILFLARE_URL}/inbox/<id>` (or `/sent/<id>`), new tab, `rel="noopener noreferrer"`.
- Load failures use `LoadFailedPage`-style "Try again"; nothing else on /admin waits on Mailflare.

**Reply by email on the Inbox** (`replyToInboxMessage({ id, text, mailbox? })`): on each contact or partnership row
when on. The composer starts "Hi <firstName>," and quotes her message below the reply; the server takes To from
`inbox_messages.email` (never from the browser), subject "Re: Your message to The Women's Collective" (partnership:
"Re: Your partnership inquiry"), sends through Mailflare from the chosen mailbox (default the first), and then writes
one `audit_log` row `inbox.replied` (message id, kind, mailbox id); the send has already happened, so a failed write
there is logged, not undone. The row then says "Replied <date> by <admin>" (read from
`audit_log` by subject). Her answer comes back to info@, i.e. to Mailflare and /admin/mail. Replying does not archive.

**Alerts get a Reply-To** (when on; decision 8): a contact or partnership alert carries `reply_to` = the sender's address
(already validated by the form's check module), so answering the alert from Mailflare or Gmail reaches her, not the
site. `Email` gains an optional `replyTo`; the outbox row stores it (a column → **migration 09NN**, number from the
Captain); with the feature off no row carries it.

**Webhooks: none.** Mailflare can call out on new mail, but that needs a new public body-taking route and a fourth
CSRF exemption (an owner decision per AGENTS.md) for a notification /admin does not need: the page reads on open.

## 5. Auth between the two

- One direction only: the site's server calls Mailflare with `MAILFLARE_API_KEY`. Mailflare never calls the site.
- The key is a personal key of the club account, scopes `read` + `send` (+ `jmap` only if the spike needs it),
  mailboxes limited to info@ and support@. It cannot administer domains, accounts or storage (those are separate
  admin keys, never created for the site).
- Server-only: read in `src/server/config.ts` / `*.server.ts`, never logged, never in a `VITE_` value, never in the repo;
  `secrets.test.ts` already enforces the last two.
- Every function `requireAdmin`; `policy.test.ts` gains them. A non-admin gets the usual 403 before any Mailflare call.
- Rotation: Mailflare deletes all of the account's keys on a password or two-step change. The runbook says so, the
  panel names the cause on `MAIL_KEY_REFUSED`, and Better Stack gets no new monitor for it (the admin sees it).
- Mailflare's own UI is protected by its own sign-in (passkey + TOTP for the club account). Optional hardening, owner's
  call: Cloudflare Access (free up to 50 users) in front of `mail.thewomenscollective.club` with a bypass for
  `/api/v1/*` from the VPS's address.

## 6. Outbound site mail: keep it direct

Recommendation: `sendEmail()` keeps sending through Cloudflare Email Sending directly, with or without Mailflare.

- Mailflare sends through **the same** Cloudflare Email Sending (same domain, same DKIM, same quota). Routing the
  site's mail through it adds a hop and a new way to fail, and gains no deliverability.
- Mailflare keeps a copy of everything it sends in D1 (the mailbox's Sent). For the sign-in mails that copy holds a live
  password-reset or verification link, readable by anyone with that mailbox. Those never go through Mailflare.
- The outbox already records every send, its retries and its failure, and `/status/mail` watches it.

If the owner still wants a Sent copy of the site's announcements (welcomes, event changes) in Mailflare, the option is
`MAIL_TRANSPORT=mailflare` (off by default): outbox rows only, never the auth mails; Mailflare first, and on a timeout,
network error or 5xx the **same attempt** falls back to the direct Cloudflare send, so nothing waits on Mailflare (the
price is a possible duplicate when Mailflare accepted but did not answer in time — the outbox is at-least-once
already); a 4xx (refused, suppressed) is recorded like today's failures. I would not build it now.

## 7. Cloudflare and DNS: what changes, in what order, and the undo

The Captain runs every step with the owner's word; the builder changes nothing. Full commands in
`docs/MAILFLARE-SETUP.md`.

**Created (new, touching nothing that exists):** D1 `twc-mail` (location hint `enam`, the members are in New York),
R2 `twc-mail-raw` (location `enam`), queues `twc-mail-inbound`, `-outbound`, `-agent`, `-inbound-dlq`; Worker
`twc-mail`; its secrets.

**DNS / zone changes, each listed:**

| Change | When | Undo |
| --- | --- | --- |
| Worker custom domain `mail.thewomenscollective.club` → `twc-mail` (Cloudflare adds the proxied record itself) | deploy | delete the custom domain |
| Connect the domain in Mailflare: MX, SPF, Email Routing and the sending subdomain **already exist and match**, so setup should report them present and write nothing; DMARC exists. The runbook checks each with `dig` before and after; any record Mailflare wants to *replace* is a stop. | setup | restore from the before-snapshot |
| Routing rule `support@` → Worker `twc-mail` (Mailflare creates it with the mailbox) | pilot | disable the rule |
| Routing rule `info@` → Worker `twc-mail` (Mailflare creates it), then **disable** the existing `info@` → Gmail forward | cutover | re-enable the forward, disable the Worker rule |
| (Later, owner's call) DMARC `p=none` → `p=quarantine` | after 4 clean weeks | set back to `p=none` |

**Order:**
1. Snapshot: `dig` MX/TXT/DMARC/DKIM, the routing rules and the sending subdomain, saved to the handoff.
2. Create the resources; deploy `twc-mail` from a pinned commit of the club's fork; set `CF_TOKEN` (zone-limited).
3. `/setup`: create the club account (passkey + TOTP); connect `thewomenscollective.club` with receiving and sending
   = Cloudflare and **replace MX = no**; check the snapshot again (must be identical apart from new rules).
4. Pilot: create the support@ mailbox; send to it from outside and from the site; reply from Mailflare; check
   SPF/DKIM/DMARC pass in the received headers at Gmail. Make the site key; set the three settings on the server;
   restart; check /admin/mail on support@.
5. Cutover: create the info@ mailbox, then disable the info@ → Gmail forward. Send a test; check it lands in
   Mailflare, not Gmail. Check `/status/mail` is `ok` and a sign-up mail still arrives.
6. A week later, the owner decides about hello@ and DMARC.

**Undo** (any step): re-enable the info@ → Gmail forward and disable the Worker rules (mail flows exactly as today,
within a minute); unset `MAILFLARE_URL` and restart (the site is exactly as today). **Never** remove the domain inside
Mailflare: its clean-up deletes MX and the sending subdomain the site sends through. Mail received meanwhile stays in
Mailflare and can be exported (.mbox) or read there.

**Rule priority is not verified.** Mailflare adds a second literal rule for an address that already has a forward.
The runbook therefore disables the old forward explicitly and tests, instead of relying on which rule wins.

## 8. Deliverability and cost

- Both the site and Mailflare send through Cloudflare Email Sending as `@thewomenscollective.club`: DKIM
  `d=thewomenscollective.club` (selector `cf-bounce`), envelope `cf-bounce.thewomenscollective.club` (SPF passes and aligns
  relaxed). DMARC aligns on both. Nothing new to publish.
- Before DMARC can go to `quarantine`, every sender of the domain must be known: Gmail "send as info@" (if it sends
  through Gmail's own servers it fails alignment) and Beehiiv (if it sends as the domain). The DMARC reports to
  dmarc-reports@ answer that; Mailflare can read them (`docs/dmarc-reports.md`).
- Inbound spam: Mailflare scores mail itself and sends DMARC failures to Spam.
- Cost: Workers Paid is already on (the sending account sends to any recipient). Email Sending: 3,000 a month included
  per account, then $0.35 per 1,000, and the 1,000-a-day quota — **shared** by the site and Mailflare. Mailflare's own
  Workers/D1/R2/Queues/Durable Object use at club volume sits inside Workers Paid's included amounts (expected $0
  extra; not measured). Licence: $0 (Community). Optional: Pro $29 once (needed to keep forwarding a copy to Gmail
  from Mailflare), Team $249 once (several Mailflare logins on one inbox).

## 9. AGPL-3.0

- The site talks to Mailflare over HTTP with a key: two separate programs. TWC-Natasa is not a derivative work and
  its licence is unaffected; nothing from Mailflare is copied into this repository (and none may be).
- Running it **unmodified**: no obligation beyond keeping its notices; the club owes nobody source.
- Running it **modified** (the rename in `wrangler.jsonc` is the only change proposed): AGPL §13 asks that everyone
  who uses it over the network (the club's account holders, i.e. the club) can get the modified source. Keeping the
  fork on GitHub (public, or shared with those users) with the change as one commit meets it; the fork must not
  contain the account's ids or secrets (the deploy fills them in).
- Removing the licence checks would be allowed by the AGPL but takes the maintainer's paid tier; I recommend paying for
  Team if shared logins are wanted.
- Mailflare is pre-1.0 with one maintainer: pin a commit, upgrade deliberately (the runbook's upgrade step), and keep
  the site's use to the two endpoints so a change upstream breaks one file.

## 10. Privacy

- Club mail (members' and applicants' messages, replies, attachments) is stored in D1 and R2 **on the club's own
  Cloudflare account**, in Eastern North America by location hint. Cloudflare is already the club's DNS, mail router
  and sender, and stores the site's backups in R2; this adds message content at rest there. The privacy policy (still
  with the attorney) should say the club keeps its email correspondence with Cloudflare.
- The assistant and auto-drafting (Workers AI) stay **off**: member mail is not sent to a model. MCP stays off.
- Deleting a member's site account (`erase-person`) does not touch her mail in Mailflare. A deletion request that
  covers correspondence is a manual step in Mailflare (search her address, delete, empty Trash); the runbook lists it.
- The site stores no mail content: the panel reads through and keeps nothing; `audit_log` rows hold ids only.
- Mailflare keeps its own audit log and backups (to its R2 bucket); the runbook sets its backup schedule to daily.

## 11. When Mailflare is down

| What | Effect |
| --- | --- |
| Site's own mail | none: `sendEmail()` does not call Mailflare |
| Contact/partnership forms | none: stored in `inbox_messages`, alerts sent as today |
| /admin/mail | "Mailflare didn't answer. Try again"; the rest of /admin unaffected |
| Reply by email | refused with the same sentence; her message stays in the Inbox; nothing is half-sent |
| Inbound mail to info@/support@ | Mailflare stores the raw message in R2 and queues it; processing retries (12 times, ~1 h). If the Worker itself fails at receipt, Cloudflare refuses the message and the sender gets a bounce. The undo (re-enable the Gmail forward) is one click. |
| Health | a Better Stack keyword monitor on Mailflare's sign-in page (runbook), alerting the owner |

## 12. Tests (with the build)

- `mailflare.server.test.ts`: off when any setting is missing or malformed; request shape (URL, Bearer, mailboxId,
  limit, no redirect follow); timeout; 401/5xx/422/network mapped to the fixed codes; the key never in a log line or
  an error; only the allowed fields leave the parser (no HTML body).
- `mail.server.test.ts`: `requireAdmin` on every function; a mailbox not in `MAILFLARE_MAILBOXES` refused; reply
  takes To/subject/threading from the original, never the input; `audit_log` rows hold ids only; Inbox reply reads
  To from `inbox_messages`.
- Route/panel tests: with the feature off `/admin/mail` is a 404, the Inbox shows no Reply, and no fetch is made;
  with it on, the section lists, opens, replies, and shows the failure states.
- `policy.test.ts`, `activity.test.ts` (sentences for `mail.replied`, `inbox.replied`), `agents-md.test.ts` as
  the docs change. A fake Mailflare in tests; no test reaches the real one.

## 13. Decisions for the owner (the default is what gets built)

1. **A new `twc-mail` instance, or the existing `mailflare`?** Default: new (§3).
2. **Who holds the one Mailflare account?** Default: Natasa (with a passkey), the owner as the account's recovery.
3. **Licence.** Default: Community ($0); admins answer through /admin. Team ($249 once) only if several people must log
   in to Mailflare itself.
4. **Does info@ still reach Gmail after the cutover?** Default: no (Mailflare is the inbox). A copy to Gmail needs
   Mailflare's forwarding, which is Pro ($29 once): Email Routing delivers each message by one rule.
5. **Site mail through Mailflare (§6)?** Default: no.
6. **hello@**: keep forwarding (default) or fold into info@.
7. **Support@ now**: Natasa's site sign-in address has no mailbox today. Default: the pilot fixes it (support@ is the
   first Mailflare mailbox); until then, add an Email Routing forward for support@ if she needs a reset mail.
8. **Reply-To on contact and partnership alerts (§4)?** Default: yes, which needs one migration (an outbox column);
   number from the Captain.

## 14. What the Captain must get from the owner

- **Deploy token** (Wrangler, `CLOUDFLARE_API_TOKEN`), account `416feb67…` only: Workers Scripts Edit, D1 Edit,
  Workers R2 Storage Edit, Queues Edit, Account Settings Read; zone `thewomenscollective.club`: Workers Routes Edit
  (for the custom domain). Can be revoked after the deploy.
- **Runtime `CF_TOKEN`** (a Worker secret), zone `thewomenscollective.club` only: Zone Read, DNS Edit, Zone Settings
  Edit, Email Routing Rules Edit; account: Email Sending Edit. After setup, the runbook narrows DNS Edit to DNS Read
  (mailboxes need only Email Routing Rules Edit) — that narrowing is unverified against Mailflare and is tested first.
- **Plan:** none new — Workers Paid is already active. No licence by default.
- His word on each §13 decision, on the deploy, and on the cutover day.

## Not verified

A local spike (Mailflare's dev server at the pinned commit, Community licence, a fake domain, never deployed)
settled the API claims: an API key limited to two personal mailboxes with scopes read, send and jmap lists a
mailbox's messages, replies with the thread kept (`POST /api/v1/send`), and reads and marks read through JMAP
`Email/get` and `Email/set`; a bad key is a 401, a From outside the key's mailboxes a 403. Making a key asks for a
step-up with the action `app_password.create`. Sending fails until the domain has sending on, and inbound mail is
refused while the domain is still pending. Cloudflare's docs settle the routing question: when two rules name one
address, only the first listed acts, so the pilot disables the support@ forward (rule `6c1d1338…`) instead of
adding a second rule beside it. Mailflare's code shows that connecting a domain also points the zone's catch-all at
its Worker (the runbook sets it back) and that removing a domain deletes the MX records and the sending subdomain
(the runbook forbids it).

Still not verified: that the domain connect writes nothing when MX/SPF/sending already exist (the runbook diffs the
DNS after it); that Mailflare works with `CF_TOKEN` narrowed to DNS Read (runbook step 10 checks it); the values of
`EMAIL_FROM` and `ADMIN_ALERT_TO` (only names were read); how Gmail sends as info@.
