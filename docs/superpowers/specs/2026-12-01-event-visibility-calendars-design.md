# Internal and public events, one RSVP place, synced calendars

Date: 2026-12-01. Status: approved by the owner, 2026-12-01. Payment is left out (owner's decision, 2026-12-01).

## Intent

The owner wants to manage events in one place, with some for the public and some for members, keep the calendars in step without copying by hand, and use Partiful or Luma on the site.

**Said by the owner:** internal and public events; calendars and events in sync; Partiful or Luma embedded in the website; skip payment for now.

**Assumed (1 confirmed by the owner):**
1. Every approved member sees every members-only event. There is no split by constellation or tier.
2. A visitor learns nothing about a members-only event, not even that it exists.
3. Public pages look the same for everyone. Members see internal events on `/calendar`, `/feed`, `/account` and the event's own page.
4. Partiful and Luma are the only outside RSVP places.

**Done when**
- An event is created once, in Admin → Events, as Link only, Members only or Public.
- A signed-out visitor cannot reach a members-only event through any page, API, image, feed or calendar.
- Every event has exactly one place to RSVP.
- Publishing, moving or cancelling a public event reaches the club's Google calendar within 10 minutes, with no hand copying.
- Each member can subscribe to a private calendar of public and members-only events, which stops working when they leave.

## Facts this rests on (checked 2026-12-01)

- The six December events exist twice, in Cal and in the club's Google calendar, with no link between the copies. Dates and times match.
- Site RSVPs and Partiful or Luma RSVPs for the same event don't see each other.
- Cal's `hidden` is the only visibility there is. A hidden event opens for anyone with its link.
- A Partiful event page sends `X-Frame-Options: SAMEORIGIN`, so it cannot be framed. Luma says Partiful has no public API.
- Luma's `/embed/event/<evt-id>/simple` page for Listening Session #2 sends no framing restriction. Luma's API and webhooks need Luma Plus.
- Our CSP has `default-src 'self'` and no `frame-src`, so every outside frame is blocked today.
- `/calendar` reads the public list, so members see nothing extra.

## Approaches considered

**Where members-only lives.** (a) Cal's `hidden`: rejected, because drafts and link-only events use it. (b) A category name: rejected, because a typo would publish an internal event. (c) **A small table of our own, with `hidden: true` in Cal as a second lock: chosen.**

**Public calendar.** (a) Our own feed that Google fetches: rejected, because Google can take 12 to 24 hours to refresh and the subscribe link would change. (b) Copying by hand: today's problem. (c) **Writing to the existing Google calendar: chosen.** Subscribers keep their link.

**Members' calendar.** (a) A second Google calendar shared per member: rejected, because sharing has to be added and removed by hand for each person. (b) **A private feed link per member, checked on every request: chosen.**

**Partiful and Luma.** (a) Import from them: rejected, because Partiful has no API and Luma's needs Plus. (b) **Our event stays the source and points to them: chosen.**

## Phase 1: Link only, Members only, Public

### Data: migration `0023_event_settings.sql`

`event_settings`: `event_uid` primary key (1–64 characters), `members_only` (0 or 1, default 0), `created_at`, `updated_at`, all `not null`. No row means no members-only rule. Phase 2 adds its RSVP columns in its own migration. Queries are parameterised and read the members-only uids once per list, never once per event.

### The three choices

| Choice | Cal `hidden` | `members_only` |
|---|---|---|
| Link only (also the draft) | true | 0 |
| Members only | true | 1 |
| Public | false | 0 |

`members_only = 1` always wins, even if someone clears `hidden` inside Cal.

**Write order fails closed.** Everything is validated before anything is written.
- **New event:** created in Cal with `hidden` already set; for Members only the row is written straight after.
- **To Members only:** write the row, then set `hidden: true` in Cal. If Cal fails, our site already restricts it and the admin sees the error.
- **From Members only:** change Cal first, then clear the row.
- Duplicate starts as Link only, with no RSVP link.

### Where it is enforced (`src/features/cal/cal.server.ts`)

| Surface | Rule |
|---|---|
| `filterPublic`, so `/`, `/events`, `/embed/events`, neighborhoods, search and category lists | Leave out `members_only`, as well as `hidden` |
| `sitemapEvents`, JSON-LD | The same |
| `getPublicEvent` (event page) | Takes the caller. Members-only for a non-member gives the same "wasn't found" as an unknown slug; a member gets it with `noindex` |
| `coverSource` and `/media/covers` | Takes the caller. 404 for a non-member, otherwise `private, no-store` |
| `sendRsvp`, `waitlistRequest` (visitor routes) | 404 for a members-only event, whoever calls. Members answer through `setMemberRsvp` |
| `setMemberRsvp`, `setMemberWaitlist`, `memberEventRsvp` | Unchanged `requireMember` |
| `memberGatherings`, `plansOf` (`/account`, `/feed`) | Include members-only |
| New `listMemberEvents` (`requireMember`), used by `/calendar` | Public plus members-only. Anyone else on `/calendar` keeps the public list |
| Eve | `EVENT` takes `visibility` instead of `hidden`; admin only, as now |

Every not-found page under `/events/` carries the same line, "If this is a members' event, log in to see it", so it says nothing about any one event.

Making a public event members-only keeps existing RSVPs. Admins still see guests in the list, and removing them stays a person's decision.

**Cal's own site (checked 2026-12-01 in the fork's `deploy/twc-vps` source):** no event page was found there. Events are read only through the API, which needs the key. The one open event address is `POST /api/community-events/<uid>/rsvp`, by random uid; it shows nothing about the event. Someone who saw a public event's uid before it became members-only could still post an RSVP to Cal directly; an admin sees it in the list.

Members only works on the club's own calendar. Saving one on a second connected business is refused, because members' one-tap RSVP only reaches the club's calendar.

### Admin
The Unlisted/Draft toggle becomes one choice, "Who can see it", in the existing Select control. The events table shows a chip for Link only and Members only.

## Phase 2: one RSVP place

- **Field:** "Where people RSVP": our site (default), Partiful or Luma, plus the link. Only `https` on `partiful.com`, `luma.com` or `lu.ma` (with or without `www.`), on the default port and without credentials. Checked on the server.
- **With an outside link,** the RSVP panel becomes one button, "RSVP on Partiful" or "RSVP on Luma", opening a new tab with `rel="noopener noreferrer"`. The cards on `/account`, `/feed` and `/calendar` lead to the same place.
- Our RSVP and waitlist writes refuse that event on the server with "RSVPs for this event are on Partiful (or Luma)". This covers visitors, members and admins.
- Capacity, spots left, going counts and attendee names are not shown, because our numbers would be wrong.
- Turning on an outside link with RSVPs already here shows the admin how many there are. Nothing is moved or deleted.
- Cancelling or moving such an event still emails anyone who answered here. The admin's dialog adds: "Guests on Partiful (or Luma) must be told there."

**Luma embed.** The admin may also paste Luma's embed code or event ID. Only a matching `evt-[A-Za-z0-9]+` is stored. The page shows "RSVP here", and that tap loads `https://luma.com/embed/event/<id>/simple` in a titled iframe, so nothing from Luma loads before someone asks. "Open in Luma" stays beside it.

CSP gains `frame-src https://luma.com` on every page, because moving around the site keeps the first page's CSP. `script-src` doesn't change: Luma's button script isn't used. A test pins the new origin.

Partiful stays a button. The site does not copy or proxy Partiful pages.

## Phase 3: calendars

### Public: the club's Google calendar (`src/server/club-calendar.ts`)

- One `syncClubCalendar()` compares upcoming public, scheduled Cal events with the events it made and fixes the difference. It runs after every save or cancel, and every 10 minutes to catch changes made directly in Cal. Only one run at a time.
- Each Google event gets a fixed id made from the Cal uid (`tc` plus its hex, valid base32hex; a uid that isn't a UUID is hashed) and a private `source=twc-site` mark. Repeats therefore never duplicate, and no mapping table is needed.
- It changes or deletes **only** events with that mark. Events added by hand are never touched.
- An event that is cancelled, unlisted or made members-only is deleted from Google. Past events stay.
- **What is sent:** title, start, end, place and one line, "RSVP: <link>". The link is the outside RSVP link, otherwise our event page once `SITE_PIN` is lifted. A meeting link becomes "Online". Never sent: the description, guests, emails or counts. `sendUpdates=none`, no attendees.
- If Cal can't be read, nothing changes in Google. If Google fails, the save still succeeds, the error is logged without secrets and the next run retries. Each request times out after 10 seconds.
- **Sign-in:** a Google service account signed with `node:crypto`, so no new dependency. `GOOGLE_CALENDAR_KEY_FILE` names a key file on the server that only the app's user can read. Without it, the sync is off.

**First run.** The six hand-made events carry no mark, so five would appear twice. After the first sync is verified, and with the owner's go-ahead, those five are removed by hand. The volleyball reunion is Link only in Cal but belongs on the calendar (owner's decision, 2026-12-01), so its hand-made entry stays.

### Members: a private feed

- **Migration `0025_calendar_feeds.sql`:** `user_id` primary key (cascades with the account), `token_hash` unique, `created_at`, `updated_at`.
- `/account` and `/calendar` offer "Subscribe to the members' calendar". It creates a 32-byte link and shows it once, with buttons for Google and for Apple or Outlook. Only its SHA-256 is stored. "Get a new link" replaces the old one; "Turn off" deletes it.
- `GET /api/calendar/<token>.ics` is open past the PIN, because calendar apps have no cookie. It checks on every request that the owner of the link is an approved member or admin. A bad, replaced or no-longer-approved link gets one same 404.
- It holds public and members-only events, from 30 days back, with cancelled ones marked as cancelled. Link-only events are never in it. It uses the same ICS writer as the single-event download.
- `private, no-store`, `noindex`, and `no-referrer`. If Cal is down it answers 503, never an empty calendar, which would wipe members' copies.
- The card says plainly: anyone with this link can see members' events, and Google may take up to a day to show a change.
- Server access logs would hold the token, so the plan checks the logging setup and redacts this path before release.

## Not in this work
Payment, tickets, member prices and dues. Importing from, or reading guest lists of, Partiful or Luma. Repeating events. Different audiences per constellation. A public feed of our own.

## Tests
- `policy.test.ts`: visitor, pending, declined, member and admin against every row of the enforcement table, including `members_only` with `hidden` cleared in Cal.
- Write order: Cal failing at each step never leaves a members-only event public.
- RSVP links: accepted and refused hosts, ports, credentials and schemes; writes refused when RSVPs are elsewhere.
- CSP: `frame-src` is exactly `https://luma.com`, `script-src` unchanged; no iframe before the tap.
- Google sync, with a fake fetch: insert, change, delete, no-op, unmarked events untouched, Cal down, Google down, payload fields.
- Feed: each refusal, revoked membership, 503 with Cal down, several events, line folding.
- Account deletion removes the feed.
- No test contacts the real Cal, Google, Luma or Partiful.

## Rollout
Each phase ships alone, in order, after typecheck, lint, tests (Node 22) and build. `AGENTS.md`, `README.md` and `DESIGN.md` change with each phase. Phase 3's Google sync stays off until the key is on the server.

**What the owner does for phase 3:** create a Google Cloud service account, enable the Calendar API, share the club calendar with its address as "Make changes to events", and put the key on the server. The rest needs no setup.
