// Server-only: members' articles (SYE-61, migration 0049; Lexicon spec §3 "Articles and socials" and §8, Tiers spec §2).
// An approved member writes, publishes within her tier's monthly allowance (an admin can lift it for a month), edits and
// unpublishes her own. A published article by a member who is still in (approved, or an admin) goes where she chose
// (`audience`, migration 0096): her constellation, every approved member (what it is unless she says otherwise), or
// anyone with its link. Apart from a public one, a visitor or an account not yet approved reads one only while the
// Lexicon's "everyone" switch is on (LEXICON_EVERYONE, off by default) and its author is listed, never one for a
// constellation, and otherwise gets a sign-in note, never its words.
// Each article's first publishing posts it once to the feed. An admin removes one for good, with an audit_log row.
import { createHash, randomUUID } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, isAdmin, isMember, requireAdmin, requireMember, type Actor, type SignedIn } from "@/server/guard";
import { allowance as tierAllowance, requireFeature } from "@/server/entitlements";
import { postReach, postsTo, reachOf } from "@/server/reach";
import { checkImage, MAX_FEED_IMAGE_EDGE, MAX_UPLOAD_BYTES, mediaUrl, removeMedia, writeMedia } from "@/server/media";
import { replays } from "@/server/replays";
import { checkSize, HttpError, rateLimit, readForm, respond } from "@/server/request";
import { bad, blank, isObject, oneOf, str } from "@/server/validate";
import { logAudit } from "@/server/audit-log";
import { lexiconEveryoneOn } from "@/server/config";
import { matchesSearch } from "@/features/admin/format";
import { AUDIENCES, widens, type Audience } from "@/features/feed/audience";
import { memberSlug, catalogueFromSlug } from "@/features/members/map";
import { tabOpenToAnyone, tabVisibleTo } from "@/features/lexicon/lexicon.server";
import {
  excerptOf, MAX_BODY, MAX_TITLE, type Allowance, type ArticleRead, type ArticleStatus, type ArticleSummary, type ArticleView, type MyArticles,
} from "./format";

type Row = {
  id: string; author_id: string; slug: string; title: string; body: string; cover: string | null; status: ArticleStatus;
  published_at: string | null; first_published_month: string | null; audience: Audience;
};
type AuthorRow = { full_name: string; status: string; directory_visible: number; catalogue_number: number | null; tier: string | null };

const GONE = () => new AccessError("That article isn’t there.", 404);

/** New York's calendar month, "YYYY-MM": the allowance's month. */
export const monthOf = (at = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).format(at).slice(0, 7);

const authorOf = (db: DB, id: string) =>
  db.prepare("select full_name, status, directory_visible, catalogue_number, tier from profiles where id = ?").get(id) as AuthorRow | undefined;
/** Still in: approved, or an admin. */
const active = (db: DB, id: string, a: AuthorRow | undefined) => !!a && (a.status === "approved" || isAdmin(db, id));
const listed = (a: AuthorRow | undefined) => !!a && a.status === "approved" && a.directory_visible === 1 && a.catalogue_number !== null;
const insider = (db: DB, actor: Actor) => !!actor && (isMember(db, actor.id) || isAdmin(db, actor));

/** Who may read a published article by this author: the author; anyone, a public one; the members and admins its audience reaches; and while the switch is on anyone, one for every member by a listed author. */
function readable(db: DB, actor: Actor, r: Pick<Row, "author_id" | "audience">, a: AuthorRow | undefined): boolean {
  if (!active(db, r.author_id, a)) return false;
  if (actor?.id === r.author_id || r.audience === "public") return true;
  if (insider(db, actor)) return postReach(db, actor)(r.author_id, r.audience);
  return r.audience === "members" && lexiconEveryoneOn() && listed(a);
}

function summary(r: Row, withCover: boolean): ArticleSummary {
  return {
    id: r.id, slug: r.slug, title: r.title, excerpt: excerptOf(r.body), publishedAt: r.published_at, status: r.status, audience: r.audience,
    ...(withCover && r.cover ? { cover: mediaUrl("feed", r.cover) } : {}),
  };
}

const lifted = (db: DB, memberId: string, month: string) => !!db.prepare("select 1 from article_lifts where member_id = ? and month = ?").get(memberId, month);

/**
 * Her allowance this month: articles first published this month, against her tier's `articlesPerMonth` (the one
 * entitlements table, src/server/entitlements.ts), or none once an admin lifted it. `member` is the account it is
 * for (her own session, or her account as an admin looks at it). `tierLimit` replaces her session's allowance with one
 * read elsewhere: Eve's answer about a member takes her stored tier's (`entitlementsOf`), never an admin role's.
 */
export function allowance(db: DB, member: SignedIn, month = monthOf(), tierLimit?: number | null): Allowance {
  const used = (db.prepare("select count(*) as n from articles where author_id = ? and first_published_month = ?").get(member.id, month) as { n: number }).n;
  if (lifted(db, member.id, month)) return { month, used, limit: null };
  const limit = tierLimit === undefined ? tierAllowance(db, member, "articlesPerMonth") : tierLimit ?? Infinity;
  return { month, used, limit: Number.isFinite(limit) ? limit : null };
}

function own(db: DB, me: string, id: unknown): Row {
  const row = db.prepare("select * from articles where id = ?").get(str(id, "article", 64)) as Row | undefined;
  if (!row || row.author_id !== me) throw GONE();
  return row;
}

/** Her own articles, drafts too, newest first, with this month's allowance. */
export function myArticles(c: Ctx): MyArticles {
  const me = requireMember(c.db, c.actor);
  const rows = c.db.prepare("select * from articles where author_id = ? order by created_at desc").all(me.id) as Row[];
  return { articles: rows.map((r) => ({ ...summary(r, true), body: r.body, revision: revisionOf(r) })), allowance: allowance(c.db, me), to: postsTo(c.db, me) };
}

/** One article's address. Null (404) for a draft or a removed one, and for an author no longer in; a sign-in note for a reader who may not read it yet, and a member's own when it is for another constellation. */
export function readArticle(c: Ctx, slug: unknown): ArticleRead {
  const row = c.db.prepare("select * from articles where slug = ?").get(str(slug, "article", 120)) as Row | undefined;
  if (!row) return null;
  const a = authorOf(c.db, row.author_id);
  const mine = c.actor?.id === row.author_id;
  if (row.status !== "published" && !mine) return null;
  if (!readable(c.db, c.actor, row, a)) return !active(c.db, row.author_id, a) ? null : insider(c.db, c.actor) ? { elsewhere: true } : { signIn: true };
  const admin = isAdmin(c.db, c.actor);
  const article: ArticleView = {
    // A visitor gets the cover of a public article only: the feed bucket serves her no other (`canSeeFeedFile`).
    ...summary(row, insider(c.db, c.actor) || mine || row.audience === "public"),
    body: row.body,
    // Member pages are members' only, and a Guest opens her own constellation's: anyone else gets her name without the link.
    author: { name: a?.full_name || "A member", slug: listed(a) && (mine || (insider(c.db, c.actor) && reachOf(c.db, c.actor)(row.author_id))) ? memberSlug({ name: a!.full_name, catalogueNumber: a!.catalogue_number! }) : undefined },
    mine, admin, indexable: lexiconEveryoneOn() && listed(a) && row.status === "published" && row.audience === "members",
    ...(admin ? { authorId: row.author_id } : {}),
  };
  return { article };
}

/**
 * A member's published articles for her profile's Articles tab, newest first, by her member page's slug. Empty for a
 * reader who may not read them, and for a member who isn't there.
 */
export function memberArticles(c: Ctx, input: unknown): ArticleSummary[] {
  const n = catalogueFromSlug(str(isObject(input) ? input.slug : undefined, "member", 200));
  if (n === null) return [];
  const owner = c.db.prepare("select id from profiles where catalogue_number = ?").get(n) as { id: string } | undefined;
  if (!owner) return [];
  const a = authorOf(c.db, owner.id);
  if (!active(c.db, owner.id, a)) return [];
  // Another reader sees only a listed member's articles, as she sees only listed members' pages.
  if (c.actor?.id !== owner.id && !listed(a) && !isAdmin(c.db, c.actor)) return [];
  // Her profile lists them on its Articles and socials tab, under the visibility she set for it (Lexicon §3).
  // A visitor reads it only when the tab is open to anyone (Everyone, with the Lexicon public). The tab covers this list;
  // a published article keeps its own link and its feed post (the setting on /account says so).
  if (c.actor?.id !== owner.id && !tabVisibleTo(c.db, c.actor, owner.id, "articles") && !tabOpenToAnyone(c.db, owner.id, "articles")) return [];
  const rows = c.db.prepare("select * from articles where author_id = ? and status = 'published' order by published_at desc").all(owner.id) as Row[];
  return rows.filter((r) => readable(c.db, c.actor, r, a)).map((r) => summary(r, insider(c.db, c.actor) || c.actor?.id === owner.id || r.audience === "public"));
}

/**
 * Publishes her article. The first time counts against this month's allowance and posts it to the feed, for whom the article is; publishing it
 * again after unpublishing counts nothing and posts nothing.
 */
export function publishArticle(c: Ctx, input: unknown): ArticleSummary {
  const me = requireMember(c.db, c.actor);
  return tx(c.db, () => {
    const row = own(c.db, me.id, isObject(input) ? input.id : undefined);
    if (row.status === "published") return summary(row, true);
    if (row.first_published_month === null) {
      // Her tier must carry articles (TIER_LOCKED otherwise), unless an admin lifted her limit this month.
      if (!lifted(c.db, me.id, monthOf())) requireFeature(c.db, me, "articles");
      const left = allowance(c.db, me);
      if (left.limit !== null && left.used >= left.limit) {
        throw new AccessError(left.limit === 0
          ? "Articles come with membership: your tier doesn’t include them."
          : `You’ve published ${left.used} of your ${left.limit} this month. Your next one can go out next month, or ask an admin.`, 409, "ARTICLE_LIMIT");
      }
      const at = new Date().toISOString();
      c.db.prepare("update articles set status = 'published', published_at = ?, first_published_month = ?, updated_at = ? where id = ?").run(at, monthOf(), at, row.id);
      c.db.prepare("insert into feed_posts (id, author_id, kind, body, article_id, audience) values (?, ?, 'update', ?, ?, ?)").run(randomUUID(), me.id, row.title, row.id, row.audience);
    } else {
      c.db.prepare("update articles set status = 'published', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?").run(row.id);
    }
    return summary(c.db.prepare("select * from articles where id = ?").get(row.id) as Row, true);
  });
}

/** Takes her article down: its page and its feed post go dark until she publishes it again. */
export function unpublishArticle(c: Ctx, input: unknown): ArticleSummary {
  const me = requireMember(c.db, c.actor);
  const row = own(c.db, me.id, isObject(input) ? input.id : undefined);
  c.db.prepare("update articles set status = 'draft', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?").run(row.id);
  return summary({ ...row, status: "draft" }, true);
}

/** A published article, with the id removeArticle takes and its author. */
export type ClubArticle = ArticleSummary & { author: { id: string; name: string } };

/**
 * Admins: every published article whose author is still in, newest first, from `offset` on. `query` keeps those with
 * every word in the title, the author's name or the text. A draft is its author's alone, so none is ever listed or counted.
 */
export function adminArticles(c: Ctx, input: unknown): { total: number; offset: number; articles: ClubArticle[] } {
  requireAdmin(c.db, c.actor);
  const { query, offset = 0 } = isObject(input) ? input : {};
  const words = query === undefined || query === null ? "" : str(query, "search", 120);
  if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) throw bad("offset");
  const found = (c.db.prepare("select * from articles where status = 'published' order by published_at desc, id desc").all() as Row[]).flatMap((r) => {
    const a = authorOf(c.db, r.author_id);
    if (!active(c.db, r.author_id, a) || !matchesSearch(words, [r.title, a!.full_name, r.body])) return [];
    return [{ ...summary(r, false), author: { id: r.author_id, name: a!.full_name || "A member" } }];
  });
  return { total: found.length, offset, articles: found.slice(offset) };
}

/** Admins: removes an article for good, its feed post and cover with it, logged. */
export function removeArticle(c: Ctx, input: unknown): void {
  const admin = requireAdmin(c.db, c.actor);
  const id = str(isObject(input) ? input.id : undefined, "article", 64);
  const row = c.db.prepare("select * from articles where id = ?").get(id) as Row | undefined;
  if (!row) throw GONE();
  tx(c.db, () => {
    logAudit(c.db, { actor: admin.id, kind: "article.removed", subject: { type: "article", id }, detail: { author: row.author_id, status: row.status } });
    c.db.prepare("delete from articles where id = ?").run(id);
  });
  if (row.cover) removeMedia("feed", row.cover);
}

/** Admins: lifts a member's allowance for this month, logged. */
export function liftArticleLimit(c: Ctx, input: unknown): Allowance {
  const admin = requireAdmin(c.db, c.actor);
  const memberId = str(isObject(input) ? input.memberId : undefined, "member", 64);
  if (!authorOf(c.db, memberId)) throw new AccessError("That member isn’t there.", 404);
  const month = monthOf();
  tx(c.db, () => {
    const made = c.db.prepare("insert into article_lifts (member_id, month, lifted_by) values (?, ?, ?) on conflict do nothing").run(memberId, month, admin.id);
    // Logged once: lifting a month already lifted changes nothing.
    if (made.changes) logAudit(c.db, { actor: admin.id, kind: "article.limit-lifted", subject: { type: "member", id: memberId }, detail: { month } });
  });
  return allowance(c.db, { id: memberId, email: "" }, month);
}

const slugify = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

/** Its words and cover as they stand, whatever its status: what `was` names. */
const revisionOf = (r: Pick<Row, "title" | "body" | "cover">) => createHash("sha256").update(JSON.stringify([r.title, r.body, r.cover])).digest("hex").slice(0, 32);

/**
 * `was`: the revision she was editing; a save over newer words (another tab or device) is refused. `audience`: who can
 * see it, sent only when she chose; left out, it stays as it is.
 */
export type ArticleInput = { audience?: unknown; was?: unknown; id?: unknown; title: unknown; body: unknown; cover?: Uint8Array | null; removeCover?: boolean };

/**
 * Saves her article: a new one starts as a draft with a fixed address; an edit keeps its address and status. A new
 * cover is checked before anything is written, and a failed save leaves no file behind; the cover it replaces goes after.
 */
export function saveArticle(c: Ctx, input: ArticleInput): ArticleSummary & { body: string } {
  const me = requireMember(c.db, c.actor);
  const title = str(input.title, "title", MAX_TITLE * 4).trim();
  // A form sends line breaks as CRLF: counted as typed.
  const body = str(input.body, "article", MAX_BODY * 2).replace(/\r\n?/g, "\n").trim();
  if (blank(title)) throw new AccessError("Please add a title.", 400);
  if ([...title].length > MAX_TITLE) throw new AccessError(`Please keep the title under ${MAX_TITLE} characters.`, 400);
  if (blank(body)) throw new AccessError("Please write your article.", 400);
  if (body.length > MAX_BODY) throw new AccessError(`Please keep the article under ${MAX_BODY.toLocaleString("en-US")} characters.`, 400);
  const audience = input.audience === undefined ? undefined : oneOf(input.audience, AUDIENCES, "audience");
  if (audience === "area" && !postsTo(c.db, me)) throw new AccessError("Choose your neighborhood on your profile first: it decides your constellation.", 409, "NO_CONSTELLATION");
  const was = input.id ? own(c.db, me.id, input.id) : null;
  // Once it has gone out, letting more people in comes with the plan that published it, as a post's does (setAudience); a
  // draft's is asked when it is published. Keeping it closer is never refused.
  if (was && audience && was.first_published_month !== null && widens(was.audience, audience) && !lifted(c.db, me.id, monthOf())) requireFeature(c.db, me, "articles");
  if (was && input.was && input.was !== revisionOf(was)) {
    throw new AccessError("This article was changed somewhere else after you opened it, so nothing was saved. Press Save changes again. If this comes back, copy your words, go back to your articles and open it again.", 409, "ARTICLE_CHANGED");
  }
  const id = was?.id ?? randomUUID();
  const cover = input.cover ? `${me.id}/article-${id}-${randomUUID().slice(0, 8)}.${checkImage(input.cover, MAX_FEED_IMAGE_EDGE)}` : null;
  const keep = input.removeCover ? null : was?.cover ?? null;
  try {
    if (cover) writeMedia("feed", cover, input.cover!);
    tx(c.db, () => {
      if (was) {
        c.db.prepare("update articles set title = ?, body = ?, cover = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') where id = ?").run(title, body, cover ?? keep, id);
        c.db.prepare("update feed_posts set body = ? where article_id = ?").run(title, id);
      } else {
        c.db.prepare("insert into articles (id, author_id, slug, title, body, cover) values (?, ?, ?, ?, ?, ?)")
          .run(id, me.id, `${slugify(title) || "article"}-${id.slice(0, 8)}`, title, body, cover);
      }
      // Its feed post goes with it, so a choice made after publishing holds in the feed too.
      if (audience) {
        c.db.prepare("update articles set audience = ? where id = ?").run(audience, id);
        c.db.prepare("update feed_posts set audience = ? where article_id = ?").run(audience, id);
      }
    });
  } catch (error) {
    if (cover) removeMedia("feed", cover);
    throw error;
  }
  if (was?.cover && was.cover !== (cover ?? keep)) removeMedia("feed", was.cover);
  const row = c.db.prepare("select * from articles where id = ?").get(id) as Row;
  return { ...summary(row, true), body: row.body };
}

/** The words plus one full-size cover and the multipart overhead. */
export const MAX_ARTICLE_REQUEST = MAX_UPLOAD_BYTES + 128 * 1024;
// 20 saves per member per 10 minutes, in memory (see rateLimit); members are vetted, this only stops a runaway.
const saveLimit = rateLimit(20, 10 * 60 * 1000);

/**
 * A save sent again because its answer was lost is the one already made. With other words by then, it is a save of the
 * same article, never a second draft: the page keeps one key for as long as its editor is open.
 */
const savedOnce = replays<ReturnType<typeof saveArticle>>();

/** POST /api/articles (FormData `id`, `was`, `title`, `body`, `audience`, `cover`, `removeCover`): size, membership and the limit before the body is read. */
export function articleRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, MAX_ARTICLE_REQUEST);
    const me = requireMember(c.db, c.actor);
    if (!saveLimit(me.id)) throw new HttpError("That’s a lot of saves at once. Please wait a few minutes.", 429);
    const form = await readForm(request);
    const file = form.get("cover");
    if (file !== null && typeof file === "string" && file !== "") throw bad("upload");
    const bytes = file && typeof file !== "string" && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : null;
    const article = { id: form.get("id") || undefined, was: form.get("was") || undefined, title: form.get("title") ?? "", body: form.get("body") ?? "", removeCover: form.get("removeCover") === "on", audience: form.get("audience") || undefined };
    const asked = { ...article, cover: bytes && createHash("sha256").update(bytes).digest("hex") };
    return savedOnce(request.headers.get("idempotency-key"), [me.id], asked, () => saveArticle(c, { ...article, cover: bytes }),
      (first) => saveArticle(c, { ...article, id: first.id, was: undefined, cover: bytes }));
  });
}
