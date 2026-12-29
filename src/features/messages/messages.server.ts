// Server-only: what the messages page asks of the site (docs/agents/messages.md, "The site's side"). The service keeps
// account ids, words and times and nothing else; here is everything it doesn't know. Who may write to whom is decided
// here and said to the service in signed notes (token.ts): a member token for an approved member or admin who has the
// `directMessages` feature, a grant to begin one conversation. Every function starts with `requireMessages`.
import type { Ctx } from "@/server/context.server";
import type { DB } from "@/server/db";
import { tx } from "@/server/db";
import { appUrl, messagesOn, messagesSecret, messagesUrl } from "@/server/config";
import { requireFeature } from "@/server/entitlements";
import { AccessError, hasAdminRole, type SignedIn } from "@/server/guard";
import { firstName, notifyAdmins, oneLine } from "@/server/notify";
import { areaNames, readsMember, reachOf } from "@/server/reach";
import { HttpError, rateLimit } from "@/server/request";
import { bad, blank, isObject, str } from "@/server/validate";
import { avatarRule, author, type AuthorRow } from "@/features/feed/feed.server";
import { REPORT_TOPIC } from "@/features/contact/inbox-kinds";
import { tierHas } from "@/features/membership/plans";
import { callService, serviceDown, siteCall, type ServiceAnswer } from "./service.server";
import { sign } from "./token";
import type { Message } from "./wire";
import type { Person, Pick } from "./site";

export const MAX_IDS = 200;
export const MAX_SEARCH = 20;
/** The longest reason a member gives when she reports a message, and her search words. */
export const MAX_WHY = 500;
const MAX_WORDS = 60;
/** How long the list of who she talks with is kept, and how soon an id it doesn't hold may ask the service again. */
export const PARTNERS_KEEP_MS = 30_000;
export const PARTNERS_REFRESH_MS = 3_000;
/** The nav's unread count gets less time than a page's call: a slow service shows no badge, never a slow page. */
export const UNREAD_TIMEOUT_MS = 2000;
export const FORMER = "A former member";
const NOT_FOUND = "We couldn’t find that member.";

const limits = () => ({ searches: rateLimit(60, 60_000), grants: rateLimit(30, 60_000), reports: rateLimit(5, 10 * 60_000) });
let { searches, grants, reports } = limits();
/** For tests: every member's counts begin again. */
export const forgetLimits = () => ({ searches, grants, reports } = limits());
const tooMany = () => new HttpError("That’s a lot at once. Please wait a moment and try again.", 429);

/** The one gate: messages are on, and she is an approved member or an admin whose plan has the feature (a Guest is TIER_LOCKED). */
export function requireMessages(c: Ctx): SignedIn {
  if (!messagesOn()) throw new AccessError("Messages aren’t available.", 404);
  return requireFeature(c.db, c.actor, "directMessages");
}

/** Whether an account may be written to and read as a member of messages: approved, or an admin, and her plan has the feature. */
function hasFeature(db: DB, id: string): boolean {
  if (hasAdminRole(db, id)) return true;
  const row = db.prepare("select tier, status from profiles where id = ?").get(id) as { tier: string; status: string } | undefined;
  return row?.status === "approved" && tierHas(row.tier, "directMessages");
}

// ---------- session ----------

/** Where the service is, her fresh member token (TOKEN_SECONDS) and her id; the page asks again before it runs out. */
export function session(c: Ctx): { url: string; token: string; me: string } {
  const me = requireMessages(c);
  return { url: messagesUrl()!, token: sign(messagesSecret(), { scope: "member", sub: me.id }), me: me.id };
}

// ---------- people ----------

type Partners = { at: number; /** When it was last read again for an id it didn’t hold; 0 for never. */ again: number; ids: Set<string> };
const partners = new Map<string, Partners>();
const waiting = new Map<string, Promise<Set<string>>>();
/** Forgets what is kept of who she talks with (a test, and a member who has just begun a conversation). */
export const forgetPartners = (id?: string) => (id ? partners.delete(id) : partners.clear());

/**
 * The accounts she has a conversation with, from the service's own list, kept 30 seconds. An id she asks about that the
 * list doesn't hold may be one that has just begun (someone new wrote to her), so the list is read again: at once the
 * first time, then at most every 3 seconds, and a question meanwhile waits for that read. It is never answered from a list
 * known to be too old, since the page would show the new member as one she can't write to.
 */
async function conversationPartners(me: string, wanted: string[]): Promise<Set<string>> {
  const kept = partners.get(me), now = Date.now();
  if (!kept || now - kept.at >= PARTNERS_KEEP_MS) return readPartners(me, 0);
  if (wanted.every((id) => kept.ids.has(id))) return kept.ids;
  const wait = kept.again + PARTNERS_REFRESH_MS - now;
  if (wait <= 0) { kept.again = now; return readPartners(me, now); }
  // One wait for all who ask meanwhile; once it has begun to read, the next question is a new one.
  let shared = waiting.get(me);
  if (!shared) {
    shared = new Promise<void>((done) => { setTimeout(done, wait); }).then(() => { waiting.delete(me); return readPartners(me, Date.now()); });
    waiting.set(me, shared);
  }
  return shared;
}

async function readPartners(me: string, again: number): Promise<Set<string>> {
  const at = Date.now();
  const answer: ServiceAnswer<{ conversations?: { with?: unknown }[] }> = await callService({ scope: "member", sub: me }, "GET", "/v1/conversations");
  if (answer.status !== 200 || !Array.isArray(answer.body?.conversations)) throw serviceDown();
  const ids = new Set(answer.body.conversations.flatMap((x) => (typeof x.with === "string" ? [x.with] : [])));
  partners.set(me, { at, again, ids });
  return ids;
}

type Row = AuthorRow & { email: string | null; tier: string | null; uname: string; known: number };

function personRows(db: DB, ids: string[]): Map<string, Row> {
  const out = new Map<string, Row>();
  for (const id of ids) {
    const row = db.prepare(`select u.id as author_id, lower(u.email) as email, coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), '') as full_name,
        coalesce(p.role_title, '') as role_title, coalesce(p.business, '') as business, p.neighborhood, p.avatar_path, coalesce(p.directory_visible, 0) as directory_visible,
        coalesce(p.status, '') as status, p.catalogue_number, p.tier, u.name as uname, 1 as known
      from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(id) as Row | undefined;
    if (row) out.set(id, row);
  }
  return out;
}

/**
 * The people behind account ids, only ids (never a search, never a number): her own and each one she shares a
 * conversation with, so asking by id is no way to read a name off a stranger; any other id comes back as gone, named "A member". A
 * member who was deleted is "A former member"; one who is no longer approved or no longer has the feature is gone with her
 * name (her words stay readable) and neither portrait nor page. Each gets her area, her portrait by the feed's own rule and
 * her page only as the feed gives an author's.
 */
export async function people(c: Ctx, input: unknown): Promise<Person[]> {
  const me = requireMessages(c);
  if (!isObject(input) || !Array.isArray(input.ids) || input.ids.length > MAX_IDS) throw bad("people");
  const ids = [...new Set(input.ids.map((id) => str(id, "people", 64)).filter(Boolean))];
  if (!ids.length) return [];
  const known = await conversationPartners(me.id, ids.filter((id) => id !== me.id));
  const rows = personRows(c.db, ids.filter((id) => id === me.id || known.has(id)));
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  return ids.map((id): Person => {
    if (id !== me.id && !known.has(id)) return { id, name: "A member", area: "", gone: true };
    const row = rows.get(id);
    if (!row) return { id, name: FORMER, area: "", gone: true };
    const active = (row.status === "approved" || hasAdminRole(c.db, id)) && hasFeature(c.db, id);
    if (!active) return { id, name: row.full_name || "A member", area: "", gone: true };
    const a = author(row, avatars, reach, area);
    return { id, name: a.name, area: a.area, ...(a.image && { image: a.image }), ...(a.slug && { slug: a.slug }) };
  });
}

// ---------- search and grant ----------

type Listed = AuthorRow & { number: number; tier: string };

/** Members she may begin a conversation with: listed in the directory, hers to read, with the feature, never herself. */
function reachable(c: Ctx, me: SignedIn, where: string, args: (string | number)[], limit: number): Listed[] {
  const reach = reachOf(c.db, c.actor);
  const rows = c.db.prepare(`select p.id as author_id, p.full_name, p.role_title, p.business, p.neighborhood, p.avatar_path, p.directory_visible, p.status, p.catalogue_number, p.catalogue_number as number, p.tier
    from profiles p where p.status = 'approved' and p.directory_visible = 1 and p.catalogue_number is not null and p.id <> ? and ${where}
    order by p.full_name collate nocase, p.catalogue_number limit 2000`).all(me.id, ...args) as Listed[];
  const out: Listed[] = [];
  for (const r of rows) {
    if (out.length >= limit) break;
    if (reach(r.author_id) && readsMember(c.db, me, r.author_id) && hasFeature(c.db, r.author_id)) out.push(r);
  }
  return out;
}

const fold = (s: string) => s.normalize("NFD").replace(/[\p{M}'’‘ʼ`]/gu, "").toLowerCase();

/** Members she may write to whose name has her words in it, at most 20, ones that begin with them first; blank words find nobody. */
export function search(c: Ctx, input: unknown): Pick[] {
  const me = requireMessages(c);
  if (!isObject(input)) throw bad("search");
  const words = fold(str(input.words, "search", 200)).replace(/\s+/g, " ").trim().slice(0, MAX_WORDS);
  if (!words || blank(words)) return [];
  if (!searches(me.id)) throw tooMany();
  const rows = reachable(c, me, "1 = 1", [], 2000).filter((r) => words.split(" ").every((w) => fold(r.full_name).includes(w)));
  const first = (r: Listed) => (fold(r.full_name).startsWith(words) ? 0 : 1);
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  return rows.sort((a, b) => first(a) - first(b)).slice(0, MAX_SEARCH).map((r) => {
    const a = author(r, avatars, reach, area);
    return { number: r.number, name: a.name, area: a.area, ...(a.image && { image: a.image }) };
  });
}

/** A catalogue number from the browser: a whole number from 1. */
function numberOf(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw bad("member");
  return v;
}

/**
 * A grant to begin one conversation with the member of this catalogue number, on the same terms as a search finds her.
 * Her own number is refused; one that is no member, not listed, not hers to read or without the feature is answered alike.
 */
export function grant(c: Ctx, input: unknown): { grant: string } {
  const me = requireMessages(c);
  if (!isObject(input)) throw bad("member");
  const n = numberOf(input.number);
  if (!grants(me.id)) throw tooMany();
  const own = c.db.prepare("select catalogue_number as n from profiles where id = ?").get(me.id) as { n: number | null } | undefined;
  if (own?.n === n) throw new AccessError("That’s your own number.", 400);
  const [to] = reachable(c, me, "p.catalogue_number = ?", [n], 1);
  if (!to) throw new AccessError(NOT_FOUND, 404);
  forgetPartners(me.id);
  return { grant: sign(messagesSecret(), { scope: "open", sub: me.id, with: to.author_id }) };
}

// ---------- report ----------


type Reporter = { name: string; email: string };

/** The inbox row's words: who reported, who wrote, why, and the words as she received them, within the inbox's 5,000 characters. */
export function reportText(reporter: string, writer: string, writerNumber: number | null, why: string, words: string): string {
  // Her words last and just as they came, so nothing after them can be mistaken for the team's, and all of them fit (2,000 characters at most).
  return [`Reported by: ${reporter}`, `Written by: ${writer}${writerNumber ? ` (member ${writerNumber})` : ""}`, "", `Why: ${why}`, "", "The message:", words].join("\n").slice(0, 5000);
}

/**
 * Sends the team one message she received, with why: the service gives the message only to a member who received it
 * (`GET /internal/messages/:id?reader=`), and it is filed in the contact inbox as a reported message under her name and
 * address (the way /contact files one). The admins' email and bell name the report and point to /admin/inbox and carry
 * none of the message's words, nor her reason: those are in the inbox only (docs/agents/messages.md).
 */
export async function report(c: Ctx, input: unknown): Promise<{ ok: true }> {
  const me = requireMessages(c);
  if (!isObject(input)) throw bad("report");
  const id = input.messageId;
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id < 1) throw bad("message");
  const why = str(input.why, "reason", MAX_WHY * 4).replace(/\s+/g, " ").trim();
  if (!why || blank(why) || why.length > MAX_WHY) throw new AccessError(`Please say why, in up to ${MAX_WHY} characters.`, 400);
  if (!reports(me.id)) throw new HttpError("You’ve sent a few reports just now. Please wait a few minutes before sending another.", 429);
  const message = await siteCall<Message>("GET", `/internal/messages/${id}?reader=${encodeURIComponent(me.id)}`);
  if (!message || message.deleted || typeof message.body !== "string" || !message.body || message.from === me.id) throw new AccessError("We couldn’t find that message.", 404);
  const reporter = c.db.prepare(`select coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), 'A member') as name, u.email from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(me.id) as Reporter | undefined;
  if (!reporter) throw new AccessError("Please sign in.", 401);
  const writer = c.db.prepare(`select coalesce(nullif(trim(p.full_name), ''), nullif(trim(u.name), ''), 'A member') as name, p.catalogue_number as n from "user" u left join profiles p on p.id = u.id where u.id = ?`).get(message.from) as { name: string; n: number | null } | undefined;
  const text = reportText(oneLine(reporter.name).slice(0, 120), oneLine(writer?.name ?? FORMER).slice(0, 120), writer?.n ?? null, why, message.body);
  tx(c.db, () => {
    const row = c.db.prepare("insert into inbox_messages (kind, name, email, topic, message) values ('contact', ?, ?, ?, ?) returning id")
      .get(oneLine(reporter.name).slice(0, 120) || "A member", reporter.email, REPORT_TOPIC, text) as { id: string };
    if (!notifyAdmins(c.db, { kind: "admin.contact", topic: `inbox-alert:${row.id}`, ...reportAlert(firstName(reporter.name)) })) console.warn("[messages] report stored, but no admin alert was queued");
  });
  return { ok: true };
}

/** The admins' email about a report: that there is one, and where to read it. It leaves out the message, her reason and her address. */
export const reportAlert = (reporter: string): { subject: string; text: string } => ({
  subject: "A member reported a private message",
  text: [`${reporter} reported a private message.`, "", "The message and her reason are in the inbox. This email leaves them out on purpose.", "", `Open the inbox: ${appUrl()}/admin/inbox`, "", "The Women's Collective", ""].join("\n"),
});

// ---------- unread ----------

/** How many conversations have something unread, for the nav's badge; null for anything else (off, no feature, a slow or failing service): no badge, never an error. */
export async function unread(c: Ctx): Promise<number | null> {
  try {
    const me = requireMessages(c);
    const answer = await callService<{ count?: unknown }>({ scope: "member", sub: me.id }, "GET", "/v1/unread", undefined, UNREAD_TIMEOUT_MS);
    const count = answer.body?.count;
    return answer.status === 200 && typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}
