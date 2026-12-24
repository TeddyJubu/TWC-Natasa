// Server-only: the Lexicon's read models (the card and the profile, Nataša's spec §2, §3, §5, §6) and her own editing.
// Every read starts with the directory's rule: only approved members and admins read anyone, and only listed members
// (approved, directory switch on) are read. Each tab's visibility is applied here, so nothing a viewer may not see
// leaves the server: not in a tab, not on a card's back, not in "Me too" and not in "You both".
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireSession } from "@/server/guard";
import { bad, isObject } from "@/server/validate";
import { mediaUrl } from "@/server/media";
import { logAudit } from "@/server/audit-log";
import { lexiconEveryoneOn } from "@/server/config";
import { may, placedFirst, readsDirectory } from "@/server/entitlements";
import { constellationOf, reachOf, type Reach } from "@/server/reach";
import { catalogueFromSlug, memberSlug } from "@/features/members/map";
import { tierHas } from "@/features/membership/plans";
import { mondayOf } from "@/features/weekly/weekly";
import { matchKeys, type MatchKey } from "./normalise";
import { rosterFacts, type RosterFacts } from "@/features/roster/roster.server";
import { syncLookingFor } from "@/features/feed/looking-for.server";
import { memberPortfolio } from "@/features/portfolio/portfolio.server";
import { summaryState } from "@/features/lexicon-ai/summary.server";
import {
  CHOICES, LIMITS, PROMPTS, PROMPT_ORDER, STAR_POINTS, TABS, TAB_IDS, TIERS, VISIBILITIES, answerText, isPromptId,
  type AnswerValue, type AnswerView, type Choice, type ConId, type LexiconCard, type LexiconPatch, type LexiconProfile,
  type OwnLexicon, type Place, type ProfileStar, type ProfileTab, type PromptId, type StarPoint, type TabId, type Tier,
  type SeenPart, type SocialLink, type Visibility, type YouBoth,
  promotionDay, promotionEnded,
} from "./prompts";

type Row = {
  id: string; full_name: string; role_title: string; business: string; neighborhood: string | null; bio: string;
  looking_for: string; website: string; specialty: string; avatar_path: string | null; business_logo_url: string | null; cover_path: string | null; status: string;
  directory_visible: number; catalogue_number: number | null; member_since: string | null;
  tier: Tier; founding: number; ambassador: number; currently: string; card_prompts: string;
  guestbook_visibility: Visibility; market_visibility: Visibility;
};

/** Who is reading: the session's account, whether she is an admin, her constellation, and the members within her plan's reach (reach.ts). */
export type Reader = { id: string; admin: boolean; con?: ConId; reach: Reach };

const LISTED = "status = 'approved' and directory_visible = 1 and catalogue_number is not null";

/** The reader, when she may read members at all (an approved member or an admin); null otherwise. */
function readerOf({ db, actor }: Ctx): Reader | null {
  if (!actor) return null;
  const admin = isAdmin(db, actor);
  if (!admin && !isMember(db, actor.id)) return null;
  return { id: actor.id, admin, con: constellationOf(db, actor.id), reach: reachOf(db, actor) };
}

/** "everyone" counts as "members" until the switch is on (owner decision, 2026-11-24). */
export const effectiveVisibility = (v: Visibility): Visibility => (v === "everyone" && !lexiconEveryoneOn() ? "members" : v);

/**
 * May this reader see this owner's tab set to `visibility`? She always sees her own; "hidden" is hers alone (admins
 * included). A reader who is not a member (null) sees only "everyone", and only while the switch is on. A member needs
 * the owner within her reach first, whatever the tab says (a Member's own constellation, every one on a citywide plan);
 * then "constellation" needs the reader's constellation to be hers (admins pass).
 */
export function canSee(reader: Reader | null, owner: { id: string; con?: ConId }, visibility: Visibility): boolean {
  if (reader && reader.id === owner.id) return true;
  const v = effectiveVisibility(visibility);
  if (v === "hidden") return false;
  if (!reader) return v === "everyone";
  if (!reader.reach(owner.id)) return false;
  if (v !== "constellation") return true;
  return reader.admin || (!!reader.con && reader.con === owner.con);
}

const parse = (s: string): unknown => { try { return JSON.parse(s); } catch { return undefined; } };

/** Everything read about a set of members, loaded once. */
type Person = { row: Row; con?: ConId; answers: Partial<Record<PromptId, AnswerValue>>; tabs: Record<TabId, Visibility>; keys: Map<PromptId, MatchKey[]> };

/** `own`: her own editor, which keeps a promotion past its end date (every other reader never gets it). */
function load(db: DB, rows: Row[], own = false): Map<string, Person> {
  const out = new Map<string, Person>();
  if (!rows.length) return out;
  const ids = rows.map((r) => r.id);
  const marks = ids.map(() => "?").join(", ");
  const day = promotionDay();
  for (const row of rows) {
    const tabs = Object.fromEntries(TABS.map((t) => [t.id, t.defaultVisibility])) as Record<TabId, Visibility>;
    const answers: Person["answers"] = {};
    if (row.looking_for.trim()) answers.looking_for = { kind: "line", text: row.looking_for.trim() };
    out.set(row.id, { row, con: constellationOf(db, row.id), answers, tabs, keys: new Map() });
  }
  for (const t of db.prepare(`select user_id, tab, visibility from lexicon_tabs where user_id in (${marks})`).all(...ids) as { user_id: string; tab: TabId; visibility: Visibility }[]) {
    out.get(t.user_id)!.tabs[t.tab] = t.visibility;
  }
  for (const a of db.prepare(`select user_id, prompt, value from lexicon_answers where user_id in (${marks})`).all(...ids) as { user_id: string; prompt: string; value: string }[]) {
    if (!isPromptId(a.prompt) || a.prompt === "looking_for") continue;
    const value = parse(a.value) as AnswerValue | undefined;
    if (!value || value.kind !== PROMPTS[a.prompt].kind) continue;
    if (!own && promotionEnded(value, day)) continue;
    out.get(a.user_id)!.answers[a.prompt] = value;
  }
  for (const k of db.prepare(`select user_id, prompt, key, shown from lexicon_keys where user_id in (${marks}) order by rowid`).all(...ids) as { user_id: string; prompt: string; key: string; shown: string }[]) {
    const p = out.get(k.user_id)!;
    if (!isPromptId(k.prompt) || !p.answers[k.prompt]) continue;
    p.keys.set(k.prompt, [...(p.keys.get(k.prompt) ?? []), { key: k.key, shown: k.shown }]);
  }
  // An answer saved before its prompt was matched (Motto's Me too), or before the matching changed (0090 dropped every
  // stored key), has none stored yet: they are worked out here.
  for (const p of out.values()) {
    for (const id of Object.keys(p.answers) as PromptId[]) if (!p.keys.has(id)) {
      const keys = matchKeys(id, p.answers[id]!);
      if (keys.length) p.keys.set(id, keys);
    }
  }
  return out;
}

const listedRows = (db: DB) => db.prepare(`select * from profiles where ${LISTED} order by catalogue_number`).all() as Row[];

/** A listed member as the Monday Highlights picker (SYE-84) reads her: her stored cover, her star and her answers in page order. */
export type ListedLexicon = {
  id: string; name: string; role: string; business: string; neighborhood: string; website: string; currently: string;
  tier: Tier; catalogueNumber: number; memberSince: string | null; con?: ConId; star: ProfileStar;
  answers: { label: string; text: string; visibility: Visibility }[];
};

/** Every listed member's Lexicon, for an admin's eyes only (the caller checks). */
export function listedLexicons(db: DB): ListedLexicon[] {
  const people = load(db, listedRows(db));
  return [...people.values()].map((p) => ({
    id: p.row.id, name: p.row.full_name, role: p.row.role_title, business: p.row.business, neighborhood: p.row.neighborhood ?? "",
    website: p.row.website, currently: p.row.currently, tier: p.row.tier, catalogueNumber: p.row.catalogue_number!,
    memberSince: p.row.member_since, con: p.con, star: starOf(p),
    answers: PROMPT_ORDER.filter((id) => p.answers[id]).map((id) => ({ label: PROMPTS[id].label, text: answerText(p.answers[id]!), visibility: p.tabs[PROMPTS[id].tab] })),
  }));
}

/** §6: five points, each lit by a part of her page. */
export function starOf(p: Pick<Person, "row" | "answers">): ProfileStar {
  const a = p.answers;
  const count = (tab: TabId) => (Object.keys(a) as PromptId[]).filter((id) => PROMPTS[id].tab === tab).length;
  const points: Record<StarPoint, boolean> = {
    cover: !!p.row.avatar_path && !!p.row.role_title.trim() && !!p.row.neighborhood,
    story: count("story") >= 3,
    business: !!a.what_i_do && (!!a.project || (!!a.promotion && !promotionEnded(a.promotion))),
    favorites: count("favorites") >= 3,
    looking: !!a.looking_for,
  };
  const lit = STAR_POINTS.filter((k) => points[k]).length;
  return { points, lit, full: lit === STAR_POINTS.length };
}

const view = (prompt: PromptId, value: AnswerValue): AnswerView =>
  ({ prompt, tab: PROMPTS[prompt].tab, label: PROMPTS[prompt].label, text: answerText(value), value });

/** Her stored tier carries the full card and profile (§8); the Guest tier's is the basic card and the cover only, to everyone but herself. */
const full = (row: Pick<Row, "tier">) => tierHas(row.tier, "fullProfile");
const sees = (reader: Reader | null, p: Person, tab: TabId) => (full(p.row) || reader?.id === p.row.id) && canSee(reader, { id: p.row.id, con: p.con }, p.tabs[tab]);

function cardPrompts(row: Row): PromptId[] {
  const list = parse(row.card_prompts);
  return Array.isArray(list) ? [...new Set(list.filter((id): id is PromptId => isPromptId(id) && PROMPTS[id].kind !== "link"))].slice(0, LIMITS.cardAnswers) : [];
}

function cardOf(p: Person, reader: Reader | null): LexiconCard {
  const r = p.row;
  const n = r.catalogue_number!;
  const image = mediaUrl("avatars", r.avatar_path);
  const back: LexiconCard["back"] = {
    answers: cardPrompts(r).filter((id) => p.answers[id] && sees(reader, p, PROMPTS[id].tab)).map((id) => view(id, p.answers[id]!)),
  };
  if (p.answers.looking_for && sees(reader, p, "looking")) back.lookingFor = answerText(p.answers.looking_for);
  if (tierHas(r.tier, "goldRibbon") && p.answers.promotion && sees(reader, p, "business")) back.promotion = answerText(p.answers.promotion);
  return {
    key: `catalogue-${n}`,
    catalogueNumber: n,
    slug: memberSlug({ name: r.full_name, catalogueNumber: n })!,
    name: r.full_name, role: r.role_title, business: r.business, neighborhood: r.neighborhood ?? "",
    ...(p.con && { constellation: p.con }),
    ...(image && { image, imageAlt: `Portrait of ${r.full_name}` }),
    ...(r.business_logo_url && { logo: mediaUrl("avatars", r.business_logo_url) }),
    ...(full(r) && r.currently.trim() && { currently: r.currently.trim() }),
    tier: r.tier, founding: r.founding === 1, ambassador: r.ambassador === 1,
    starFull: starOf(p).full,
    back,
    ...(!full(r) && { basic: true as const }),
  };
}

/** Her bio's opening, as one line: its first sentence, cut at a word where that is long. */
function opening(bio: string): string {
  const one = bio.trim().replace(/\s+/g, " ");
  const sentence = /^.+?[.!?](?=\s|$)/.exec(one)?.[0] ?? one;
  return sentence.length <= LIMITS.line ? sentence : `${sentence.slice(0, LIMITS.line).replace(/\s+\S*$/, "")}…`;
}

/** What the directory's card and dialog say beyond the Lexicon card. The line is her own "What do you do, in one line?"
 *  where this reader may see My business, else the roster's, else her bio's opening (as her page shows the bio). */
function about(p: Person, reader: Reader, facts: RosterFacts | undefined): Pick<LexiconCard, "specialty" | "line" | "industry" | "website" | "socials"> {
  const r = p.row, does = p.answers.what_i_do;
  const line = (does && sees(reader, p, "business") ? answerText(does) : "") || facts?.line || opening(r.bio);
  const socials = socialsOf(p, reader);
  return {
    ...(r.specialty.trim() && { specialty: r.specialty.trim() }),
    ...(line && { line }),
    ...(facts?.industry && { industry: facts.industry }),
    ...(r.website.trim() && { website: r.website.trim() }),
    ...(socials.length > 0 && { socials }),
  };
}

/** Her Instagram and LinkedIn, for a reader who may see Articles and socials. */
function socialsOf(p: Person, reader: Reader): SocialLink[] {
  return !sees(reader, p, "articles") ? [] : PROMPT_ORDER.flatMap((id) => {
    const v = p.answers[id];
    return v?.kind === "link" ? [{ prompt: id, label: PROMPTS[id].label, url: v.url }] : [];
  });
}

/**
 * Cards for the directory: the listed members within her reach (a Member's own constellation), those placed first in search (Business and Nonprofit) ahead, each group in
 * catalogue order; [] for anyone who may not read members. The page's filters keep this order. Each carries what the
 * directory alone needs: her specialty, the line about her, her industry (the roster's, where it has her) and her links,
 * each tab's visibility applied; and the mark of the member an admin picked for this week's Monday Highlights (a pick
 * who is no longer listed, or whose tier can't be picked, marks nobody).
 */
export function lexiconDirectory(c: Ctx, now = new Date()): LexiconCard[] {
  requireSession(c.actor);
  const reader = readerOf(c);
  if (!reader || !readsDirectory(c.db, c.actor)) return [];
  const people = load(c.db, listedRows(c.db).filter((r) => reader.reach(r.id)));
  const pick = (c.db.prepare("select member_id from monday_highlights where week = ?").get(mondayOf(now)) as { member_id: string } | undefined)?.member_id;
  const facts = rosterFacts(c.db);
  const cards = [...people.values()].map((p): LexiconCard => ({
    ...cardOf(p, reader),
    ...(facts.get(p.row.id)?.founder && { founder: true as const }),
    ...(full(p.row) && about(p, reader, facts.get(p.row.id))),
    ...(p.row.id === pick && tierHas(p.row.tier, "mondayHighlights") && { featured: true as const }),
  }));
  return cards.sort((a, b) => Number(placedFirst(b.tier)) - Number(placedFirst(a.tier)));
}

/**
 * The page's owner by catalogue number: a listed member, or the reader herself (approved, so numbered) even while
 * her directory switch is off, so she can see her own page. Never a member outside her reach.
 */
function ownerRow(db: DB, reader: Reader, n: number): Row | undefined {
  const row = db.prepare(`select * from profiles where catalogue_number = ? and status = 'approved' and (directory_visible = 1 or id = ?)`)
    .get(n, reader.id) as Row | undefined;
  return row && reader.reach(row.id) ? row : undefined;
}

/** Other listed members the reader may see sharing the owner's favorite (its first key), the reader and owner left out. */
function sharers(people: Map<string, Person>, owner: Person, prompt: PromptId, reader: Reader): Person[] {
  const key = owner.keys.get(prompt)?.[0]?.key;
  if (!key) return [];
  return [...people.values()].filter((p) => p.row.id !== owner.row.id && p.row.id !== reader.id && p.row.directory_visible === 1
    && sees(reader, p, PROMPTS[prompt].tab) && p.keys.get(prompt)?.some((k) => k.key === key));
}

function youBoth(owner: Person, me: Person | undefined, reader: Reader): YouBoth[] {
  if (!me) return [];
  const out: YouBoth[] = [];
  for (const prompt of PROMPT_ORDER) {
    const both = PROMPTS[prompt].both;
    if (!both || !sees(reader, owner, PROMPTS[prompt].tab)) continue;
    const mine = new Set((me.keys.get(prompt) ?? []).map((k) => k.key));
    const shared = (owner.keys.get(prompt) ?? []).filter((k) => mine.has(k.key));
    // A shared city says more than a shared country: one line per prompt, the place when there is one.
    const best = shared.find((k) => !k.key.startsWith("country:")) ?? shared[0];
    if (best) out.push({ prompt, text: both(best.shown) });
  }
  return out;
}

/** Everyone a profile read needs: listed members, plus the owner and the reader when they are not listed. */
function world(db: DB, extra: Row[]): Map<string, Person> {
  const rows = listedRows(db);
  for (const r of extra) if (!rows.some((x) => x.id === r.id)) rows.push(r);
  return load(db, rows);
}

/** /members/:slug's profile: null (the route's 404) for a reader who may not read members, or no such listed member. */
export function lexiconProfile(c: Ctx, slug: string): LexiconProfile | null {
  const reader = readerOf(c);
  const n = catalogueFromSlug(slug);
  if (!reader || n === null) return null;
  const row = ownerRow(c.db, reader, n);
  if (!row) return null;
  const own = row.id === reader.id;
  // A reader without the directory (the guest tier, Tiers §2) has only her own page, and nobody else on it.
  const directoryOn = readsDirectory(c.db, c.actor);
  if (!own && !directoryOn) return null;
  const meRow = c.db.prepare("select * from profiles where id = ?").get(reader.id) as Row | undefined;
  const people = directoryOn ? world(c.db, [row, ...(meRow ? [meRow] : [])]) : load(c.db, [row]);
  const owner = people.get(row.id)!;
  const meTooOn = may(c.db, c.actor, "meToo");
  // Articles and socials is drawn by the page from the articles feature and `socials`; only whether it shows is decided here.
  const tabs: ProfileTab[] = TABS.filter((t) => t.id !== "articles" && sees(reader, owner, t.id)).map((t) => ({
    id: t.id, label: t.label,
    answers: t.id === "month" ? [] : PROMPT_ORDER.filter((id) => PROMPTS[id].tab === t.id && PROMPTS[id].kind !== "link" && owner.answers[id]).map((id) => {
      const answer = view(id, owner.answers[id]!);
      if (!PROMPTS[id].meToo || !meTooOn) return answer;
      const key = owner.keys.get(id)?.[0]?.key;
      const you = !own && !!key && !!people.get(reader.id)?.keys.get(id)?.some((k) => k.key === key);
      return { ...answer, meToo: { count: sharers(people, owner, id, reader).length, you } };
    }),
  }));
  const articles = sees(reader, owner, "articles");
  const socials = socialsOf(owner, reader);
  const photos = memberPortfolio(c, slug)?.photos;
  const parts: Record<SeenPart, Visibility> = { ...owner.tabs, guestbook: row.guestbook_visibility, market: row.market_visibility };
  const partsSetTo = (v: Visibility) => (Object.keys(parts) as SeenPart[]).filter((p) => parts[p] === v);
  const both = own || !full(row) ? null : youBoth(owner, people.get(reader.id), reader);
  const neighbors = directoryOn && row.neighborhood
    ? [...people.values()].filter((p) => p.row.id !== row.id && p.row.directory_visible === 1 && p.row.status === "approved" && p.row.neighborhood === row.neighborhood && reader.reach(p.row.id))
      .sort((a, b) => a.row.catalogue_number! - b.row.catalogue_number!).slice(0, 4)
    : [];
  return {
    card: cardOf(owner, reader),
    own,
    ...(row.member_since && { memberSince: row.member_since }),
    ...(full(row) && row.cover_path && { cover: mediaUrl("avatars", row.cover_path) }),
    ...((own || full(row)) && row.bio.trim() && { bio: row.bio.trim() }),
    ...((own || full(row)) && row.website.trim() && { website: row.website.trim() }),
    ...(socials.length > 0 && { socials }),
    ...(articles && { articles: true as const }),
    star: starOf(owner),
    tabs,
    ...(photos && { photos }),
    ...(own && { seen: { listed: row.directory_visible === 1, hidden: partsSetTo("hidden"), constellation: partsSetTo("constellation") } }),
    youBoth: both,
    ...(both && summaryState(c, row.id, both)),
    neighbors: neighbors.map((p) => cardOf(p, reader)),
  };
}

/** The facts "You both" shows this reader on a member's page, and that member's id; null where her page shows none. */
export function youBothFacts(c: Ctx, slug: string): { ownerId: string; facts: YouBoth[] } | null {
  const reader = readerOf(c);
  const n = catalogueFromSlug(slug);
  if (!reader || n === null || !readsDirectory(c.db, c.actor)) return null;
  const row = ownerRow(c.db, reader, n);
  if (!row || row.id === reader.id || !full(row)) return null;
  const meRow = c.db.prepare("select * from profiles where id = ?").get(reader.id) as Row | undefined;
  const people = world(c.db, [row, ...(meRow ? [meRow] : [])]);
  return { ownerId: row.id, facts: youBoth(people.get(row.id)!, people.get(reader.id), reader) };
}

/** "Me too": the listed members the reader may see who share the owner's favorite. */
export function meToo(c: Ctx, input: { slug: string; prompt: unknown }): LexiconCard[] {
  requireSession(c.actor);
  const reader = readerOf(c);
  const n = catalogueFromSlug(input.slug);
  if (!reader || n === null || !isPromptId(input.prompt) || !PROMPTS[input.prompt].meToo || !may(c.db, c.actor, "meToo")) return [];
  const row = ownerRow(c.db, reader, n);
  if (!row) return [];
  const people = world(c.db, [row]);
  const owner = people.get(row.id)!;
  if (!sees(reader, owner, PROMPTS[input.prompt].tab) || !owner.answers[input.prompt]) return [];
  return sharers(people, owner, input.prompt, reader).map((p) => cardOf(p, reader));
}

/**
 * For other features' reads of a tab the Lexicon doesn't hold (T-C's "This month", from her RSVPs): may this account
 * read that member's tab? Only for a listed member (or herself), under the same rules as every read here.
 */
export function tabVisibleTo(db: DB, actor: Ctx["actor"], ownerId: string, tab: TabId): boolean {
  const reader = readerOf({ db, actor });
  if (!reader || (reader.id !== ownerId && !readsDirectory(db, actor))) return false;
  const row = db.prepare(`select * from profiles where id = ? and status = 'approved' and (directory_visible = 1 or id = ?)`).get(ownerId, reader.id) as Row | undefined;
  if (!row) return false;
  return sees(reader, load(db, [row]).get(row.id)!, tab);
}

/**
 * A listed member's tab that is open to anyone at all: set to Everyone while the switch is on (`effectiveVisibility`).
 * For reads that a visitor or a pending account may also make (her articles' list when the Lexicon is public).
 */
export function tabOpenToAnyone(db: DB, ownerId: string, tab: TabId): boolean {
  const row = db.prepare(`select * from profiles where id = ? and status = 'approved' and directory_visible = 1`).get(ownerId) as Row | undefined;
  return !!row && sees(null, load(db, [row]).get(row.id)!, tab);
}

/**
 * For the older member reads (members.server.ts: the directory, /members/:slug, introductions), which carry her
 * Looking for line: the ids among \`owners\` whose Looking for tab this reader may see.
 */
export function lookingForReadable(c: Ctx, owners: { id: string; neighborhood: string | null }[]): Set<string> {
  const reader = readerOf(c);
  if (!reader || !owners.length) return new Set();
  const ids = owners.map((o) => o.id);
  const set = new Map((c.db.prepare(`select user_id, visibility from lexicon_tabs where tab = 'looking' and user_id in (${ids.map(() => "?").join(", ")})`)
    .all(...ids) as { user_id: string; visibility: Visibility }[]).map((t) => [t.user_id, t.visibility]));
  const fallback = TABS.find((t) => t.id === "looking")!.defaultVisibility;
  // A Guest's page is the cover only (§8), so her Looking for line goes nowhere either.
  const fullIds = new Set((c.db.prepare(`select id, tier from profiles where id in (${ids.map(() => "?").join(", ")})`).all(...ids) as { id: string; tier: string }[])
    .filter((r) => tierHas(r.tier, "fullProfile")).map((r) => r.id));
  return new Set(owners.filter((o) => (fullIds.has(o.id) || o.id === reader.id) && canSee(reader, { id: o.id, con: constellationOf(c.db, o.id) }, set.get(o.id) ?? fallback)).map((o) => o.id));
}

// ---------- Her own Lexicon ----------

function ownOf(db: DB, id: string): OwnLexicon {
  const row = db.prepare("select * from profiles where id = ?").get(id) as Row | undefined;
  if (!row) throw new AccessError("We couldn’t find your profile.", 404);
  const p = load(db, [row], true).get(id)!;
  return {
    answers: p.answers, visibility: p.tabs, cardPrompts: cardPrompts(row).filter((id) => p.answers[id]), currently: row.currently,
    tier: row.tier, founding: row.founding === 1, ambassador: row.ambassador === 1, star: starOf(p),
  };
}

/** Her answers, tab visibility, card picks and "Currently" line; any signed-in account, her own only. */
export function ownLexicon({ db, actor }: Ctx): OwnLexicon {
  return ownOf(db, requireSession(actor).id);
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
function text(v: unknown, what: string, max: number, lines = false): string {
  if (typeof v !== "string" || CONTROL.test(v) || (!lines && /[\r\n]/.test(v))) throw bad(what);
  const t = v.trim();
  if ([...t].length > max) throw new AccessError(`Please keep ${what} to ${max} characters.`, 400);
  return t;
}
const optional = (v: unknown, what: string, max: number) => (v === undefined || v === null || v === "" ? "" : text(v, what, max));

function place(v: unknown, what: string): Place | null {
  if (!isObject(v) || Object.keys(v).some((k) => k !== "place" && k !== "country" && k !== "kind")) throw bad(what);
  const p = text(v.place ?? "", what, LIMITS.short);
  const country = optional(v.country, what, LIMITS.short);
  if (!p) return country ? { place: country } : null;
  return country ? { place: p, country } : { place: p };
}

/** A stored answer from what the editor sent, or null when it says nothing (which clears the answer). */
/** A whole https address with a host and no spaces or credentials: what a social link may be. */
function isHttps(s: string): boolean {
  if (/\s/.test(s) || !/^https:\/\/[^/]/i.test(s)) return false;
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
  } catch {
    return false;
  }
}

export function checkAnswer(prompt: PromptId, v: unknown): AnswerValue | null {
  const label = PROMPTS[prompt].label;
  const kind = PROMPTS[prompt].kind;
  if (!isObject(v) || v.kind !== kind) throw bad(`answer to “${label}”`);
  switch (kind) {
    case "place": { const p = place(v, label); return p && { kind, ...p }; }
    case "places": {
      if (!Array.isArray(v.places) || v.places.length > LIMITS.places) throw bad(label);
      const places = v.places.map((x) => place(x, label)).filter((x): x is Place => !!x);
      return places.length ? { kind, places } : null;
    }
    case "name": { const name = text(v.name, label, LIMITS.short); return name ? { kind, name } : null; }
    case "title": {
      const title = text(v.title, label, LIMITS.line);
      const by = optional(v.by, label, LIMITS.short);
      return title ? (by ? { kind, title, by } : { kind, title }) : null;
    }
    case "line": { const t = text(v.text, label, LIMITS.line); return t ? { kind, text: t } : null; }
    case "story": { const t = text(v.text, label, LIMITS.story, true); return t ? { kind, text: t } : null; }
    case "list": {
      if (!Array.isArray(v.items) || v.items.length > LIMITS.items) throw bad(label);
      const items = v.items.map((x) => text(x, label, LIMITS.item)).filter(Boolean);
      return items.length ? { kind, items } : null;
    }
    case "promotion": {
      const t = text(v.text, label, LIMITS.line);
      const ends = optional(v.ends, label, 10);
      const day = new Date(`${ends}T00:00:00Z`);
      if (ends && (!/^\d{4}-\d{2}-\d{2}$/.test(ends) || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== ends)) throw bad(`end date of “${label}”`);
      return t ? (ends ? { kind, text: t, ends } : { kind, text: t }) : null;
    }
    case "link": {
      const url = text(v.url, label, LIMITS.url);
      if (!url) return null;
      if (!isHttps(url)) throw new AccessError(`Please give ${label} as a full https:// link.`, 400);
      return { kind, url };
    }
    case "choice": {
      if (typeof v.choice !== "string" || !Object.hasOwn(CHOICES, v.choice)) throw bad(label);
      return { kind, choice: v.choice as Choice };
    }
  }
}

const PATCH_KEYS = ["answers", "visibility", "cardPrompts", "currently"] as const;

/** Saves her own Lexicon; tier, founding, ambassador and anything unknown are refused, never dropped. */
export function saveLexicon({ db, actor }: Ctx, patch: unknown): OwnLexicon {
  const me = requireSession(actor);
  if (!isObject(patch)) throw bad("lexicon");
  for (const key of Object.keys(patch)) {
    if (!(PATCH_KEYS as readonly string[]).includes(key)) throw new AccessError("You can’t change that field.", 403);
  }
  const p = patch as LexiconPatch & Record<string, unknown>;
  const answers: [PromptId, AnswerValue | null][] = [];
  if (p.answers !== undefined) {
    if (!isObject(p.answers)) throw bad("answers");
    for (const [prompt, value] of Object.entries(p.answers)) {
      if (!isPromptId(prompt)) throw bad("prompt");
      answers.push([prompt, value === null ? null : checkAnswer(prompt, value)]);
    }
  }
  const tabs: [TabId, Visibility][] = [];
  if (p.visibility !== undefined) {
    if (!isObject(p.visibility)) throw bad("visibility");
    for (const [tab, v] of Object.entries(p.visibility)) {
      if (!(TAB_IDS as readonly string[]).includes(tab) || !(VISIBILITIES as readonly string[]).includes(v as string)) throw bad("visibility");
      tabs.push([tab as TabId, v as Visibility]);
    }
  }
  let picks: PromptId[] | undefined;
  if (p.cardPrompts !== undefined) {
    if (!Array.isArray(p.cardPrompts) || !p.cardPrompts.every(isPromptId) || new Set(p.cardPrompts).size !== p.cardPrompts.length) throw bad("card answers");
    if (p.cardPrompts.length > LIMITS.cardAnswers) throw new AccessError(`Pick up to ${LIMITS.cardAnswers} answers for your card.`, 400);
    picks = p.cardPrompts;
  }
  const currently = p.currently === undefined ? undefined : text(p.currently, "your “Currently” line", LIMITS.currently);
  tx(db, () => {
    if (!db.prepare("select 1 from profiles where id = ?").get(me.id)) throw new AccessError("We couldn’t find your profile.", 404);
    for (const [prompt, value] of answers) {
      if (prompt === "looking_for") {
        const next = value && value.kind === "line" ? value.text : "";
        const before = (db.prepare("select looking_for from profiles where id = ?").get(me.id) as { looking_for: string }).looking_for;
        db.prepare("update profiles set looking_for = ? where id = ?").run(next, me.id);
        // Her feed post follows a set, changed or cleared answer; resaving the same words leaves it (or its removal) alone.
        if (next.trim() !== before.trim()) syncLookingFor(db, me.id, next);
        continue;
      }
      db.prepare("delete from lexicon_answers where user_id = ? and prompt = ?").run(me.id, prompt);
      if (!value) continue;
      db.prepare("insert into lexicon_answers (user_id, prompt, value) values (?, ?, ?)").run(me.id, prompt, JSON.stringify(value));
      const insert = db.prepare("insert into lexicon_keys (user_id, prompt, key, shown) values (?, ?, ?, ?)");
      for (const k of matchKeys(prompt, value)) insert.run(me.id, prompt, k.key.slice(0, 400), k.shown.slice(0, 400));
    }
    for (const [tab, v] of tabs) {
      db.prepare("insert into lexicon_tabs (user_id, tab, visibility) values (?, ?, ?) on conflict (user_id, tab) do update set visibility = excluded.visibility")
        .run(me.id, tab, v);
    }
    if (picks) db.prepare("update profiles set card_prompts = ? where id = ?").run(JSON.stringify(picks), me.id);
    if (currently !== undefined) db.prepare("update profiles set currently = ? where id = ?").run(currently, me.id);
  });
  return ownOf(db, me.id);
}

// ---------- Admin: tier, founding, ambassador (ruling 6: never hers to set) ----------

export type MemberTier = { tier: Tier; founding: boolean; ambassador: boolean };

/** Admins only; one audit_log row (`member.tier`, old and new values) in the same transaction as the change. */
export function setMemberTier({ db, actor }: Ctx, input: unknown): MemberTier {
  const me = requireAdmin(db, actor);
  if (!isObject(input) || typeof input.id !== "string") throw bad("member");
  for (const key of Object.keys(input)) if (!["id", "tier", "founding", "ambassador"].includes(key)) throw bad(key);
  if (input.tier !== undefined && !(TIERS as readonly unknown[]).includes(input.tier)) throw bad("tier");
  for (const flag of ["founding", "ambassador"] as const) if (input[flag] !== undefined && typeof input[flag] !== "boolean") throw bad(flag);
  const id = input.id;
  return tx(db, () => {
    const old = db.prepare("select tier, founding, ambassador from profiles where id = ?").get(id) as { tier: Tier; founding: number; ambassador: number } | undefined;
    if (!old) throw new AccessError("We couldn’t find that member.", 404);
    const next: MemberTier = {
      tier: (input.tier as Tier | undefined) ?? old.tier,
      founding: (input.founding as boolean | undefined) ?? old.founding === 1,
      ambassador: (input.ambassador as boolean | undefined) ?? old.ambassador === 1,
    };
    db.prepare("update profiles set tier = ?, founding = ?, ambassador = ? where id = ?").run(next.tier, next.founding ? 1 : 0, next.ambassador ? 1 : 0, id);
    // An admin's tier wins (payments design): setting it takes it from her payment until an admin hands it back
    // (setTierSource in src/features/admin/standing.server.ts), so a later sync never overwrites it.
    const tookOver = input.tier !== undefined
      && db.prepare("update profiles set tier_source = 'admin' where id = ? and tier_source <> 'admin'").run(id).changes > 0;
    logAudit(db, {
      actor: me.id, kind: "member.tier", subject: { type: "member", id },
      detail: {
        from_tier: old.tier, tier: next.tier, from_founding: old.founding === 1, founding: next.founding, from_ambassador: old.ambassador === 1, ambassador: next.ambassador,
        ...(tookOver && { tier_source: "admin" }),
      },
    });
    return next;
  });
}
