// Server-only: personal member review links (migration 0003). Admins mint, list and revoke (requireAdmin); the
// token holder — no session needed, the link is the credential — reads her own prefill and sends one review.
// Only the token's SHA-256 is stored and the URL is returned once, to the minting admin (FIX-IN-REBUILD CRM-171), or
// emailed to her (`emailPersonalLink`), and then it is returned to nobody.
// Bad, used, expired, revoked and not-a-member tokens all look the same (OPS-027), so links can't be probed.
import { createHash, randomBytes } from "node:crypto";
import { assertFormOpen } from "@/features/forms-state/forms-state.server";
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { now, tx, type DB } from "@/server/db";
import { appUrl } from "@/server/email";
import { AccessError, isMember, requireAdmin } from "@/server/guard";
import { decide, firstName, notify, notifyAdmins, oneLine } from "@/server/notify";
import { retireEmails } from "@/server/outbox";
import { replays } from "@/server/replays";
import { checkSize, clientIp, HttpError, rateLimit, respond } from "@/server/request";
import { bad, isObject, str, type Json } from "@/server/validate";
import { personalLinkMail } from "./link-email";
import { checkReview, FORM_VERSION, INFO_FIELDS, type InfoField } from "./schema";

/** The old intake's LINK_TTL_DAYS default. */
export const LINK_TTL_DAYS = 30;
const TOKEN = /^[A-Za-z0-9_-]{43}$/; // 32 random bytes, base64url
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
/** The one answer for every token that doesn't open the form. */
export const INVALID_LINK = "This link isn’t valid: it may have expired or already been used. Reply to your invitation email and we’ll send a fresh one.";
const invalidLink = () => new HttpError(INVALID_LINK, 404);

export type LinkState = { state: "active" | "used" | "expired"; created_at: string; expires_at: string; used_at: string | null };
export type MintedLink = { url: string; expires_at: string };
export type ReviewPrefill = { firstName: string; values: Record<InfoField, string> };
export type AdminReview = { id: string; member_id: string; full_name: string; answers: { [key: string]: Json }; created_at: string };
/** A review in her details: waiting or handled, with when it was last marked handled (from audit_log; null before that was logged). */
export type PastReview = AdminReview & { status: "new" | "done"; handled_at: string | null };

const memberIdOf = (input: unknown) => {
  if (!isObject(input)) throw bad("member");
  return str(input.member_id, "member", 64);
};

/** Which kind of personal link an admin mints: the member review (default) or the Weekly Spotlight (OPS-028). */
export type Purpose = "review" | "spotlight";
/** Every kind a token can open: an admin's, or a guest invitation (SYE-70), which a member mints for her guest. */
export type LinkPurpose = Purpose | "guest";
const purposeOf = (input: unknown): Purpose => {
  const p = isObject(input) ? input.purpose : undefined;
  if (p === undefined || p === "review") return "review";
  if (p === "spotlight") return p;
  throw bad("link");
};

// ---------- Admin ----------

/**
 * A new review (or, with `purpose: "spotlight"`, Spotlight) link for an approved member, valid LINK_TTL_DAYS. Any
 * live link of that kind she has is retired first (one live link per kind, CRM-084). The raw token exists only in
 * the returned URL: /review?t=… or /spotlight?t=… (the old intake's paths, so cutover redirects keep the query).
 */
export function mintReviewLink({ db, actor }: Ctx, input: unknown): MintedLink {
  const me = requireAdmin(db, actor);
  const memberId = memberIdOf(input);
  const purpose = purposeOf(input);
  if (!isMember(db, memberId)) throw new AccessError("Personal links are for approved members.", 400);
  const token = randomBytes(32).toString("base64url");
  const at = now();
  const expires_at = new Date(Date.now() + LINK_TTL_DAYS * 86_400_000).toISOString();
  tx(db, () => {
    retire(db, memberId, purpose, at);
    db.prepare("insert into member_links (member_id, purpose, token_hash, created_by, created_at, expires_at) values (?, ?, ?, ?, ?, ?)")
      .run(memberId, purpose, hashToken(token), me.id, at, expires_at);
  });
  return { url: `${appUrl()}/${purpose}?t=${token}`, expires_at };
}

/** Ends her live link of that kind now (CRM-086); returns how many were live (0 or 1). */
export function revokeReviewLink({ db, actor }: Ctx, input: unknown): number {
  requireAdmin(db, actor);
  return retire(db, memberIdOf(input), purposeOf(input), now());
}

/** Ends her live link of that kind, and takes back an email still waiting to bring it to her. */
const retire = (db: DB, memberId: string, purpose: Purpose, at: string) => tx(db, () => {
  retireEmails(db, linkTopic(purpose, memberId));
  return Number(db.prepare("update member_links set expires_at = ? where member_id = ? and purpose = ? and used_at is null and expires_at > ?")
    .run(at, memberId, purpose, at).changes);
});
const linkTopic = (purpose: Purpose, memberId: string) => `personal-link:${purpose}:${memberId}`;

export const LINK_EMAIL_OFF = "She turned Community emails off, so the site won’t email her this link. Create the link instead and send it to her yourself.";
/** The email that would bring her a personal link, with `link` in it: to her account's address, refused when her choice says no. */
export function linkEmail(db: DB, memberId: string, purpose: Purpose, link: string): { to: string; subject: string; text: string } {
  const her = db.prepare(`select p.full_name as name, u.email from profiles p join "user" u on u.id = p.id where p.id = ?`).get(memberId) as { name: string; email: string };
  if (!decide(db, { kind: "member.personal_link", to: her.email, userId: memberId }).send) throw new AccessError(LINK_EMAIL_OFF, 409);
  return { to: her.email, ...personalLinkMail(purpose, firstName(her.name), link, LINK_TTL_DAYS) };
}

/**
 * Mints her link and emails it to her, all in one transaction: the URL goes into the outbox row and nowhere else, so
 * neither what this returns nor its audit row holds it.
 */
export function emailPersonalLink(c: Ctx, input: unknown): { expires_at: string } {
  const { db } = c;
  const me = requireAdmin(db, c.actor);
  return tx(db, () => {
    const { url, expires_at } = mintReviewLink(c, input);
    const [memberId, purpose] = [memberIdOf(input), purposeOf(input)];
    notify(db, { kind: "member.personal_link", userId: memberId, topic: linkTopic(purpose, memberId), ...linkEmail(db, memberId, purpose, url) });
    logAudit(db, { actor: me.id, kind: "member.link_emailed", subject: { type: "member", id: memberId }, detail: { purpose } });
    return { expires_at };
  });
}

export const linkState = (row: Omit<LinkState, "state">, at = now()): LinkState["state"] =>
  row.used_at ? "used" : row.expires_at > at ? "active" : "expired";

/** Each member's newest link of that kind and its state (CRM-085); members who never had one are absent. */
export function reviewLinkStates({ db, actor }: Ctx, input?: unknown): Record<string, LinkState> {
  requireAdmin(db, actor);
  const purpose = purposeOf(input);
  const rows = db.prepare(`select member_id, created_at, expires_at, used_at from member_links l where purpose = ?
    and rowid = (select max(rowid) from member_links where member_id = l.member_id and purpose = l.purpose)`).all(purpose) as
    (Omit<LinkState, "state"> & { member_id: string })[];
  const at = now();
  return Object.fromEntries(rows.map(({ member_id, ...row }) => [member_id, { ...row, state: linkState(row, at) }]));
}

/** Reviews nobody has handled yet, newest first (CRM-034, CRM-096). */
export function adminReviews({ db, actor }: Ctx): AdminReview[] {
  requireAdmin(db, actor);
  const rows = db.prepare(`select r.id, r.member_id, p.full_name, r.answers, r.created_at from member_reviews r join profiles p on p.id = r.member_id
    where r.status = 'new' order by r.created_at desc, r.rowid desc`).all() as (Omit<AdminReview, "answers"> & { answers: string })[];
  return rows.map((r) => ({ ...r, answers: JSON.parse(r.answers) as AdminReview["answers"] }));
}

/**
 * Every review, waiting and handled, by member, newest first (audit A-29): a handled review leaves the Member reviews
 * card but stays in her details, with the permissions she gave in it.
 */
export function memberReviewHistory({ db, actor }: Ctx): Record<string, PastReview[]> {
  requireAdmin(db, actor);
  const rows = db.prepare(`select r.id, r.member_id, p.full_name, r.answers, r.created_at, r.status,
      (select max(a.at) from audit_log a where a.subject_type = 'member_review' and a.subject_id = r.id and a.kind = 'review.handled') as handled_at
    from member_reviews r join profiles p on p.id = r.member_id
    order by r.created_at desc, r.rowid desc`).all() as (Omit<PastReview, "answers"> & { answers: string })[];
  const byMember: Record<string, PastReview[]> = {};
  for (const r of rows) (byMember[r.member_id] ??= []).push({ ...r, answers: JSON.parse(r.answers) as PastReview["answers"] });
  return byMember;
}

/**
 * Marks a review handled, and records who did and when in audit_log in the same transaction (audit A-29). Only the
 * move from waiting to handled is logged: a repeat (a second tab, a double click) changes nothing and writes no row,
 * so the handled date stays the first one.
 */
export function markReviewDone({ db, actor }: Ctx, input: unknown): void {
  const me = requireAdmin(db, actor);
  if (!isObject(input)) throw bad("review");
  const id = str(input.id, "review", 64);
  tx(db, () => {
    const review = db.prepare("update member_reviews set status = 'done' where id = ? and status = 'new' returning member_id").get(id) as { member_id: string } | undefined;
    if (!review) {
      if (db.prepare("select 1 from member_reviews where id = ?").get(id)) return;
      throw new AccessError("We couldn’t find that review. It may have been removed; reload the page.", 404);
    }
    logAudit(db, { actor: me.id, kind: "review.handled", subject: { type: "member_review", id }, detail: { member: review.member_id } });
  });
}

// ---------- The token holder ----------

/** The live link of that kind behind a token, for a member who is still approved; undefined for anything else. */
export function activeLink(db: DB, token: unknown, purpose: LinkPurpose = "review"): { id: string; member_id: string } | undefined {
  if (typeof token !== "string" || !TOKEN.test(token)) return undefined;
  return db.prepare(`select l.id, l.member_id from member_links l join profiles p on p.id = l.member_id
    where l.token_hash = ? and l.purpose = ? and l.used_at is null and l.expires_at > ? and p.status = 'approved'`)
    .get(hashToken(token), purpose, now()) as { id: string; member_id: string } | undefined;
}

/**
 * Her own details to prefill the form (OPS-143): the profile, gaps filled from her newest approved application.
 * Null when the token doesn't open the form. Reading never uses the link up.
 */
export function openReview({ db }: Ctx, input: unknown): ReviewPrefill | null {
  const link = activeLink(db, isObject(input) ? input.token : undefined);
  if (!link) return null;
  const values = memberValues(db, link.member_id);
  return { firstName: values.full_name.split(/\s+/)[0] || "there", values };
}

/** Her details from the profile, gaps filled from her newest approved application; each capped at 300 characters. */
export function memberValues(db: DB, memberId: string): Record<InfoField, string> {
  const p = db.prepare(`select p.full_name, p.business, p.role_title, p.website, p.neighborhood, u.email from profiles p join "user" u on u.id = p.id
    where p.id = ?`).get(memberId) as { full_name: string; business: string; role_title: string; website: string; neighborhood: string | null; email: string };
  const app = db.prepare(`select full_name, neighborhood, answers from applications where user_id = ? and status = 'approved'
    order by created_at desc limit 1`).get(memberId) as { full_name: string; neighborhood: string; answers: string } | undefined;
  const a = (app ? JSON.parse(app.answers) : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const values: Record<InfoField, string> = {
    full_name: p.full_name || s(app?.full_name),
    email: p.email,
    business_practice: p.business || s(a.business),
    profession_role: p.role_title || s(a.role),
    website_social: p.website || s(a.website) || s(a.instagram),
    neighborhood_city: p.neighborhood || s(app?.neighborhood) || s(a.basedIn),
    interests: "",
  };
  for (const { name } of INFO_FIELDS) values[name] = values[name].slice(0, 300);
  return values;
}

export const isBot = (input: Record<string, unknown>) => input.honeypot !== undefined && input.honeypot !== "" && input.honeypot !== null;

/**
 * Stores her review and uses the link up, in one transaction: the conditional update is the single-use check, so
 * two sends racing on one link store one review (OPS-088). Her profile is never touched — a person acts on it.
 * Returns the stored review's id, or null for a bot (nothing stored, so nothing to announce).
 */
export function submitReview({ db }: Ctx, input: unknown): string | null {
  if (!isObject(input)) throw bad("review");
  if (isBot(input)) return null;
  assertFormOpen(db, "review");
  const link = activeLink(db, input.token);
  if (!link) throw invalidLink();
  const checked = checkReview(input);
  if ("errors" in checked) throw new AccessError(Object.values(checked.errors)[0]!, 400);
  const at = now();
  return tx(db, () => {
    const used = db.prepare("update member_links set used_at = ? where id = ? and used_at is null and expires_at > ?").run(at, link.id, at).changes;
    if (!used) throw invalidLink();
    const row = db.prepare("insert into member_reviews (link_id, member_id, answers, form_version, created_at) values (?, ?, ?, ?, ?) returning id")
      .get(link.id, link.member_id, JSON.stringify(checked.value), FORM_VERSION, at) as { id: string };
    return row.id;
  });
}

/** What the alert says about her choice, in words an admin can act on. */
const STAYING: Record<string, string> = { keep: "wants to stay connected", leave: "wants to leave and asks for their active member information to be removed", contact_me: "isn’t sure and asks to be contacted" };

/**
 * Tells every admin a review is waiting (the stored review, not the form post): who sent it and the one decision that
 * needs a person — the full answers stay in /admin. Never throws: the review is already stored and the link used.
 */
export function alertReview(db: DB, reviewId: string): void {
  try {
    const r = db.prepare(`select p.full_name, r.answers from member_reviews r join profiles p on p.id = r.member_id where r.id = ?`)
      .get(reviewId) as { full_name: string; answers: string } | undefined;
    if (!r) return;
    const { membership } = JSON.parse(r.answers) as { membership?: string };
    const text = [`${oneLine(r.full_name)} has sent a member review and ${STAYING[membership ?? ""] ?? "answered"}.`, "",
      `Read it, apply what it asks and mark it handled in the Member reviews card: ${appUrl()}/admin/reviews`].join("\n");
    if (!notifyAdmins(db, { kind: "admin.review", topic: `review-alert:${reviewId}`, subject: oneLine(`Member review: ${r.full_name}`), text })) console.warn("[review] stored, but no admin alert was queued");
  } catch {
    console.warn("[review] stored, but the admin alert failed");
  }
}

// ponytail: 10 per client IP per 10 minutes, in memory (see rateLimit); generous because a link opens once anyway.
const limit = rateLimit(10, 10 * 60 * 1000);

/** Her link opens once, so a send repeated because its answer was lost is answered as the first was. */
const once = replays<void>();
/** The same send with other answers: the first ones are in, and the link is used. */
export const alreadySent = (what: "review" | "answers") =>
  new HttpError(`We already have the ${what} you sent a moment ago, without what you’ve changed since. Reply to your invitation email if something needs correcting.`, 409);

/** POST /api/review (JSON, ≤ 32 KB, the old intake's cap): size and the per-IP limit are checked before the body is read. */
export function reviewRequest(c: Ctx, request: Request): Promise<Response> {
  return respond(async () => {
    checkSize(request, 32 * 1024);
    if (!limit(clientIp(request.headers))) throw new HttpError("Too many tries from here. Please try again later.", 429);
    let input: unknown;
    try {
      input = await request.json();
    } catch {
      throw bad("review");
    }
    // The review and its admin alert are one transaction: no stored review without its alert (the outbox sends it).
    once(request.headers.get("idempotency-key"), [isObject(input) ? String(input.token) : ""], input, () => tx(c.db, () => {
      const id = submitReview(c, input);
      if (id) alertReview(c.db, id);
    }), () => { throw alreadySent("review"); });
  });
}
