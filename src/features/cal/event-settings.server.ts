// Server-only: what we keep about a Cal event that Cal has no field for (event_settings, 0023).
import type { DB } from "@/server/db";

/** Every members-only event's uid, in one read: lists check against it instead of asking once per event. */
export const membersOnlyUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings where members_only = 1").all() as { event_uid: string }[]).map((r) => r.event_uid));

export function setMembersOnly(db: DB, uid: string, on: boolean): void {
  db.prepare(
    `insert into event_settings (event_uid, members_only) values (?, ?)
     on conflict (event_uid) do update set members_only = excluded.members_only, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, on ? 1 : 0);
}
