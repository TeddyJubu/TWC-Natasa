# Members' private calendar feed (phase 3, part 2) Implementation Plan

**Goal:** Each approved member (or admin) can subscribe to a private calendar of public and members-only events, which stops working when she stops being a member.

**Spec:** `docs/superpowers/specs/2026-12-01-event-visibility-calendars-design.md`, Phase 3, "Members: a private feed". The Google service-account sync is a separate part.

## Decisions where the spec is silent

- One link per account (`user_id` primary key), like the member links' "one live link per kind"; minting again replaces it in place.
- `memberFeedEvents` lives in `cal.server.ts` (the only code that talks to Cal) and starts with `requireMember` on the link's owner, so the membership check and the domain guard are the same code, and a refused link never reaches Cal.
- "From 30 days back" means events that ended at most 30 days ago. Only the club's own calendar, as members-only events exist only there.
- A cancelled event keeps `STATUS:CANCELLED` and gets "Cancelled: " before its title, since not every app shows the status.
- The feed answers HEAD as well as GET (some calendar apps probe first). No rate limit: Google fetches many members' feeds from shared addresses, and a 32-byte token can't be guessed.
- The feed reads Cal through the same 60-second cache as the lists, so a short Cal outage serves the last minute's events; a cold cache with Cal down is a 503.
- Turning the feed off also requires membership (as the brief asks); a link of someone no longer approved is already dead.

## Files

- `db/migrations/0025_calendar_feeds.sql`; `src/server/db.test.ts` (user_version 25).
- `src/features/cal/time.ts`: `buildCalendar` (many events, optional calendar name, cancelled), `buildIcs` now calls it.
- `src/features/cal/cal.server.ts`: `memberFeedEvents`, `FEED_DAYS`.
- `src/features/calendar-feed/`: `calendar-feed.server.ts` (state, mint, turn off, the response), `fns.ts`, `queries.ts`, `CalendarFeed.tsx`, tests.
- `src/routes/api/calendar.$token.ts`; `src/server/pin-open.ts` (prefix `/api/calendar/`) and `site-pin.test.ts`.
- `/account` (card 08, Introductions 09, Account settings 10) and `/calendar` (members and admins).
- Tests: `calendar-feed.test.ts`, `policy.test.ts`, `auth.test.ts` (deletion), `account-route.test.tsx`.
- Docs: `AGENTS.md`, `README.md` ("Members' calendar feed", with the Caddy log redaction as an owner rollout step), `DESIGN.md`.

## Verification

- `bun run check` on Node 22.
- Locally against the built server and a fake Cal: mint, fetch, replace (old link 404), turn off (404), a declined owner (404, identical to an unknown token), Cal down with a cold cache (503), the PIN-gated server leaving only the feed open, and no token or path in the app's log. Screenshots of the card on `/account` and `/calendar` at 1440px and 390px.
