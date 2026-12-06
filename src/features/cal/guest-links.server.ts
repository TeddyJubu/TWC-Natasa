// Server-only: a guest's link to her own RSVP (migration 0038; audit A-34, task E-15b). Her RSVP otherwise belongs to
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
      .run(eventUid, business ?? null, address(email), hashToken(token), now, Math.max(expiresAt, now + 60_000));
  });
  return token;
}

/** The link a token names while it can still be used: not used, not past its time. */
export function guestLink(db: DB, token: unknown, now = Date.now()): GuestLink | undefined {
  if (typeof token !== "string" || !/^[\w-]{20,100}$/.test(token)) return undefined;
  return db.prepare("select id, event_uid, business, email from guest_rsvp_links where token_hash = ? and used_at is null and expires_at > ?")
    .get(hashToken(token), now) as GuestLink | undefined;
}

/** Uses a link: every link she holds for the event is retired with it. False when it was already used (two tabs). */
export function useGuestLink(db: DB, link: GuestLink, now = Date.now()): boolean {
  return tx(db, () => {
    const taken = db.prepare("update guest_rsvp_links set used_at = ? where id = ? and used_at is null").run(now, link.id);
    if (!taken.changes) return false;
    db.prepare("update guest_rsvp_links set used_at = ? where event_uid = ? and email = ? and used_at is null").run(now, link.event_uid, link.email);
    return true;
  });
}
