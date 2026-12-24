// A guest's link to her own RSVP (migration 0039, audit A-34, task E-15b): only its hash is kept, it works once and
// only until its time, using it retires every link she holds for the event, and her account's deletion takes them.
import { describe, expect, it } from "vitest";
import { beforeAccountDelete } from "@/server/account-delete";
import { openDb, type DB } from "@/server/db";
import { hashToken } from "@/features/member-links/member-links.server";
import { extendGuestLinks, guestLink, mintGuestLink, releaseGuestLink, takeGuestLink } from "./guest-links.server";

const T0 = Date.UTC(2026, 11, 6, 12);
const HOUR = 3_600_000;
const rows = (db: DB) => db.prepare("select event_uid, business, email, token_hash, used_at from guest_rsvp_links order by id").all() as
  { event_uid: string; business: string | null; email: string; token_hash: string; used_at: number | null }[];

describe("a guest's RSVP link", () => {
  it("keeps only the token's hash, with her address in lower case", () => {
    const db = openDb(":memory:");
    const token = mintGuestLink(db, "evt1", "acme", " Vi@X.test ", T0 + HOUR, T0);
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(rows(db)).toEqual([{ event_uid: "evt1", business: "acme", email: "vi@x.test", token_hash: hashToken(token), used_at: null }]);
    expect(JSON.stringify(rows(db))).not.toContain(token);
    expect(guestLink(db, token, T0)).toMatchObject({ event_uid: "evt1", business: "acme", email: "vi@x.test" });
  });

  it("opens nothing for a wrong, malformed or expired token", () => {
    const db = openDb(":memory:");
    const token = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    expect(guestLink(db, `${token}x`, T0)).toBeUndefined();
    for (const bad of [undefined, 42, "", "short", "a b c d e f g h i j k l m n o p"]) expect(guestLink(db, bad, T0)).toBeUndefined();
    expect(guestLink(db, token, T0 + HOUR - 1)).toBeDefined();
    expect(guestLink(db, token, T0 + HOUR)).toBeUndefined();
  });

  it("works once, and using one retires every link she holds for that event, not another event's or another guest's", () => {
    const db = openDb(":memory:");
    const first = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    const second = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    const other = mintGuestLink(db, "evt2", undefined, "vi@x.test", T0 + HOUR, T0);
    const hers = mintGuestLink(db, "evt1", undefined, "bea@x.test", T0 + HOUR, T0);
    const link = guestLink(db, second, T0)!;
    expect(takeGuestLink(db, link, T0)).toBe(T0);
    expect(takeGuestLink(db, link, T0)).toBeNull();
    expect(guestLink(db, first, T0)).toBeUndefined();
    expect(guestLink(db, second, T0)).toBeUndefined();
    expect(guestLink(db, other, T0)).toBeDefined();
    expect(guestLink(db, hers, T0)).toBeDefined();
  });

  it("can't be used once it has run out, even when it was read just before", () => {
    const db = openDb(":memory:");
    const token = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    const link = guestLink(db, token, T0)!;
    expect(takeGuestLink(db, link, T0 + HOUR)).toBeNull();
    expect(rows(db)[0].used_at).toBeNull();
  });

  it("is given back, with every link the use retired, when the change it was for failed", () => {
    const db = openDb(":memory:");
    const first = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    const second = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    const link = guestLink(db, second, T0)!;
    const stamp = takeGuestLink(db, link, T0 + 1)!;
    expect(guestLink(db, first, T0 + 2)).toBeUndefined();
    expect(guestLink(db, second, T0 + 2)).toBeUndefined();
    releaseGuestLink(db, link, stamp);
    expect(guestLink(db, first, T0 + 2)).toBeDefined();
    expect(guestLink(db, second, T0 + 2)).toBeDefined();
  });

  it("lasts until the event's end, and its new end once it moves; links past their time go when the next one is made", () => {
    const db = openDb(":memory:");
    const token = mintGuestLink(db, "evt1", undefined, "vi@x.test", T0 + HOUR, T0);
    extendGuestLinks(db, "evt1", T0 + 3 * HOUR);
    expect(guestLink(db, token, T0 + 2 * HOUR)).toBeDefined();
    expect(guestLink(db, token, T0 + 3 * HOUR)).toBeUndefined();
    mintGuestLink(db, "evt2", undefined, "bea@x.test", T0 + 5 * HOUR, T0 + 4 * HOUR);
    expect(rows(db).map((r) => r.email)).toEqual(["bea@x.test"]);
  });

  it("goes with her account", () => {
    const db = openDb(":memory:");
    mintGuestLink(db, "evt1", undefined, "Vi@x.test", T0 + HOUR, T0);
    mintGuestLink(db, "evt1", undefined, "bea@x.test", T0 + HOUR, T0);
    beforeAccountDelete(db, { id: "00000000-0000-4000-8000-000000000001", email: "VI@x.test" });
    expect(rows(db).map((r) => r.email)).toEqual(["bea@x.test"]);
  });
});
