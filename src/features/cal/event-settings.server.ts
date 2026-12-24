// Server-only: what we keep about a Cal event that Cal has no field for (event_settings, 0023, 0024, 0026, 0034, 0037, 0043 and 0091).
import type { DB } from "@/server/db";
import type { EventFacts } from "./event-mail.server";
import { outsideLink, type EventAccess, type EventAccessKind, type EventMode, type OutsideRsvp } from "./types";

/** How people come, as an admin saved it (0037, E-9). The address is Cal's location. */
export type KeptPlace = { mode: EventMode; joinDetails: string | null };

/** Every event whose place was saved here, in one read. */
export const eventPlaces = (db: DB): ReadonlyMap<string, KeptPlace> =>
  new Map((db.prepare("select event_uid, mode, join_details from event_settings where mode is not null").all() as { event_uid: string; mode: EventMode; join_details: string | null }[])
    .map((r) => [r.event_uid, { mode: r.mode, joinDetails: r.mode === "in_person" ? null : r.join_details }]));

/** Puts back what was kept before a save Cal refused: its place, or none (read from Cal's text again). */
export function restorePlace(db: DB, uid: string, place: KeptPlace | undefined): void {
  if (place) return setPlace(db, uid, place);
  db.prepare("update event_settings set mode = null, join_details = null, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where event_uid = ?").run(uid);
}

export function setPlace(db: DB, uid: string, place: KeptPlace): void {
  db.prepare(
    `insert into event_settings (event_uid, mode, join_details) values (?, ?, ?)
     on conflict (event_uid) do update set mode = excluded.mode, join_details = excluded.join_details, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, place.mode, place.mode === "in_person" ? null : place.joinDetails);
}

/** Every members-only event's uid, in one read: lists check against it instead of asking once per event. */
export const membersOnlyUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings where members_only = 1").all() as { event_uid: string }[]).map((r) => r.event_uid));

/** Every draft's uid (audit A-39): only admins may open these. */
export const draftUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings where draft = 1").all() as { event_uid: string }[]).map((r) => r.event_uid));

/** Every event something is kept about here, in one read. */
export const settledUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings").all() as { event_uid: string }[]).map((r) => r.event_uid));

export function setDraft(db: DB, uid: string, on: boolean): void {
  db.prepare(
    `insert into event_settings (event_uid, draft) values (?, ?)
     on conflict (event_uid) do update set draft = excluded.draft, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, on ? 1 : 0);
}

/** What an event's people had last been told when it was made a draft (0091), so publishing it tells them what moved meanwhile. */
export function factsTold(db: DB, uid: string): EventFacts | undefined {
  const row = db.prepare("select told_facts from event_settings where event_uid = ?").get(uid) as { told_facts: string | null } | undefined;
  return row?.told_facts ? (JSON.parse(row.told_facts) as EventFacts) : undefined;
}
export function keepFactsTold(db: DB, uid: string, facts: EventFacts | null): void {
  db.prepare("update event_settings set told_facts = ? where event_uid = ?").run(facts && JSON.stringify(facts), uid);
}

export function setMembersOnly(db: DB, uid: string, on: boolean): void {
  db.prepare(
    `insert into event_settings (event_uid, members_only) values (?, ?)
     on conflict (event_uid) do update set members_only = excluded.members_only, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, on ? 1 : 0);
}

/** Every saved event's version, in one read. An event without one is at 0. */
export const eventVersions = (db: DB): ReadonlyMap<string, number> =>
  new Map((db.prepare("select event_uid, version from event_settings where version > 0").all() as { event_uid: string; version: number }[]).map((r) => [r.event_uid, r.version]));

/** One event's version, read now. */
export const eventVersion = (db: DB, uid: string): number =>
  (db.prepare("select version from event_settings where event_uid = ?").get(uid) as { version: number } | undefined)?.version ?? 0;

/**
 * Takes an event's next version for one save, only while `loaded` is still its version: of two saves made from the
 * same copy, one gets it. Null when the event has moved on. The number only goes up, also when the save then fails.
 */
export function claimVersion(db: DB, uid: string, loaded: number): number | null {
  // An event has no row until its first save here, which is the only one that may make it: a refused save writes nothing.
  if (loaded === 0) db.prepare("insert into event_settings (event_uid) values (?) on conflict (event_uid) do nothing").run(uid);
  const claimed = db.prepare(
    "update event_settings set version = version + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where event_uid = ? and version = ?",
  ).run(uid, loaded);
  return claimed.changes ? loaded + 1 : null;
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

/** Who each event is for, as an admin set it (SYE-54), in one read. */
export const eventAccess = (db: DB): ReadonlyMap<string, EventAccess> =>
  new Map((db.prepare("select event_uid, access, member_price, guest_price, pay_at_door, member_cents, guest_cents, sell_online from event_settings where access is not null").all() as {
    event_uid: string; access: EventAccessKind; member_price: string | null; guest_price: string | null; pay_at_door: number;
    member_cents: number | null; guest_cents: number | null; sell_online: number;
  }[])
    .map((r) => [r.event_uid, r.access !== "ticketed" ? { kind: r.access, memberPrice: null, guestPrice: null } : {
      kind: r.access, memberPrice: r.member_price, guestPrice: r.guest_price,
      ...(r.member_cents !== null ? { memberCents: r.member_cents } : {}), ...(r.guest_cents !== null ? { guestCents: r.guest_cents } : {}),
      ...(r.pay_at_door === 1 ? { atDoor: true as const } : {}), ...(r.sell_online === 1 ? { online: true as const } : {}),
    }]));

export function setAccess(db: DB, uid: string, access: EventAccess | null): void {
  const ticketed = access?.kind === "ticketed";
  db.prepare(
    `insert into event_settings (event_uid, access, member_price, guest_price, pay_at_door, member_cents, guest_cents, sell_online) values (?, ?, ?, ?, ?, ?, ?, ?)
     on conflict (event_uid) do update set access = excluded.access, member_price = excluded.member_price, guest_price = excluded.guest_price,
       pay_at_door = excluded.pay_at_door, member_cents = excluded.member_cents, guest_cents = excluded.guest_cents, sell_online = excluded.sell_online,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, access?.kind ?? null, ticketed ? access.memberPrice : null, ticketed ? access.guestPrice : null, ticketed && access.atDoor ? 1 : 0,
    ticketed ? access.memberCents ?? null : null, ticketed ? access.guestCents ?? null : null, ticketed && access.online ? 1 : 0);
}
