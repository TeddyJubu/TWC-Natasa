# Admin Mail on Nataša's Gmail — design

Date: 2026-12-08. Status: **accepted** by the Captain (TWCN-17) and built behind off-by-default settings. Replaces the
Mailflare design ([2026-12-08-mailflare-design.md](2026-12-08-mailflare-design.md), superseded). Nothing on Google,
Cloudflare or the server has been changed; the owner's setup is [docs/GMAIL-MAIL-SETUP.md](../../GMAIL-MAIL-SETUP.md).

The Captain's picks (§13): the Gmail API with `gmail.modify`; the token encrypted in the database with **Connect Gmail**
on /admin; `audit_log`; a 180-day backfill; migration 0066. Replies go out through the site's sender with a Sent copy
inserted (Google's notice, Gmail Help answer 17101213, read by the Captain). His two additions, both built and tested:
the GET callback route refuses a wrong or reused state and a session other than the admin who started it; and when the
Sent-copy insert fails after the mail went out, the reply still counts as sent, is never resent, and the admin is told
the copy is missing. §12 stays open for the real account; the Captain takes item 1 and the Google Cloud project to the
owner.

The owner's correction (2026-12-08, 12:30Z): "Natasha already uses her Gmail; he wants the same thing synced on the
website, so Mailflare won't be the right fit."

## Intent

Gmail stays the club's mailbox and the source of truth. /admin gets a **Mail** section that shows the club's mail from
that Gmail and stays in step with it: what an admin reads, answers, archives or marks read on the site shows the same
way in Gmail, and what Nataša does in Gmail shows on the site within a minute. Cloudflare Email Routing stays as it is
(info@, hello@, support@ forward to that Gmail).

**Done when**

- With the settings unset (the default), the site is exactly today's: no Mail tab (`/admin/mail` a 404), no job, no
  request to Google, no new cookie, no CSP change.
- With them set and Nataša connected once: /admin → Inbox → **Mail** lists the club's mail (newest first, unread
  marked), searches it, opens one as plain text with its attachments, replies in the same thread, archives, moves back
  to the inbox, marks read or unread; each change is in her Gmail at once, and hers are on the site within a minute.
- Only mail to or from a club address ever reaches the site: a test proves a personal message never comes back from the
  list, a search, an open or an attachment download.
- A contact or partnership message keeps `inbox_messages`; its **Reply by email** sends through the same path and lands
  in her Gmail's Sent.

## 1. The finding that shapes the reply path: Gmail's "Send as" for info@ ends in January 2027

Today Nataša most likely answers as info@ through Gmail's **Send mail as**, with an outside SMTP server (a Cloudflare
API token named "TWC Gmail SMTP - info" exists on the club's account, which fits Cloudflare's SMTP endpoint
`smtp.mx.cloudflare.net:465`, user `api_token`). That is read from a token's name only; **to verify** (§12).

Google's notice (Gmail Help, answer 17101213, and the banner on answer 22370): **starting January 2027, Gmail removes
"Send as" for third-party addresses** on the web and in the apps; "prior to January 2027, we will restrict new
configurations". thewomenscollective.club is a third-party address to Gmail (not a Google-hosted alias). So:

- From January 2027, Nataša can no longer answer as info@ from Gmail itself. The owner should know this now; it is
  outside this task, and the site's Mail section becomes the place to answer as the club.
- The site must not send through Gmail's Send-as either (the Gmail API's `messages.send` with an alias stops with it).

**So the site sends the way it already sends its own mail**, through Cloudflare Email Sending (the REST call in
`src/server/email.ts`, `EMAIL_FROM` = info@, DKIM for the domain already in place), with `In-Reply-To` and
`References` (both on Cloudflare's header allowlist), and then **puts a copy into Nataša's Gmail** with the Gmail API's
`messages.insert` (label `SENT`, the original's `threadId`). The reply is in her Sent and in the conversation in Gmail,
exactly where her own reply would be, and it keeps working after January 2027.

## 2. Gmail API with OAuth (recommended) or IMAP with an app password

| | (a) Gmail API, OAuth | (b) IMAP + SMTP, app password |
| --- | --- | --- |
| Credential | a refresh token for one scope, revocable alone in her Google account | an app password: her whole mailbox (IMAP has no scopes), needs 2-Step Verification |
| Scope | `https://www.googleapis.com/auth/gmail.modify` only: read, labels (read/unread, archive), `messages.insert`, `history.list`. No `gmail.send` (sending is Cloudflare's, §1), no settings, no delete | everything IMAP reaches, including permanent delete |
| Google's review | `gmail.modify` is a **restricted** scope. A gmail.com account means an External app. Google's "personal use" exception (fewer than 100 users, all known to the developer) needs no verification and no CASA assessment; Nataša clicks through the "Google hasn't verified this app" screen once | none |
| Token life | publishing status **In production** (unverified): the token lasts until revoked, her password changes (Gmail scopes) or six months unused. **Testing** status is ruled out: test users' grants, refresh token included, expire seven days after consent | until the app password is revoked or the password changes |
| Sync | `history.list` from the last `historyId`: one cheap call a minute that returns only what changed (added, deleted, labels added or removed). Push (`users.watch` + Pub/Sub) would need a Google Cloud topic and a public, unauthenticated-by-cookie webhook on the site (a CSRF-exempt route: a decision with a test) for a gain of under a minute: not proposed | IDLE needs a long-lived connection per folder; polling `CONDSTORE`/`X-GM-*` extensions works but is more code |
| Code | plain `fetch` to `gmail.googleapis.com`, zod on the answers, like every other client here | a new IMAP library and MIME parser in the server's dependencies |
| Filing | Gmail's own ids and labels, `threadId` for threading | `X-GM-THRID`, `X-GM-LABELS` |

**Recommendation: (a), the Gmail API with `gmail.modify`.** It is the narrower credential (one scope, no delete, no
send), Google's supported way, revocable on its own, and needs no new dependency. Its one cost, the unverified-app
screen and the six-monthly "still used" rule, is met by a site that polls every minute.

### Connecting, once, by Nataša; and disconnecting

The owner prepares once (docs/GMAIL-MAIL-SETUP.md): a Google Cloud project, the Gmail API enabled, the OAuth consent
screen External with the one scope and status **In production**, an OAuth client of type **Web application** with the
redirect URI `https://<site>/api/gmail/callback`, and four lines in `/etc/twc-natasa/app.env` (§8).

Nataša, signed in to the site as an admin: /admin → Mail → **Connect Gmail** → Google's sign-in → the unverified-app
screen (Advanced → continue) → Google's consent for the one Gmail scope → back on /admin, connected. The site checks, before keeping anything, that the account that consented
is the one named in `GMAIL_ACCOUNT` (Gmail's `users.getProfile`); any other account's grant is revoked at once and
refused, so an admin can't connect her own mailbox by mistake.

The browser only **navigates** to Google and back (a redirect, not a request the page makes), so the CSP stays as it
is: no new `connect-src`, `script-src` or `frame-src`. The callback is a GET route, checks a one-time `state` bound to
the admin's session and a PKCE verifier, and swaps the code for tokens on the server.

**The refresh token** is kept encrypted (AES-256-GCM, key `GMAIL_TOKEN_KEY` from app.env, never in the database) in one
row of a new table; never in the repository, never in the clear, never sent to the browser. This is the one place the
design departs from "the credential in app.env": a token pasted into app.env by hand would need the owner at the
server every time Google drops it (her password change, six months unused), while the site's own Connect lets Nataša
reconnect herself. If the Captain prefers app.env, the alternative is a one-time `scripts/gmail-connect.ts` run on a
laptop that prints the token for app.env; everything else stays the same.

**Disconnecting:** /admin → Mail → **Disconnect** revokes the token at Google (`oauth2.googleapis.com/revoke`) and
deletes it and every cached header (§4). Or Nataša removes "TWC admin mail" at myaccount.google.com → Security →
Your connections; the site's next call gets `invalid_grant`, says "Gmail is disconnected" and drops the cache. Or the
owner deletes the settings and restarts: off, and the site drops the cache on start.

## 3. Only club mail

"Club mail" is a message with a club address (`CLUB_ADDRESSES`, default `info@`, `support@`,
`hello@thewomenscollective.club`) in its `From`, `To`, `Cc`, `Delivered-To` or `X-Forwarded-To` header (§12: which of the
last two Cloudflare's forwarding sets is to verify). The rule is one server function, `isClubMail(headers)`, and it is
applied by the server at every door:

- **Sync** (§4): every new message's headers are read (`format=metadata`, only those headers) and only club mail is
  stored. A personal message's headers are read in memory, never kept, never logged.
- **List**: reads only the cache, which only ever held club mail.
- **Search**: Gmail's own search (`q`) for body text, with the club clause the server builds
  (`{to:info@… cc:info@… from:info@… …}`) and the admin's words passed only as quoted words (no operators, no
  parentheses), and then **only ids already in the cache are returned**. A search can't widen what the cache holds.
- **Open, reply, archive, mark read**: the id must be in the cache, and the fresh headers Gmail returns on open are
  checked again by `isClubMail`; either failing is a 404 without a word of the message.
- **Attachments**: downloadable only for a message that passed the open check, by the attachment id Gmail gave for
  that message.

Tests feed the fake Gmail a personal message (to her gmail address only, and one whose body mentions info@) and prove
it never comes back from sync, list, search, open, reply or attachment.

Two things the rule can't know and §12 asks to verify with the real account: a Bcc to a club address (no club address in
To/Cc) and mail Nataša sends from her gmail address to a member about club business. The first is caught by
`Delivered-To`/`X-Forwarded-To` if Cloudflare keeps one; the second is personal by this rule and stays in Gmail.

## 4. What the site keeps: a header cache (migration 0066), no bodies

So a page view needs no live call, a minute-by-minute job keeps a **header cache** of club mail in SQLite:

- `gmail_messages`: Gmail id, thread id, internal date, `From`, `To`, `Cc` (as Gmail gives them, capped), subject
  (capped), `Message-ID`, whether it is unread, in the inbox, sent by her, spam or trash, and whether it has
  attachments. **No body, no snippet, no attachment.**
- `gmail_state`: the connected account, the encrypted refresh token, the last `historyId`, the last sync's time and
  outcome.

On connect, a backfill reads the last 180 days of club mail (`messages.list` with the server's club clause, at most
2,000) and stores their headers. After that, each run asks `history.list` from the last `historyId`, fetches headers of
added messages, applies label changes and deletions, and stores the new `historyId`; a 404 (history expired after about
a week without a run) re-runs the backfill.

Why a cache and not read-through: a list read-through is one `messages.list` plus one `messages.get` per message per page
view (50 calls), seconds of waiting and Google quota on every visit. The cost is that addresses and subjects of club mail
sit in `twc.db` and therefore in its backups; bodies don't. Account deletion (`erase-person.ts`) also deletes the cached
rows with her address (her mail stays in Gmail, which is Nataša's to delete there), and disconnecting drops them all.

Opening a message is the one live read: `messages.get` (`format=full`), its text shown and not stored.

## 5. Two-way sync

| On the site | In Gmail, at once |
| --- | --- |
| open (an unread message) | remove label `UNREAD` |
| mark unread | add `UNREAD` |
| archive | remove `INBOX` |
| move to inbox | add `INBOX` |
| reply | Cloudflare sends it; `messages.insert` puts the copy in Sent, in the thread |

Each change is one `messages.modify` call, and the cache row is updated with Gmail's answer. Gmail → site: the next
history run (at most a minute) applies whatever she did, including deletes, spam, and replies she wrote. Opening a
message also refreshes its row. Conflicts can't arise: every write is a label change on Gmail, the source of truth, and
the cache only copies Gmail's state.

## 6. The admin side

- Area **Inbox**, section **Mail** (tab hidden while off, `/admin/mail` a 404, as the Club mail of the Mailflare build).
  Filters: Inbox (default) / All / Archived; unread first chip; search box.
- Open: From, To, Cc, Reply-To, date, the plain text, attachments (name, size; download), and **Reply**, **Archive**,
  **Mark unread**, **Open in Gmail** (`https://mail.google.com/mail/u/?authuser=<GMAIL_ACCOUNT>#all/<thread id>`).
- **HTML mail is shown as text only**: the `text/plain` part, else the HTML part turned into text on the server (tags
  dropped, entities decoded, block elements as line breaks). Nothing is rendered as HTML, so no remote image, script or
  tracking pixel loads; links are shown as text, not made clickable.
- **Attachments** download through a GET server route (`/api/admin/mail/<message id>/attachments/<attachment id>`):
  `requireAdmin`, the club check, `Content-Disposition: attachment`, `Content-Type: application/octet-stream`,
  `X-Content-Type-Options: nosniff`, at most 25 MB, never stored.
- **Reply**: the recipient, subject (`Re: …`), `In-Reply-To` and `References` come from the original as Gmail holds it
  (`Reply-To` else `From`); the browser sends only the words. Sent from `EMAIL_FROM` (info@) through `sendEmail()`, with
  the original quoted below. Unsent replies are kept per message while the page is open, under one `useUnsavedGuard`.
- **Reply by email** on a contact or partnership message: the same send, a new thread to her address, her message quoted,
  the copy inserted into Gmail's Sent; the Inbox row then says "Replied … by …".
- Every function starts with `requireAdmin`; Nataša's connect and disconnect too.

**Record.** Every open, reply, archive, mark read/unread, connect and disconnect is one row of ids (the Gmail id, the
action, never an address, a subject or a word of the mail). The brief says `admin_actions`; the repository's rules
(AGENTS.md, migration 0030) put new kinds in `audit_log`, because `admin_actions`' CHECK list can't widen without a
table rebuild. The design uses `audit_log` (`mail.opened`, `mail.replied`, `mail.archived`, `mail.unarchived`,
`mail.marked_read`, `mail.marked_unread`, `inbox.replied`, `gmail.connected`, `gmail.disconnected`), which /admin's
Activity already reads with `admin_actions`. **Captain's call** if `admin_actions` it must be.

## 7. When Google is down or the token is gone

The page reads the cache, so it shows what it last had, with "Last synced 12:04" and a quiet note when the last run
failed. Open, reply and actions fail with the fixed refusals of the error contract (`GMAIL_UNAVAILABLE`,
`GMAIL_DISCONNECTED`, `GMAIL_REFUSED`), a 10 s timeout, `redirect: "error"`, and one `[gmail]` log line of status and
code. A reply whose Cloudflare send succeeded but whose Gmail copy failed says so ("sent; not yet in Gmail's Sent") and
the insert is retried by the next sync run. `invalid_grant` marks the connection gone, tells the admins on /admin, and
alerts `ADMIN_ALERT_TO` once.

## 8. Settings (all four or none; off by default)

| Name | What |
| --- | --- |
| `GMAIL_CLIENT_ID` | the OAuth client's id |
| `GMAIL_CLIENT_SECRET` | its secret (a secret: added to `src/app/secrets.test.ts`'s names) |
| `GMAIL_ACCOUNT` | the one Gmail address that may connect (Nataša's) |
| `GMAIL_TOKEN_KEY` | 32 random bytes, base64: encrypts the stored token (a secret) |
| `CLUB_ADDRESSES` | optional; default `info@,support@,hello@thewomenscollective.club` |

A partial set warns at start and stays off. LAUNCH.md and README get the rows; `.env.example` the commented lines.

## 9. Not changed

Email Routing, DNS, the site's own mail (`sendEmail()` and the outbox keep sending exactly as today), the CSP, the
CSRF list (the callback is a GET; every write is a server function), `inbox_messages`.

## 10. Tests (with the build)

A fake Gmail (fetch-level, in tests) with personal and club messages, threads, labels, history, attachments, expired
history, `invalid_grant`, and timeouts. Server: the club rule at every door (the personal-message test), sync
(backfill, history adds, label changes, deletes, 404 history), each action's Gmail call and cache update, the reply's
Cloudflare send and Gmail insert, the text-only rendering (HTML in, no tag out), token encryption round-trip and the
wrong-account refusal, off = no request and 404, `requireAdmin` in policy.test, the audit rows' content (ids only),
erase-person. Browser: the panel, drafts, attachments link, the tab hidden while off. Built suite: the callback route's
headers.

## 11. Migration

0066 (reserved by the Captain): `gmail_state` and `gmail_messages`, with `erase-person.ts` deleting by address.

## 12. To verify with the real account (I can't sign in to her Gmail)

1. That Nataša answers as info@ today through Gmail Send-as with Cloudflare's SMTP (Settings → Accounts → "Send mail
   as": the info@ entry's SMTP server). Captain: can you or the owner look?
2. Which header carries the club address on forwarded mail: `To` (expected), and whether Cloudflare adds
   `X-Forwarded-To` or keeps a `Delivered-To` with the club address (decides Bcc'd mail).
3. That Cloudflare's send answer carries the `Message-ID` it set, so the Gmail copy can use the same one (else the copy
   gets its own and threads by `threadId`, which works for her; the member's answer threads by `References`).
4. The consent screen in production, unverified, with `gmail.modify`, accepts a gmail.com account through the warning
   (Google documents it; not tried).
5. Gmail's search syntax with the server's club clause returns the expected messages on her real mailbox.

## 13. Decisions for the Captain / owner

1. Gmail API (a), recommended, or IMAP (b).
2. The token stored encrypted in the database with Connect on /admin (recommended), or pasted into app.env by the owner.
3. `audit_log` (recommended, repository rule) or `admin_actions`.
4. Backfill window: 180 days (default).
5. The owner to be told: Gmail's Send-as for info@ ends January 2027 (§1).
