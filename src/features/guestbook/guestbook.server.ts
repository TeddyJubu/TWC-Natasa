// Server-only: the Guestbook (Nataša's spec §3, §5.5, §11). A member leaves a short plain-text note on another member's
// profile; nobody but the two of them sees it until the profile's owner approves it, and she can decline it or remove
// it later. The writer can delete her own; an admin can remove any (audit_log, `guestbook.remove`). Only approved
// members and admins read anything, only listed members' Guestbooks are read, and her Guestbook tab's visibility
// (the Lexicon's values and canSee(), "everyone" read as "members" until the switch) applies to every read.
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireSession, type SignedIn } from "@/server/guard";
import { HttpError, rateLimit } from "@/server/request";
import { bad, blank, isObject } from "@/server/validate";
import { logAudit } from "@/server/audit-log";
import { retireEmails } from "@/server/outbox";
import { may, readsDirectory } from "@/server/entitlements";
import { constellationOf, reachOf, type Reach } from "@/server/reach";
import { tierHas } from "@/features/membership/plans";
import { catalogueFromSlug, memberSlug } from "@/features/members/map";
import { canSee, type Reader } from "@/features/lexicon/lexicon.server";
import { VISIBILITIES, type Tier, type Visibility } from "@/features/lexicon/prompts";
import { NOTE_MAX, type GuestbookDecision, type GuestbookNote, type GuestbookView, type OwnGuestbook, type WrittenNote } from "./types";
import { approvedTopic, guestbookTopic, tellGuestbookApproved, tellGuestbookWaiting } from "@/features/notifications/tell.server";

type Owner = { id: string; neighborhood: string | null; tier: Tier; guestbook_visibility: Visibility };
type NoteRow = { id: number; body: string; created_at: string; status: string; writer_id: string; full_name: string | null; catalogue_number: number | null; listed: number };


/** 10 notes per writer per 10 minutes. */
const writes = rateLimit(10, 10 * 60 * 1000);

/** The reader, when she may read members at all (an approved member or an admin); null otherwise. */
function readerOf(db: DB, actor: Ctx["actor"]): Reader | null {
  if (!actor) return null;
  const admin = isAdmin(db, actor);
  if (!admin && !isMember(db, actor.id)) return null;
  return { id: actor.id, admin, con: constellationOf(db, actor.id), reach: reachOf(db, actor) };
}

/** The profile behind a slug: a listed member, or the reader herself (her own page). */
function ownerBySlug(db: DB, reader: Reader, slug: unknown): Owner | undefined {
  const n = typeof slug === "string" ? catalogueFromSlug(slug) : null;
  if (n === null) return undefined;
  return db.prepare(`select id, neighborhood, tier, guestbook_visibility from profiles where catalogue_number = ? and status = 'approved' and (directory_visible = 1 or id = ?)`)
    .get(n, reader.id) as Owner | undefined;
}

const readable = (db: DB, reader: Reader, owner: Owner) =>
  tierHas(owner.tier, "guestbook") && canSee(reader, { id: owner.id, con: constellationOf(db, owner.id) }, owner.guestbook_visibility);

const NOTES = `select n.id, n.body, n.created_at, n.status, n.writer_id, p.full_name, p.catalogue_number,
  (p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null) as listed
  from guestbook_notes n left join profiles p on p.id = n.writer_id`;

/** `reach`: the writers whose pages this reader can open; another's name carries no link. */
function note(r: NoteRow, reach: Reach): GuestbookNote {
  const name = (r.full_name ?? "").trim() || "A member";
  const slug = r.listed && r.writer_id !== null && reach(r.writer_id) ? memberSlug({ name, catalogueNumber: r.catalogue_number ?? undefined }) : undefined;
  return { id: r.id, body: r.body, at: r.created_at, writer: { name, ...(slug && { slug }) } };
}

/**
 * A profile's Guestbook tab, or null when the reader may not see it (not a member or admin, not a listed member's
 * page, a guest-tier profile, or the tab's visibility). Shown: approved notes whose writer is still an approved member,
 * and, to anyone but the page's owner and admins, only while the writer is listed in the directory: an unlisted member's
 * name and words reach nobody else (her own note she sees as `mine`).
 */
export function guestbook({ db, actor }: Ctx, slug: unknown): GuestbookView | null {
  const reader = readerOf(db, actor);
  if (!reader) return null;
  const owner = ownerBySlug(db, reader, slug);
  if (!owner || !readable(db, reader, owner)) return null;
  const own = owner.id === reader.id;
  if (!own && !readsDirectory(db, actor)) return null;
  const notes = (db.prepare(`${NOTES} where n.owner_id = ? and n.status = 'approved' and p.status = 'approved' order by n.created_at desc, n.id desc`)
    .all(owner.id) as NoteRow[]).filter((r) => r.listed || own || reader.admin).map((r) => note(r, reader.reach));
  const mineRow = own ? undefined : db.prepare("select id, body, status from guestbook_notes where owner_id = ? and writer_id = ?")
    .get(owner.id, reader.id) as { id: number; body: string; status: string } | undefined;
  const writer = !own && isMember(db, reader.id) && may(db, actor, "guestbook");
  return {
    notes,
    ...(mineRow && { mine: { id: mineRow.id, body: mineRow.body, shown: mineRow.status === "approved" } }),
    canWrite: writer && !mineRow,
    canRemove: reader.admin,
    own,
  };
}

/** The owner of a Guestbook: an approved member, her own only; anyone else is refused. */
function ownerOf(db: DB, actor: Ctx["actor"]): { me: SignedIn; tier: Tier; visibility: Visibility } {
  const me = requireSession(actor);
  if (!isMember(db, me.id)) throw new AccessError("Members only.");
  const row = db.prepare("select tier, guestbook_visibility from profiles where id = ?").get(me.id) as { tier: Tier; guestbook_visibility: Visibility } | undefined;
  if (!row) throw new AccessError("We couldn’t find your profile.", 404);
  return { me, tier: row.tier, visibility: row.guestbook_visibility };
}

/** The notes she has left on others' pages, newest first, wherever she or they have moved since: each is hers to delete. */
const writtenBy = (db: DB, id: string): WrittenNote[] => (db.prepare(`select n.id, n.body, n.created_at as at, n.status, p.full_name from guestbook_notes n
  join profiles p on p.id = n.owner_id where n.writer_id = ? order by n.created_at desc, n.id desc`).all(id) as { id: number; body: string; at: string; status: string; full_name: string | null }[])
  .map((r) => ({ id: r.id, body: r.body, at: r.at, to: (r.full_name ?? "").trim() || "A member", shown: r.status === "approved" }));

/**
 * Her own Guestbook: who may read it, every note left for her, by state, and those she has left. An approved member's own
 * only; on the guest tier hers is closed and lists none left for her. A note whose writer is no longer a member is left
 * out, as her page leaves it out: there is nothing to approve that could show.
 */
export function ownGuestbook({ db, actor }: Ctx): OwnGuestbook {
  const { me, tier, visibility } = ownerOf(db, actor);
  if (!tierHas(tier, "guestbook")) return { visibility, open: false, pending: [], approved: [], declined: [], written: writtenBy(db, me.id) };
  const all = db.prepare(`${NOTES} where n.owner_id = ? and p.status = 'approved' order by n.created_at desc, n.id desc`).all(me.id) as NoteRow[];
  const reach = reachOf(db, me);
  const by = (status: string) => all.filter((r) => r.status === status).map((r) => note(r, reach));
  return { visibility, open: true, pending: by("pending"), approved: by("approved"), declined: by("declined"), written: writtenBy(db, me.id) };
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
/** Plain text: a tab from a paste is a space, no other control or bidi-override characters, at most three line breaks, trimmed, at most NOTE_MAX. */
function noteText(v: unknown): string {
  const pasted = typeof v === "string" ? v.replace(/\t/g, " ") : v;
  if (typeof pasted !== "string" || CONTROL.test(pasted)) throw bad("note");
  const t = pasted.replace(/\r\n?|[\u2028\u2029]/g, "\n").trim();
  if (blank(t)) throw new AccessError("Please write a note first.", 400);
  if ((t.match(/\n/g) ?? []).length > 3) throw new AccessError("Please keep your note to a few lines.", 400);
  if ([...t].length > NOTE_MAX) throw new AccessError(`Please keep your note to ${NOTE_MAX} characters.`, 400);
  return t;
}

/** A member (approved, on a paid tier) leaves a note on another listed member's profile whose Guestbook she may read. */
export function writeGuestbookNote({ db, actor }: Ctx, input: unknown): GuestbookView {
  const me = requireSession(actor);
  if (!isMember(db, me.id)) throw new AccessError("Members only.");
  if (!isObject(input) || Object.keys(input).some((k) => k !== "slug" && k !== "body")) throw bad("note");
  const reader = readerOf(db, actor)!;
  const owner = ownerBySlug(db, reader, input.slug);
  if (!owner || !readable(db, reader, owner)) throw new AccessError("We couldn’t find that member.", 404);
  if (owner.id === me.id) throw new AccessError("You can’t leave a note on your own page.", 400);
  if (!may(db, me, "guestbook")) throw new AccessError("Guestbook notes come with a paid membership.", 403, "TIER_LOCKED");
  const body = noteText(input.body);
  if (!writes(me.id)) throw new HttpError("You’ve left a lot of notes just now. Please try again later.", 429);
  if (db.prepare("select 1 from guestbook_notes where owner_id = ? and writer_id = ?").get(owner.id, me.id)) {
    throw new AccessError("You’ve already left her a note. Delete it to write a new one.", 409);
  }
  tx(db, () => {
    db.prepare("insert into guestbook_notes (owner_id, writer_id, body) values (?, ?, ?)").run(owner.id, me.id, body);
    tellGuestbookWaiting(db, owner.id, me.id);
  });
  return guestbook({ db, actor }, input.slug)!;
}

/** A note is gone: the mail that it waits for her yes, and the one that it was approved, are never sent. */
const retireNoteMails = (db: DB, owner: string, writer: string) => {
  retireEmails(db, guestbookTopic(owner, writer));
  retireEmails(db, approvedTopic(owner, writer));
};

const noteId = (input: unknown): number => {
  const id = isObject(input) ? input.id : undefined;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw bad("note");
  return id;
};

/** The writer deletes her own note, whatever its state. */
export function deleteOwnGuestbookNote({ db, actor }: Ctx, input: unknown): { ok: true } {
  const me = requireSession(actor);
  const id = noteId(input);
  return tx(db, () => {
    const note = db.prepare("delete from guestbook_notes where id = ? and writer_id = ? returning owner_id").get(id, me.id) as { owner_id: string } | undefined;
    if (!note) throw new AccessError("We couldn’t find that note.", 404);
    retireNoteMails(db, note.owner_id, me.id);
    return { ok: true as const };
  });
}

/** The profile's owner approves or declines a note left for her; declining an approved one removes it from her page. */
export function decideGuestbookNote({ db, actor }: Ctx, input: unknown): OwnGuestbook {
  const { me, tier } = ownerOf(db, actor);
  if (!tierHas(tier, "guestbook")) throw new AccessError("The Guestbook comes with a paid membership.", 403, "TIER_LOCKED");
  const id = noteId(input);
  const decision = isObject(input) ? input.decision : undefined;
  if (decision !== "approve" && decision !== "decline") throw bad("decision");
  const status = (decision as GuestbookDecision) === "approve" ? "approved" : "declined";
  tx(db, () => {
    const was = db.prepare("select status, writer_id from guestbook_notes where id = ? and owner_id = ?").get(id, me.id) as { status: string; writer_id: string } | undefined;
    const done = db.prepare("update guestbook_notes set status = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ? and owner_id = ?").run(status, id, me.id);
    if (!done.changes) throw new AccessError("We couldn’t find that note.", 404);
    if (status === "approved" && was?.status !== "approved") tellGuestbookApproved(db, id);
    // Taken off her page again before its news was sent: nothing says it shows.
    if (status === "declined" && was) retireEmails(db, approvedTopic(me.id, was.writer_id));
  });
  return ownGuestbook({ db, actor });
}

/** Who may read her Guestbook tab. */
export function setGuestbookVisibility({ db, actor }: Ctx, input: unknown): OwnGuestbook {
  const { me } = ownerOf(db, actor);
  const v = isObject(input) ? input.visibility : undefined;
  if (!(VISIBILITIES as readonly unknown[]).includes(v)) throw bad("visibility");
  const done = db.prepare("update profiles set guestbook_visibility = ? where id = ?").run(v as Visibility, me.id);
  if (!done.changes) throw new AccessError("We couldn’t find your profile.", 404);
  return ownGuestbook({ db, actor });
}

/** A note as it shows on a member's page, and whose page it is on. */
export type ClubNote = GuestbookNote & { page: { id: string; name: string } };

/**
 * Admins only: the notes on every listed member's Guestbook, newest first, each read through `guestbook()` as her page
 * shows it to an admin. A Guestbook set to hidden is left out whoever is asking, the admin's own included.
 */
export function adminGuestbookNotes(c: Ctx): ClubNote[] {
  requireAdmin(c.db, c.actor);
  const owners = c.db.prepare(
    `select id, full_name, catalogue_number from profiles p where status = 'approved' and directory_visible = 1 and catalogue_number is not null
     and guestbook_visibility <> 'hidden' and exists (select 1 from guestbook_notes n where n.owner_id = p.id and n.status = 'approved')`,
  ).all() as { id: string; full_name: string; catalogue_number: number }[];
  return owners
    .flatMap((o) => (guestbook(c, String(o.catalogue_number))?.notes ?? []).map((n) => ({ ...n, page: { id: o.id, name: o.full_name || "A member" } })))
    .sort((a, b) => (a.at === b.at ? b.id - a.id : a.at < b.at ? 1 : -1));
}

/** Admins only: removes any note, with one audit_log row (ids only) in the same transaction. */
export function adminRemoveGuestbookNote({ db, actor }: Ctx, input: unknown): { ok: true } {
  const admin: SignedIn = requireAdmin(db, actor);
  const id = noteId(input);
  return tx(db, () => {
    const row = db.prepare("select owner_id, writer_id, status from guestbook_notes where id = ?").get(id) as { owner_id: string; writer_id: string; status: string } | undefined;
    if (!row) throw new AccessError("We couldn’t find that note.", 404);
    db.prepare("delete from guestbook_notes where id = ?").run(id);
    retireNoteMails(db, row.owner_id, row.writer_id);
    logAudit(db, { actor: admin.id, kind: "guestbook.remove", subject: { type: "guestbook_note", id: String(id) }, detail: { owner: row.owner_id, writer: row.writer_id, status: row.status } });
    return { ok: true as const };
  });
}
