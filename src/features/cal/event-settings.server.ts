// Server-only: what we keep about a Cal event that Cal has no field for (event_settings, 0023 and 0024).
import type { DB } from "@/server/db";
import { outsideLink, type OutsideRsvp } from "./types";

/** Every members-only event's uid, in one read: lists check against it instead of asking once per event. */
export const membersOnlyUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings where members_only = 1").all() as { event_uid: string }[]).map((r) => r.event_uid));

export function setMembersOnly(db: DB, uid: string, on: boolean): void {
  db.prepare(
    `insert into event_settings (event_uid, members_only) values (?, ?)
     on conflict (event_uid) do update set members_only = excluded.members_only, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, on ? 1 : 0);
}

/** Where each event with an outside RSVP takes it, in one read. A stored link is checked again before it can be shown. */
export const outsideRsvps = (db: DB): ReadonlyMap<string, OutsideRsvp> => {
  const rows = db.prepare("select event_uid, rsvp_url, luma_id from event_settings where rsvp_url is not null").all() as { event_uid: string; rsvp_url: string; luma_id: string | null }[];
  return new Map(rows.flatMap((r) => {
    const link = outsideLink(r.rsvp_url);
    return link ? [[r.event_uid, { ...link, lumaId: link.place === "luma" ? r.luma_id : null }] as const] : [];
  }));
};

/** null puts RSVPs back on our site. */
export function setOutsideRsvp(db: DB, uid: string, rsvp: OutsideRsvp | null): void {
  db.prepare(
    `insert into event_settings (event_uid, rsvp_url, luma_id) values (?, ?, ?)
     on conflict (event_uid) do update set rsvp_url = excluded.rsvp_url, luma_id = excluded.luma_id, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, rsvp?.url ?? null, rsvp?.lumaId ?? null);
}
