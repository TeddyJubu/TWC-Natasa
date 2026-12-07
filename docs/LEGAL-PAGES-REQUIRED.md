# Legal pages: drafted, waiting on the owner's facts and an attorney

**Status (2026-12-04):** `/privacy`, `/terms` and `/code-of-conduct` are back as **drafts**. They were removed on
2026-11-11 (user decision) because the old drafts had template brackets and false claims about the system. They now
render on today's canvas frame, every statement about the system was checked against the code, and everything only
the owner or an attorney can say waits in one typed module. They are `noindex` and nothing links them until every
fact is answered.

**They are still required before the public launch** (`docs/LAUNCH.md`, "Before step 1"). The PIN does not come off
without them.

## How the draft works

- `src/features/legal/facts.ts`: `FACTS`, one field per fact, each `null` until answered. Owner prose is plain text:
  a string renders as a paragraph, a list of strings as a bulleted list. `LEGAL_LIVE` is true only when no field is
  `null`.
- `src/features/legal/content.ts`: `buildPrivacy`, `buildTerms`, `buildConduct` make each page from the facts. A
  section that needs a null fact is left out (and listed in the page's draft note); a sentence inside an
  always-shown section that needs one is dropped. Nothing is guessed and no page carries a bracket.
- `src/features/legal/LegalPage.tsx`: the canvas page frame (`AppPage`/`AppNav`/`AppFooter`, one
  `<main id="main">`, `twc-phd` head, `twc-toc` "On this page", numbered sections), the document tabs, and while
  `LEGAL_LIVE` is false a "Draft, not in effect" note naming the sections still to come.
- `src/app/legal-route.test.tsx`: the pages' structure; no bracket or template text; with a complete set of facts
  no section is left out and every fact appears; with none, no fact text appears; the privacy page names every
  service below and none of the old false claims; and the **publish guard**: INDEXED, the sitemap, the footer (full
  and bare), the consent sentences and `llms.txt` carry the pages exactly when `LEGAL_LIVE` is true, no other file
  names a legal path, and the gates all switch on together when it is.

## Facts still needed

Answer each by replacing its `null` in `facts.ts` with the owner's or the attorney's own words.

| Fact (`facts.ts`) | Who | What it unlocks |
|---|---|---|
| `entityName`, `entityType`, `entityState` (legal name; e.g. "a not-for-profit corporation"; state formed in) | Owner | Privacy "Who we are"; Terms "Who these terms are with" |
| `noticeAddress` (postal address for notices) | Owner | the same two sections |
| `privacyEmail` | Owner | Privacy "Who we are" and the data-request paragraph in "Your choices" |
| `conductEmail` | Owner | Code of conduct "Reporting something" (an email besides the contact form) |
| `serverHost` (the company renting the VPS; added here, not on the earlier list) | Owner | the "Our server" sentence in Privacy "Outside services" |
| `memberGeography` (who may join) | Owner | Terms "Membership": "Who can join" |
| `minimumAge` | Owner | Privacy "Age"; the age line in Terms "Membership" |
| `retentionDeclined`, `retentionFormerMembers`, `retentionMessages`, `retentionFormAnswers`, `retentionEvents` | Owner | Privacy "How long we keep it" (all five needed) |
| `responseTime` (for data requests) | Owner | the data-request paragraph in Privacy "Your choices" |
| `internalAccess` (who inside the club sees what, by role) | Owner | "Inside the club" in Privacy "Who can see it" |
| `otherSharing` (any sharing beyond the listed services, or a statement that there is none) | Owner | the end of Privacy "Outside services" |
| `photoPolicy` (event photos: use, opt-out, take-down). Her join flow has a photo opt-out box; the rule itself is still the owner's | Owner | "Photos" in Terms "Events" |
| `feeAndRefunds` — **answered** from Nataša's membership document (2026-12-07, §5), attorney to review. No price in it: prices aren't final, so the Terms link `/membership` | Owner | "Cost" in Terms "Membership" |
| `headshotCost` — **answered** from Nataša's document (§2): $20, one refresh a year included with Business. AGENTS.md's "no page may price it" rule needs the owner's word to retire before go-live | Owner | "Directory headshots" in Terms "Membership" |
| `membershipEnding` — **answered** from Nataša's document (§4, §5), attorney to review. Her document gives `info@nbwc.site` for cancelling, not the site's info@thewomenscollective.club, so the page says "by emailing the club" | Owner | Terms "Ending membership" |
| `postsOwnership` (who owns posts and photos, what the club may do with them) | Owner | Terms "What you post" |
| `eventRules` (rules and any waiver). Her join flow has an event waiver and a guest waiver for invited guests; their text is still to come | Owner, attorney for a waiver | "At events" in Terms "Events" |
| `governingLaw` (law and venue) | Owner + attorney | Terms "Governing law and disputes" (with `disputes`) |
| `conductRules` (what isn't tolerated) | Owner | Code of conduct "What isn't tolerated" |
| `reportHandlers` (who receives reports; who handles one about them) | Owner | Code of conduct "Reporting something" |
| `conductOutcomes` | Owner | Code of conduct "What happens next" |
| `appeal` (how, by when, who decides) | Owner | Code of conduct "Appeals" |
| `liability`, `indemnity`, `disputes` | Attorney writes | Terms "Liability", "Indemnity", "Governing law and disputes" |
| `privacyLaw` (the state privacy-law check: which laws apply, what rights they add, breach notice) | Attorney writes | Privacy "Your rights under the law" |
| `attorneyReview` (`{ name, date }`) | Attorney | nothing shown; the pages can't go live without it |
| `effectiveDate` | Owner, last | "In effect since" on all three; Privacy "Changes"; the end of Terms |

## What the attorney must do

Write `liability`, `indemnity`, `disputes` (any arbitration or class-action terms, or none) and `privacyLaw`;
confirm `governingLaw` and any event waiver in `eventRules`; then read all three pages as they render with the
owner's answers in place (every always-shown section included: they are plain statements of what the system does,
not legal drafting) and record `attorneyReview`.

## What the pages say about the system, and where it comes from

Change these with the code they describe.

- **Collected:** applications (`src/features/applications/schema.ts`; the browser draft, 30 days, never the signature,
  consents or newsletter answer: `form-state.ts`); accounts and sessions with IP and user agent (Better Auth,
  `db/migrations/0001_init.sql`; Google gives name, email, picture address); profiles, portraits and logos (stripped:
  `src/server/image-meta.ts`); headshot requests; newsfeed posts, photos, loves, replies; RSVPs, waitlist places and
  bookings in Cal (visitor IP passed to Cal); the calendar link as a SHA-256 only; contact and partnership messages
  (`inbox_messages`, emailed to the club, a confirmation to the sender); custom-form answers; Spotlight and review
  answers; newsletter opt-ins (queued through the outbox, `queueSubscription()`); records imported from the old CRM and
  Beehiiv list; the IP in memory for rate limits (`src/server/request.ts`), with no request logging in the app or Caddy;
  second-factor secrets and backup codes (`twoFactor`, required for admins); guest RSVP change links as a SHA-256
  (migration 0039); sent-mail records (`outbox`); failed sign-in and PIN counts as SHA-256 only (`failed_attempts`).
- **Retention the code enforces** (written on the privacy page, not facts): unconfirmed accounts after 30 days
  (`purge-unverified.ts`); waitlist places 30 days after the event (`purgeOldWaitlists`); guest RSVP links when
  the event ends; finished outbox rows after 30 days (`KEEP_MS`); failed-attempt rows when their window ends; Eve
  conversations within 30 days (README "Limits and retention"; the page says the app ends them, not that Eve's store
  deletes, until that is checked on the server); backups 30 days. The admins' `audit_log` is never deleted (ids only).
- **Who sees it:** admins; the members-only directory and portraits; the feed; the roster on the constellation pages;
  Eve when switched on (an admin confirms every change); the admins' log (ids only).
- **Outside services:** Cloudflare (traffic, Email Sending, R2 backups), Beehiiv, Google (sign-in when on; Google
  Calendar fetches the members' or the public `/calendar.ics` feed when someone subscribes), OpenFreeMap (`/account` map), Luma and Partiful (when
  an event's RSVPs are there; Luma's frame only after a tap), Anthropic (Eve, when switched on), Better Stack (uptime
  check of `/healthz`). Fonts, photos and event covers are served by the app.
- **Cookies:** `__Secure-better-auth.session_token` (7 days, renewed daily while used), `__Secure-better-auth.state`
  (5 minutes during Google sign-in), `twc_pin` (30 days, preview only); local storage for the application draft,
  RSVP and waitlist memory and the "You're in" note.
- **Account deletion** (`erasePerson` in `src/server/erase-person.ts`, the cascades, and the account page's own
  words in `DeleteAccount.tsx`) removes everything keyed by her account or address, inbox messages, form answers,
  pending mail and the newsletter claim included, and queues the Beehiiv deletion (six tries; a failure shows on the
  admins' mail check, so the page says "we ask", not "it is deleted"). Outlasting it: Cal's record (upcoming RSVPs
  set to "can't go"), Eve conversations (30 days), backups (30 days), the admins' log (ids only).
- **Backups:** nightly copies on the VPS for 30 days; off-site in R2, locked 30 days and deleted after 31; pre-deploy
  database snapshots until 20 newer ones replace them (README "Backup").

**To verify on the VPS before the attorney reads it** (not visible from the repo): which mail service Cal sends its
whether Eve's store really shrinks after a conversation ends (README "Limits and retention"; on 2026-12-07 it was 1.5M,
the same as its baseline, so the page still says only that the app ends conversations). Checked 2026-12-07: Cal sends
its mail through Cloudflare (`smtp.mx.cloudflare.net`), and Eve is switched on; the page says both. If either changes what a page says, change
the page. (Checked 2026-12-04: no TWC site block in the Caddyfile or the running config writes an access log, which
is what "neither the site nor the web server in front of it keeps a log" rests on; if a `log` directive is ever added,
change that sentence.)

## What the old drafts got wrong (fixed)

The yellow TEMPLATE box and every [BRACKET]; "There's no contact or partnership form on this site" (there are);
"No newsletter platform is connected" (Beehiiv is); a third-party list without Beehiiv, Google sign-in or
OpenFreeMap; nothing on the newsfeed, custom forms, Spotlight or review links; a "public card" and public directory
(the directory is members-only); "Membership is free", "within two weeks" and "the Facebook group" stated as settled;
"Hostinger" named without confirmation (now the `serverHost` fact).

## Going live

The re-linking is prepared to switch on from `facts.ts` alone, because every place that links the pages is app code
that can read `LEGAL_LIVE`: one commit filling the last fact turns on INDEXED (so the sitemap and canonical tags),
drops `noindex` and the draft note, adds the footer's Legal links (full and bare chrome), the consent sentence "See
the privacy policy." on `/contact` and `/partnerships` (the consent statement itself is unchanged), the FAQ's "The
full story is in our privacy policy.", `/contact`'s "See Reporting something in our code of conduct." and
`/fellowship`'s "Read the code of conduct" button.

Three things are static files, so the tests fail that commit until they are edited in it:

1. `src/server/site-text/llms.txt`: add back the "Policies" section linking all three.
2. `src/server/site-text/llms-full.txt`: the FAQ answer "What do you do with my information?" gains "The full story is in our
   [privacy policy]({{APP_URL}}/privacy)." (`src/app/llms-txt.test.ts`).
3. `scripts/migration-check.ts`: take the three pages out of `KEEP_ON_APEX` and map them in `OLD_TO_NEW`
   (`src/app/migration-check.test.ts`); then the owner puts the three apex redirects back in
   `migration/caddy-twc-redirects.caddy` and `migration/redirects.md` and on the VPS's Caddyfile.

Then, by hand:

- Custom forms imported from the CRM whose consent label says "See the privacy policy." as plain text: check them in
  `/admin/forms`.
- `/join`: consider linking the privacy policy and code of conduct from the "Privacy and membership" notice and the
  community guidelines.
- While the PIN is still on, `/privacy` isn't PIN-open, so the consent link on the PIN-open forms shows the PIN page;
  if the pages go live before the PIN lifts, add them to `src/server/pin-open.ts` and give them bare chrome.
- Run `bun run check`, deploy, and check `/sitemap.xml` lists all three.
