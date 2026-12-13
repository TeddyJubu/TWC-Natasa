# Admin Mail on the club's Gmail: setup

Admin Mail (/admin → Mail) shows the club's mail from the Gmail account that info@, support@ and hello@ forward to,
and stays in step with it both ways. It is **off** until the four settings below are on the server; off, the site is
exactly as without it (no Mail tab, no job, no call to Google). Design:
[docs/superpowers/specs/2026-12-08-gmail-admin-mail-design.md](superpowers/specs/2026-12-08-gmail-admin-mail-design.md).

Nothing here is done by the code or by a deploy: the owner does steps 1–3 once, Nataša does step 4.

## 1. A Google Cloud project with the Gmail API

1. Sign in to <https://console.cloud.google.com/> with an account the owner controls and create a project (for example
   "TWC admin mail"). It can be the same project as Google sign-in, but a separate one keeps the two revocable apart.
2. APIs & Services → Library → **Gmail API** → Enable.

## 2. The consent screen and the OAuth client

1. Google Auth Platform (APIs & Services → OAuth consent screen): user type **External**; app name "The Women's
   Collective admin"; support and developer contact the owner's address.
2. Data access (Scopes): add exactly one, `https://www.googleapis.com/auth/gmail.modify` (read and change labels; it
   cannot delete mail for good and the site never sends through it). Add nothing else.
3. Audience: set the publishing status to **In production**. Leave it unverified (Google's verification is for apps
   used by the public; this one is used by one account). Do **not** leave it in **Testing**: a test user's grant,
   refresh token included, expires seven days after consent, and admin Mail would disconnect every week.
4. Clients → Create client → type **Web application**; Authorised redirect URI exactly
   `${APP_URL}/api/gmail/callback`: `https://thewomenscollective.club/api/gmail/callback` once the site is on the apex
   (`docs/APEX-MOVE.md`), `https://new.thewomenscollective.club/api/gmail/callback` before. For the move, add the apex
   URI beside the old one before `APP_URL` changes (Google can take a few hours to apply it) and remove the old one only
   once `APP_OLD_CALLS=redirect`. The consent screen's home page and privacy policy (`/google-data`) move to the apex
   with it. No JavaScript origins are needed: the browser never talks to Google's API.
5. Keep the client id (ends in `.apps.googleusercontent.com`) and the client secret for step 3.

## 3. The server's settings

On the VPS, as root, add these lines to `/etc/twc-natasa/app.env` (never to the repository):

```sh
GMAIL_CLIENT_ID=<the client id from step 2>
GMAIL_CLIENT_SECRET=<the client secret from step 2>
GMAIL_ACCOUNT=<the Gmail address the club's mail is forwarded to>
GMAIL_TOKEN_KEY=<the output of: openssl rand -base64 32>
# Optional; this is the default:
# CLUB_ADDRESSES=info@thewomenscollective.club,support@thewomenscollective.club,hello@thewomenscollective.club
```

`GMAIL_TOKEN_KEY` encrypts the Gmail token the site keeps in its database; generate it once and keep it. Changing it
makes the stored token unreadable, and Nataša then connects again. Then restart the app
(`systemctl restart twc-natasa`). If the start log says `[gmail] … aren't all set and well formed`, one of the four is
missing or malformed and admin Mail stays off.

## 4. Connecting (Nataša, once)

Signed in to the site as an admin: /admin → **Mail** → **Connect Gmail**. Google asks her to sign in with the account in
`GMAIL_ACCOUNT`, shows "Google hasn't verified this app" (Advanced → Go to … (unsafe), expected for an unverified app
of one user), then the one Gmail permission, which she leaves ticked. Back on /admin → Mail the site says Gmail is
connected, and the club's mail of the last 180 days appears within a minute or two.

The site refuses, and revokes at once, a grant from any other Google account, and a grant without the Gmail permission.
Only the admin who pressed Connect can finish it, within ten minutes.

## Disconnecting and revoking

- On the site: /admin → Mail → **Disconnect**. The site revokes its token at Google and forgets the cached headers.
- In Google: <https://myaccount.google.com/connections> → the app → Delete all connections. The site notices at its
  next sync, marks Mail disconnected and emails the admins once.
- To turn admin Mail off altogether, delete the four `GMAIL_*` lines and restart.

A Google password change also ends the grant (Gmail scopes), as does six months without use; the site syncs every minute,
so the last never happens while it runs.

## What the site does and doesn't do

- It shows only mail to or from a club address (`CLUB_ADDRESSES`); her personal mail never reaches the site.
- It keeps headers and flags only, never a message's body, so none is in a backup. A body is fetched when an admin opens
  a message and shown as plain text; remote images never load. Drafts are never kept; Spam and Trash are, each shown only
  in its own mailbox.
- Star, archive, read and unread, Trash and Spam (and back out of each) change her Gmail at once, and changes she makes
  in Gmail reach the site within a minute. Nothing is ever deleted for good: Gmail empties its own Trash after 30 days.
  The release that added Star and the Spam and Trash mailboxes copies the last 180 days once more on its first sync, at
  the same quota-paced rate (the Mail tab says how many of how many are in meanwhile, and keeps showing what it had).
- Replies go out through the site's own sender (Cloudflare Email Sending, as all the site's mail) From the club address
  the message came to (else `EMAIL_FROM`), under that address's name, in the same thread, and a copy is put in her Gmail's Sent. If Gmail refuses the copy, the reply has still gone and is not
  sent again; the admin is told the copy is missing. Reply all, a new message (**Compose**) and **Forward** (with the
  original's attachments, up to 10 MB) go the same way, to any address typed, at most 50 at once; Compose lets her pick
  which club address it comes from, and the list can be narrowed to one club address. Cloudflare Email Sending allows any
  From on a domain onboarded for sending, so a new address in `CLUB_ADDRESSES` on that domain needs no Cloudflare step
  to send; to receive it needs its Email Routing rule to the club Gmail.
- Every open, change, reply, new message and forward is in /admin's Activity, by id and count only.

## To verify with the real account

The build is tested against a stand-in Gmail; these can only be checked on hers:

1. How she answers as info@ today: Gmail → Settings → Accounts → "Send mail as" → the info@ entry's SMTP server.
   Google ends third-party Send-as in January 2027 (Gmail Help, answer 17101213); the site's replies don't depend on it.
2. Which header carries the club address on forwarded mail: `To` (expected), and whether Cloudflare's forward keeps a
   `Delivered-To`, `X-Forwarded-To` or `X-Original-To` with the club address (decides whether Bcc'd mail shows).
3. Whether the Sent copy and the member's answer thread together in her Gmail (the copy uses the original's thread; the
   member's answer threads by `References`).
4. That the consent screen, In production and unverified with `gmail.modify`, lets her gmail.com account through the
   warning.
5. That the club search returns the expected messages on her real mailbox (compare /admin → Mail → All with a Gmail
   search for `to:info@thewomenscollective.club OR from:info@thewomenscollective.club`).
