// The Guestbook's own rules beyond the access checks in src/server/policy.test.ts: the per-writer limit, the plain-text
// rules, what a reader is shown, and the order.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { conOf } from "@/features/directory/people";
import { decideGuestbookNote, deleteOwnGuestbookNote, guestbook, ownGuestbook, writeGuestbookNote } from "./guestbook.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let db: DB;
const as = (who: string): Ctx => ({ db, actor: { id: who, email: `${who}@x.test` } });
const slug = (who: string) => `m-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
function member(n: number, name: string): string {
  const who = id(n);
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, '2026-01-01', '2026-01-01')`).run(who, `${who}@x.test`);
  db.prepare("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Astoria', full_name = ? where id = ?").run(name, who);
  return who;
}

beforeEach(() => { db = openDb(":memory:"); });

describe("guestbook", () => {
  it("lets one writer leave at most 10 notes in 10 minutes", () => {
    const pen = member(900, "Pen");
    const owners = Array.from({ length: 11 }, (_, i) => member(901 + i, `Owner ${i}`));
    for (const o of owners.slice(0, 10)) writeGuestbookNote(as(pen), { slug: slug(o), body: "Hello" });
    expect(() => writeGuestbookNote(as(pen), { slug: slug(owners[10]), body: "Hello" })).toThrow(/try again later/);
  });

  it("keeps a note plain: trimmed, line breaks normalised and capped, no control or direction-override characters", () => {
    const [o, w] = [member(1, "Olive"), member(2, "Wren")];
    writeGuestbookNote(as(w), { slug: slug(o), body: "  Thank you,\r\nOlive!  " });
    expect(ownGuestbook(as(o)).pending.map((n) => n.body)).toEqual(["Thank you,\nOlive!"]);
    const x = member(3, "Xena");
    // A tab from a paste is a space.
    const y = member(4, "Yara");
    writeGuestbookNote(as(y), { slug: slug(o), body: "tab\there" });
    expect(ownGuestbook(as(o)).pending.map((n) => n.body)).toContain("tab here");
    for (const body of ["a\n\n\n\nb", "a\u2028b\u2029c\u2028d\u2028e", "c1\u0085here", "flip\u202Eit", "   ", 42]) {
      expect(() => writeGuestbookNote(as(x), { slug: slug(o), body })).toThrow();
    }
  });

  it("shows approved notes newest first; an unlisted writer's note only to the page's owner and admins; drops a writer no longer approved", () => {
    const [o, a, b, r] = [member(1, "Olive"), member(2, "Ada"), member(3, "Bea"), member(4, "Reader")];
    const admin = member(5, "Admin");
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(admin);
    for (const w of [a, b]) writeGuestbookNote(as(w), { slug: slug(o), body: `From ${w === a ? "Ada" : "Bea"}` });
    db.prepare("update guestbook_notes set created_at = '2026-01-01T00:00:00.000Z' where writer_id = ?").run(a);
    for (const n of ownGuestbook(as(o)).pending) decideGuestbookNote(as(o), { id: n.id, decision: "approve" });
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(b);
    const shown = guestbook(as(r), slug(o))!.notes;
    expect(shown.map((n) => n.body)).toEqual(["From Ada"]);
    expect(shown[0].writer.slug).toBe(slug(a).replace(/^m-/, "ada-"));
    for (const who of [o, admin]) {
      const all = guestbook(as(who), slug(o))!.notes;
      expect(all.map((n) => n.body)).toEqual(["From Bea", "From Ada"]);
      expect(all[0].writer).toEqual({ name: "Bea" });
    }
    expect(guestbook(as(b), slug(o))).toMatchObject({ notes: [{ body: "From Ada" }], mine: { body: "From Bea", shown: true } });
    db.prepare("update profiles set status = 'declined' where id = ?").run(a);
    expect(guestbook(as(r), slug(o))!.notes).toEqual([]);
    expect(guestbook(as(o), slug(o))!.notes.map((n) => n.body)).toEqual(["From Bea"]);
  });

  it("lists the notes she has left herself, wherever either has moved since, and she deletes them there", () => {
    const [o, w] = [member(1, "Olive"), member(2, "Wren")];
    writeGuestbookNote(as(w), { slug: slug(o), body: "Thank you" });
    db.prepare("update profiles set neighborhood = 'Greenpoint' where id = ?").run(w);
    db.prepare("update profiles set tier = 'guest' where id = ?").run(w);
    expect(guestbook(as(w), slug(o))).toBeNull();
    const mine = ownGuestbook(as(w));
    expect(mine).toMatchObject({ open: false, written: [{ body: "Thank you", to: "Olive", shown: false }] });
    expect(ownGuestbook(as(o)).written).toEqual([]);
    deleteOwnGuestbookNote(as(w), { id: mine.written[0]!.id });
    expect(ownGuestbook(as(w)).written).toEqual([]);
    expect(ownGuestbook(as(o)).pending).toEqual([]);
  });

  it("reads a constellation-only Guestbook only for members of her constellation", () => {
    const [o, near, far] = [member(1, "Olive"), member(2, "Near"), member(3, "Far")];
    const hoods = (db.prepare("select name from neighborhoods order by sort_order").all() as { name: string }[]).map((h) => h.name);
    const home = hoods.find((h) => conOf(h))!;
    const away = hoods.find((h) => conOf(h) && conOf(h) !== conOf(home))!;
    db.prepare("update profiles set neighborhood = ? where id in (?, ?)").run(home, o, near);
    db.prepare("update profiles set neighborhood = ? where id = ?").run(away, far);
    db.prepare("update profiles set guestbook_visibility = 'constellation' where id = ?").run(o);
    expect(guestbook(as(near), slug(o))).not.toBeNull();
    expect(guestbook(as(far), slug(o))).toBeNull();
  });

  it("leaves out of her own list what a writer who is no longer a member left: it could never show", () => {
    const [o, a, b] = [member(1, "Olive"), member(2, "Ada"), member(3, "Bea")];
    for (const w of [a, b]) writeGuestbookNote(as(w), { slug: slug(o), body: `From ${w === a ? "Ada" : "Bea"}` });
    decideGuestbookNote(as(o), { id: ownGuestbook(as(o)).pending.find((n) => n.body === "From Ada")!.id, decision: "approve" });
    db.prepare("update profiles set status = 'declined' where id in (?, ?)").run(a, b);
    expect(ownGuestbook(as(o))).toMatchObject({ open: true, pending: [], approved: [], declined: [] });
  });

  it("takes no note of invisible characters, and never sends the news of an approved note that is gone or declined again", () => {
    const [o, w] = [member(1, "Olive"), member(2, "Wren")];
    expect(() => writeGuestbookNote(as(w), { slug: slug(o), body: "\u200b" })).toThrow(/write a note first/);
    vi.stubEnv("NOTIFY_NEW", "on");
    const waiting = () => (db.prepare("select count(*) as n from notification_digest where topic like '%:approved'").get() as { n: number }).n;
    writeGuestbookNote(as(w), { slug: slug(o), body: "Hello" });
    const id = ownGuestbook(as(o)).pending[0]!.id;
    decideGuestbookNote(as(o), { id, decision: "approve" });
    expect(waiting()).toBe(1);
    decideGuestbookNote(as(o), { id, decision: "decline" });
    expect(waiting()).toBe(0);
    decideGuestbookNote(as(o), { id, decision: "approve" });
    expect(waiting()).toBe(1);
    deleteOwnGuestbookNote(as(w), { id });
    expect(waiting()).toBe(0);
    vi.unstubAllEnvs();
  });

  it("closes a Guestbook whose owner moves to the guest tier: she reads no notes and decides none", () => {
    const [o, w] = [member(1, "Olive"), member(2, "Wren")];
    writeGuestbookNote(as(w), { slug: slug(o), body: "Hello" });
    const [n] = ownGuestbook(as(o)).pending;
    db.prepare("update profiles set tier = 'guest' where id = ?").run(o);
    expect(ownGuestbook(as(o))).toMatchObject({ open: false, pending: [], approved: [], declined: [] });
    expect(() => decideGuestbookNote(as(o), { id: n.id, decision: "approve" })).toThrow(/paid membership/);
  });
});
