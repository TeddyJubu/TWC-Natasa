// The club's real members and leads as the design canvas shows them. Member data, so none of it is in this
// (public) repository: the list and the photos live on the server in `${DATA_DIR}/roster/` (roster.json + the photo
// files it names; README "Roster"), never under public/ or src/, so nothing ships in the open /assets bundle.
// Who sees it: approved members and admins, and, while the private preview's SITE_PIN is on, anyone past the PIN
// (owner's decision, 2026-12-19, over 2026-12-01's members only). The gate (src/server/site-pin.ts) answers before this
// code runs: neither rosterFn nor /media/roster is in pin-open.ts. Lifting the PIN closes it to visitors again.
// A member on the free (guest) tier gets the entries of her own constellation (an entry's is its account's now) and the founder (owner's request, 2026-12-24:
// free members see their own constellation, paid ones all; reach.ts), and the leads by name.
// The founder and the leads are named to a visitor only once they agreed (`consent` in roster.json, a list of full
// names; nobody by default), PIN or not. A photo is a 404 for anyone who doesn't get its entry.
// Each entry follows the member it names (owner's answer to question 29, audit A-30): it carries her account's `email`,
// and shows only while that account is an approved member listed in the directory. Declined, unlisted, deleted or
// never keyed, she is off every chart, card and seat, and her photo is a 404, with no edit to the file. During the
// preview only, an entry never keyed shows too (owner, 2026-12-19: everyone who hasn't opted out), unless an account in
// her name isn't approved and listed; it never names a lead.
// A reader who may open her page (/members/:slug: the directory on her tier, or her own) also gets its address.
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "@/server/context.server";
import { dataDir, type DB } from "@/server/db";
import { may, readsDirectory } from "@/server/entitlements";
import { constellationOf, reachOf } from "@/server/reach";
import { sitePinOn } from "@/server/config";
import { isAdmin, isMember, type Actor } from "@/server/guard";
import { imageResponse, notFound, notModified } from "@/server/media";
import { memberSlug } from "@/features/members/map";
import { conOfShort } from "@/features/directory/constellations";

export type Constellation = "NB" | "WQ" | "SB" | "UP" | "DT";
export type RosterMember = {
  name: string;
  /** The neighborhood, as named on the constellation chart. */
  hood: string;
  constellation: Constellation;
  /** `/media/roster/<file>`, served only to viewers who may see the roster. */
  photo: string;
  role?: string;
  business?: string;
  founder?: boolean;
  line?: string;
  /** Her field of work, on its own line of her card. */
  industry?: string;
  /** The admin-only flag on her account (profiles.founding); roster.json's own `founding` counts only for an entry with no account
   *  (owner's answer, 2026-12-24: every woman on the preview's cards is a founding member). */
  founding?: boolean;
  /** Her page's address (/members/:slug), only for a reader who can open it. Read from her account, never from roster.json. */
  profile?: string;
};
export type Roster = { members: RosterMember[]; /** Who leads each constellation, by name; "" for a taken seat whose holder hasn't agreed to be named to this viewer. */ leads: Partial<Record<Constellation, string>> };

type Stored = { consent?: unknown; leads?: Roster["leads"]; members?: (Omit<RosterMember, "photo" | "profile" | "founding"> & { file: string; email?: unknown; founding?: unknown })[] };
type Entry = NonNullable<Stored["members"]>[number];
const FILE = /^[a-z0-9-]+\.webp$/;
const dir = () => join(dataDir(), "roster");

function stored(): Stored {
  try {
    return JSON.parse(readFileSync(join(dir(), "roster.json"), "utf8")) as Stored;
  } catch {
    return {}; // no roster on this server yet: the pages draw open seats
  }
}

/** The addresses of approved members listed in the directory, lower case: the only entries the roster shows. */
function listedEmails(db: DB): Set<string> {
  return new Set((db.prepare(`select lower(u.email) as email from "user" u join profiles p on p.id = u.id
    where p.status = 'approved' and p.directory_visible = 1`).all() as { email: string }[]).map((r) => r.email));
}

/** The file's entries that follow a listed member, and the leads among them. A lead is named by name, so she is named
 *  only while no entry left out carries that name: a listed namesake never names a lead who switched off. Otherwise
 *  her seat is only taken (""). */
function shown(db: DB, s: Stored): { entries: Entry[]; leads: Roster["leads"] } {
  const listed = listedEmails(db);
  const all = s.members ?? [];
  const entries = all.filter((m) => FILE.test(m.file) && typeof m.email === "string" && listed.has(m.email.trim().toLowerCase()));
  const names = new Set(entries.map((m) => m.name));
  const hidden = new Set(all.filter((m) => !entries.includes(m)).map((m) => m.name));
  return { entries, leads: Object.fromEntries(Object.entries(s.leads ?? {}).map(([con, name]) => [con, name && names.has(name) && !hidden.has(name) ? name : ""])) };
}

/** A name as an unkeyed entry is matched on: its first and last word, without case or accents. Loose on purpose: a
 *  namesake's account may hide her card (her `email` in the file settles it), but a middle name never un-hides one. */
function nameKey(name: string): string {
  const words = name.normalize("NFKD").replace(/[^\p{L}\s]/gu, "").toLowerCase().trim().split(/\s+/);
  return `${words[0]} ${words.at(-1)}`;
}

/** The preview's extra entries: never keyed to an account, and no account in her name, the one she signed up with or
 *  the one on her profile, is unlisted or not approved. */
function unkeyed(db: DB, s: Stored): Entry[] {
  const off = new Set((db.prepare(`select u.name as account, p.full_name as profile from "user" u join profiles p on p.id = u.id
    where not (p.status = 'approved' and p.directory_visible = 1)`).all() as { account: string; profile: string }[]).flatMap((r) => [nameKey(r.account), nameKey(r.profile)]));
  return (s.members ?? []).filter((m) => FILE.test(m.file) && m.email === undefined && !off.has(nameKey(m.name)));
}

/** Every account's id by its address, lower case: who an entry's `email` names. */
const accountIds = (db: DB) =>
  new Map((db.prepare(`select id, lower(email) as email from "user"`).all() as { id: string; email: string }[]).map((r) => [r.email, r.id]));

/** The entries this reader gets, in the file's order: for a member, those her plan reaches. A visitor past the PIN gets no founder: she is named by consent. */
function entriesFor(db: DB, actor: Actor, s: Stored): Entry[] {
  const member = canSeeRoster(db, actor), preview = sitePinOn();
  if (!member && !preview) return [];
  const seen = new Set([...shown(db, s).entries, ...(preview ? unkeyed(db, s) : [])]);
  const of = (s.members ?? []).filter((m) => seen.has(m));
  if (!member) return of.filter((m) => !m.founder);
  if (!actor || may(db, actor, "citywideDirectory")) return of;
  const own = constellationOf(db, actor.id), ids = accountIds(db);
  // Where a keyed member lives now is her account's word, not the file's; only an entry with no account has the file's alone.
  const conOfEntry = (m: Entry) => {
    const id = typeof m.email === "string" ? ids.get(m.email.trim().toLowerCase()) : undefined;
    return id ? constellationOf(db, id) : conOfShort(m.constellation);
  };
  return of.filter((m) => m.founder || (own !== undefined && conOfEntry(m) === own));
}

/** What leaves the server of each entry, field by field: never the email, nor anything else typed into the file. */
function toMembers(db: DB, entries: Entry[], open = new Map<string, string>()): RosterMember[] {
  const founding = new Set((db.prepare(`select lower(u.email) as email from "user" u join profiles p on p.id = u.id where p.founding = 1`)
    .all() as { email: string }[]).map((r) => r.email));
  return entries.map((m) => {
    const email = typeof m.email === "string" ? m.email.trim().toLowerCase() : "", profile = open.get(email);
    return {
      name: m.name, hood: m.hood, constellation: m.constellation, photo: `/media/roster/${m.file}`,
      ...(m.role && { role: m.role }), ...(m.business && { business: m.business }), ...(m.line && { line: m.line }),
      ...(m.industry && { industry: m.industry }), ...(m.founder && { founder: true }),
      ...((m.email === undefined ? m.founding === true : founding.has(email)) && { founding: true }), ...(profile && { profile }),
    };
  });
}

/** Each listed member's page address by her account's address, lower case: the pages this reader can open (as
 *  `lexiconProfile` decides: with the directory, every listed member's within her reach, else only her own). */
function pages(db: DB, actor: Actor): Map<string, string> {
  const all = readsDirectory(db, actor), reach = reachOf(db, actor);
  const rows = db.prepare(`select p.id, lower(u.email) as email, p.full_name as name, p.catalogue_number as n from "user" u join profiles p on p.id = u.id
    where p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null`).all() as { id: string; email: string; name: string; n: number }[];
  return new Map(rows.filter((r) => (all && reach(r.id)) || r.id === actor?.id).map((r) => [r.email, memberSlug({ name: r.name, catalogueNumber: r.n })!]));
}

/** What the roster's file alone knows about a member: her field of work, the one line about her, and who founded the club. */
export type RosterFacts = { industry?: string; line?: string; founder?: true };

/**
 * Those facts by account id, for the member directory's cards (lexiconDirectory, which decides who reads them and lists
 * only approved members with their switch on). Only an entry keyed to an account counts: one without an `email` is
 * never matched by name, so nobody is given another woman's industry.
 */
export function rosterFacts(db: DB): Map<string, RosterFacts> {
  const keyed = (stored().members ?? []).filter((m): m is Entry & { email: string } => typeof m.email === "string");
  if (!keyed.length) return new Map();
  const ids = accountIds(db);
  return new Map(keyed.flatMap((m) => {
    const id = ids.get(m.email.trim().toLowerCase());
    const said = (v: unknown) => (typeof v === "string" ? v.trim() : ""); // the file is written by hand
    const industry = said(m.industry), line = said(m.line);
    return id ? [[id, { ...(industry && { industry }), ...(line && { line }), ...(m.founder && { founder: true as const }) }] as const] : [];
  }));
}

/**
 * The founder and the leads who agreed to be named to a visitor (`consent` in roster.json), by name and account address,
 * and only while their account is an approved member listed in the directory (`shown`): the one public consent the home
 * page already reads (`roster` below). It covers a name, never a photo (a visitor's roster entry has none), so the
 * visitors' /directory page draws these as a name alone, and a member's own yes (`directory_public`) adds her portrait.
 */
export function consentedNames(db: DB): { name: string; email: string }[] {
  const s = stored();
  const agreed = new Set<unknown>(Array.isArray(s.consent) ? s.consent : []);
  const { entries, leads } = shown(db, s);
  const leading = new Set(Object.values(leads).filter(Boolean));
  return entries
    .filter((m) => agreed.has(m.name) && (m.founder || leading.has(m.name)))
    .map((m) => ({ name: m.name, email: String(m.email).trim().toLowerCase() }));
}

/** The members' roster, founder and leads included (within her reach, `entriesFor`): approved members and admins, behind the PIN or not. */
export function canSeeRoster(db: DB, actor: Actor): boolean {
  return isMember(db, actor?.id) || isAdmin(db, actor);
}

export function roster({ db, actor }: Ctx): Roster {
  const s = stored();
  const { entries, leads } = shown(db, s);
  const members = toMembers(db, entriesFor(db, actor, s), canSeeRoster(db, actor) ? pages(db, actor) : undefined);
  if (canSeeRoster(db, actor)) return { members, leads };
  const agreed = new Set<unknown>(Array.isArray(s.consent) ? s.consent : []);
  const founders = entries.filter((m) => m.founder && agreed.has(m.name)).map(({ name, constellation }): RosterMember => ({ name, constellation, hood: "", photo: "", founder: true }));
  return {
    members: [...founders, ...members],
    leads: Object.fromEntries(Object.entries(leads).map(([con, name]) => [con, agreed.has(name) ? name : ""])),
  };
}

/**
 * `/media/roster/<file>`: the photo of an entry this viewer gets; anything else a 404. Served as
 * `/media` serves an upload (`imageResponse`): its type read from its first bytes, never its name, with `nosniff`, so a
 * file that is no PNG, JPEG or WebP is a 404 too, and streamed.
 */
export function serveRosterPhoto(db: DB, actor: Actor, pathname: string, headers?: Headers): Response {
  const name = pathname.slice("/media/roster/".length);
  if (!FILE.test(name) || !entriesFor(db, actor, stored()).some((m) => m.file === name)) return notFound();
  const file = join(dir(), name);
  let stat;
  try { stat = statSync(file); } catch { return notFound(); }
  const etag = `W/"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const base = { "Cache-Control": "private, no-cache", ETag: etag, "Last-Modified": stat.mtime.toUTCString() };
  // Its bytes first: a file that is no image is a 404 on a revalidation too, never a 304 that keeps an older copy.
  const image = imageResponse(file, stat, base);
  if (!image) return notFound();
  if (headers && notModified(headers, etag, stat.mtimeMs)) {
    void image.body?.cancel();
    return new Response(null, { status: 304, headers: base });
  }
  return image;
}
