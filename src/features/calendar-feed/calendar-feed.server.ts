// Server-only: the members' private calendar feed (migration 0025, spec 2026-12-01 phase 3). A member (or admin) mints
// one link, shown to her once; only its SHA-256 is stored. A calendar app fetches GET /api/calendar/<token>.ics with no
// cookie, so the link is the credential: every fetch checks its owner is still an approved member or admin, and a bad,
// replaced or no-longer-approved link gets the one same 404. The token is never logged: nothing here logs the path,
// and Cal's errors are logged by status only (cal.server.ts).
import { createHash, randomBytes } from "node:crypto";
import { CalError, memberFeedEvents, publicFeedEvents } from "@/features/cal/cal.server";
import { buildCalendar } from "@/features/cal/time";
import type { Ctx } from "@/server/context.server";
import { now, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { AccessError, isAdmin, isMember, requireMember } from "@/server/guard";

export type CalendarFeedState = { on: boolean; since: string | null };

const TOKEN_FILE = /^([A-Za-z0-9_-]{43})\.ics$/; // 32 random bytes, base64url
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const CALENDAR_NAME = "The Women’s Collective — members";

/** Whether she has a live link, and since when; never the link itself, which exists only in mint's answer. */
export function calendarFeedState({ db, actor }: Ctx): CalendarFeedState {
  const me = requireMember(db, actor);
  const row = db.prepare("select updated_at from calendar_feeds where user_id = ?").get(me.id) as { updated_at: string } | undefined;
  return { on: !!row, since: row?.updated_at ?? null };
}

/** A new link, replacing any she had (the old one stops working at once). The raw token exists only in the answer. */
export function mintCalendarFeed({ db, actor }: Ctx): { url: string } {
  const me = requireMember(db, actor);
  const token = randomBytes(32).toString("base64url");
  const at = now();
  db.prepare(
    "insert into calendar_feeds (user_id, token_hash, created_at, updated_at) values (?, ?, ?, ?) on conflict (user_id) do update set token_hash = excluded.token_hash, updated_at = excluded.updated_at",
  ).run(me.id, hashToken(token), at, at);
  return { url: `${appUrl()}/api/calendar/${token}.ics` };
}

/** Turns her feed off: the link stops working. */
export function turnOffCalendarFeed({ db, actor }: Ctx): void {
  const me = requireMember(db, actor);
  db.prepare("delete from calendar_feeds where user_id = ?").run(me.id);
}

// Calendar apps cache what they can; this is one person's private calendar, so nothing keeps a copy on the way, no
// search engine lists it and no page it links to learns its address.
const HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };
const notFound = () => new Response("Not found.\n", { status: 404, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

/** GET /api/calendar/<file>: the feed for a live link whose owner is an approved member or admin; otherwise one 404. */
export async function calendarFeedResponse(db: DB, file: string, head = false): Promise<Response> {
  const token = TOKEN_FILE.exec(file)?.[1];
  const ownerOf = () => token
    ? (db.prepare(`select u.id, u.email from calendar_feeds f join "user" u on u.id = f.user_id where f.token_hash = ?`).get(hashToken(token)) as
      { id: string; email: string } | undefined)
    : undefined;
  const owner = ownerOf();
  if (!owner) return notFound();
  let events;
  try {
    events = await memberFeedEvents({ db, actor: owner });
  } catch (error) {
    if (error instanceof AccessError) return notFound();
    // Cal down (or any other failure): never an empty calendar, which would wipe the copies in members' apps.
    if (!(error instanceof CalError)) console.error("[calendar-feed] failed:", (error as Error | null)?.name ?? "unknown");
    return new Response("The calendar isn’t available right now. Please try again later.\n", {
      status: 503, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8", "Retry-After": "600" },
    });
  }
  // Cal can take seconds: a link replaced or turned off, or a membership ended, meanwhile still gets the 404.
  if (ownerOf()?.id !== owner.id || !(isMember(db, owner.id) || isAdmin(db, owner.id))) return notFound();
  const base = appUrl();
  const body = buildCalendar(
    events.map((e) => ({
      // A member's own calendar is told how to join, as her copy of the event page is (E-9); the public feed never is.
      uid: e.uid, title: e.title, description: e.description, location: [e.location, e.joinDetails].filter(Boolean).join(" · ") || null,
      startTime: e.startTime, endTime: e.endTime,
      url: `${base}/events/${encodeURIComponent(e.slug)}`, cancelled: e.status === "CANCELLED",
    })),
    { name: CALENDAR_NAME },
  );
  return new Response(head ? null : body, { headers: { ...HEADERS, "Content-Type": "text/calendar; charset=utf-8" } });
}

const PUBLIC_NAME = "The Women’s Collective";
// Anyone may read the public feed, and a shared cache may keep it for five minutes; it is no page, so search leaves it
// out. Behind the site PIN only the browser that entered it may keep a copy, so no shared cache hands it on without one.
const publicHeaders = () => ({ "Cache-Control": process.env.SITE_PIN ? "private, max-age=300" : "public, max-age=300", "X-Robots-Tag": "noindex" });

/**
 * GET /calendar.ics: the club's public calendar (audit A-33, owner's answer to question 21: our own public feed, no
 * Google sync), the listed events with each one's page as its link. Cal down, a stale copy or a list cut short is a
 * 503, never an empty or partial calendar, which would wipe events from every subscriber's app.
 */
export async function publicCalendarResponse(db: DB, head = false): Promise<Response> {
  let events;
  try {
    events = await publicFeedEvents(db);
  } catch (error) {
    if (!(error instanceof CalError)) console.error("[calendar-feed] public feed failed:", (error as Error | null)?.name ?? "unknown");
    return new Response("The calendar isn’t available right now. Please try again later.\n", {
      status: 503, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8", "Retry-After": "600" },
    });
  }
  const base = appUrl();
  const body = buildCalendar(
    events.map((e) => ({
      uid: e.uid, title: e.title, description: e.description, location: e.location, startTime: e.startTime, endTime: e.endTime,
      url: `${base}/events/${encodeURIComponent(e.slug)}`, cancelled: e.status === "CANCELLED",
    })),
    { name: PUBLIC_NAME },
  );
  return new Response(head ? null : body, { headers: { ...publicHeaders(), "Content-Type": "text/calendar; charset=utf-8" } });
}
