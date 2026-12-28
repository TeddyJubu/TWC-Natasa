// Server-only: a guest's link to her own RSVP (migration 0039; audit A-34, task E-15b). Her RSVP otherwise belongs to
// the one browser that sent it; this link, emailed to the address she gave, lets her see and change her answer
// anywhere. Only the token's SHA-256 is kept (the member links' hashing). A link changes her answer once: using it
// retires every link she holds for the event, and the change emails her a fresh one. It lasts until the event ends.
import { randomBytes } from "node:crypto";
import { hashToken } from "@/features/member-links/member-links.server";
import { tx, type DB } from "@/server/db";

export type GuestLink = { id: number; event_uid: string; business: string | null; email: string };

const address = (email: string) => email.trim().toLowerCase();

/** A new link for her answer to this event, until `expiresAt`; links past their time go first (the table holds addresses). */
export function mintGuestLink(db: DB, eventUid: string, business: string | undefined, email: string, expiresAt: number, now = Date.now()): string {
  const token = randomBytes(32).toString("base64url");
  tx(db, () => {
    db.prepare("delete from guest_rsvp_links where expires_at <= ?").run(now);
    db.prepare("insert into guest_rsvp_links (event_uid, business, email, token_hash, created_at, expires_at) values (?, ?, ?, ?, ?, ?)")
      .run(eventUid, business ?? null, address(email), hashToken(token), now, expiresAt);
  });
  return token;
}

/** The link a token names while it can still be used: not used, not past its time. */
export function guestLink(db: DB, token: unknown, now = Date.now()): GuestLink | undefined {
  if (typeof token !== "string" || !/^[\w-]{20,100}$/.test(token)) return undefined;
  return db.prepare("select id, event_uid, business, email from guest_rsvp_links where token_hash = ? and used_at is null and expires_at > ?")
    .get(hashToken(token), now) as GuestLink | undefined;
}

/**
 * Uses a link: every link she holds for the event is retired with it. Its stamp, to give them back with
 * (`releaseGuestLink`) if the change fails; null when it was already used (two tabs) or has run out meanwhile.
 */
export function takeGuestLink(db: DB, link: GuestLink, now = Date.now()): number | null {
  return tx(db, () => {
    const taken = db.prepare("update guest_rsvp_links set used_at = ? where id = ? and used_at is null and expires_at > ?").run(now, link.id, now);
    if (!taken.changes) return null;
    db.prepare("update guest_rsvp_links set used_at = ? where event_uid = ? and email = ? and used_at is null").run(now, link.event_uid, link.email);
    return now;
  });
}

/** Gives back the links one use retired, when the change it was for never happened. */
export function releaseGuestLink(db: DB, link: GuestLink, stamp: number): void {
  db.prepare("update guest_rsvp_links set used_at = null where event_uid = ? and email = ? and used_at = ?").run(link.event_uid, link.email, stamp);
}

/**
 * An event moved: a member's guest invitations still waiting on it (SYE-70; member_links of purpose 'guest') open until
 * its new start. A withdrawn, used or lapsed one stays shut.
 */
export function extendGuestInvitations(db: DB, eventUid: string, startsAt: number, now = Date.now()): void {
  if (!Number.isFinite(startsAt)) return;
  const at = new Date(now).toISOString();
  db.prepare(`update member_links set expires_at = ? where purpose = 'guest' and used_at is null and expires_at > ?
    and id in (select link_id from guest_invitations where event_uid = ? and accepted_at is null)`).run(new Date(startsAt).toISOString(), at, eventUid);
}

/** The friends invited to an event who haven't accepted yet (Bring a guest), while their member is approved (else the link opens nothing): each hears of its move or its cancel. */
export const invitedGuests = (db: DB, eventUid: string) =>
  db.prepare(`select g.id, g.guest_name as name, g.guest_email as email from guest_invitations g join profiles p on p.id = g.member_id
    where g.event_uid = ? and g.accepted_at is null and p.status = 'approved' order by g.created_at, g.id`)
    .all(eventUid) as { id: string; name: string; email: string }[];
/** The members whose friend's invitation to an event still waits: a cancel tells them too, on its list or not. */
export const inviters = (db: DB, eventUid: string) =>
  db.prepare(`select coalesce(p.full_name, '') as name, u.email from guest_invitations g join "user" u on u.id = g.member_id join profiles p on p.id = u.id
    where g.event_uid = ? and g.accepted_at is null and p.status = 'approved' order by g.created_at, g.id`).all(eventUid) as { name: string; email: string }[];

/** An event moved: the links still open for it last until its new end. */
export function extendGuestLinks(db: DB, eventUid: string, endsAt: number): void {
  if (Number.isFinite(endsAt)) db.prepare("update guest_rsvp_links set expires_at = ? where event_uid = ? and used_at is null").run(endsAt, eventUid);
}
