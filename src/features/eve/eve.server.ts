// Server-only: the bridge between the admin's browser, the Eve service and the app. Three rules hold here:
// every call acts as a real admin (requireAdmin), the model can only *propose* a change, and only that admin's own
// signed-in request can run it.
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { tx, type DB } from "@/server/db";
import { AccessError, requireAdmin, type Actor } from "@/server/guard";
import { checkSize, HttpError, publicError, rateLimit, refusal, respond } from "@/server/request";
import { isObject } from "@/server/validate";
import { refuseOtherKeys, type EveCard } from "./cards.server";
import { EVE_OPERATIONS, type EveOperation, type Outcome } from "./catalog.server";

const ISSUER = "twc-app";
export const SESSION_AUDIENCE = "twc-eve";
export const TOOL_AUDIENCE = "twc-eve-tools";
const TOKEN_SECONDS = 300;
const PROPOSAL_MS = 15 * 60_000;
const MAX_MESSAGE_BYTES = 16_384;
const MAX_TOOL_BYTES = 40_000;
const MAX_INPUT = 32_000;
const MAX_RESULT = 60_000;
const PAGE = 25;
const MAX_PAGE = 50;

const messages = rateLimit(40, 10 * 60_000);
/** Messages one admin may send Eve in a UTC day, unless EVE_DAILY_MESSAGES says otherwise (audit A-37). */
export const DAILY_MESSAGES = 100;
/** A conversation older than this is ended at Eve and forgotten here, and a new one starts (Eve requests deletion of
 * a conversation's run data when it ends: at its end, after a day without a message, or here). */
export const SESSION_MAX_AGE_MS = 30 * 86_400_000;
const SWEEP_EVERY_MS = 60 * 60_000;
let lastSweep = 0;
const USAGE_DAYS = 30;

export function dailyMessageCap(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.EVE_DAILY_MESSAGES);
  return Number.isInteger(n) && n > 0 ? n : DAILY_MESSAGES;
}
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
/** Counts one message for today, unless the admin has reached the cap: the day it was counted on, or null then. */
export function countMessage(db: DB, actorId: string, cap = dailyMessageCap(), now = Date.now()): string | null {
  const day = dayOf(now);
  return tx(db, () => {
    db.prepare("delete from eve_usage where day < ?").run(dayOf(now - USAGE_DAYS * 86_400_000));
    const used = (db.prepare("select messages from eve_usage where actor_id = ? and day = ?").get(actorId, day) as { messages: number } | undefined)?.messages ?? 0;
    if (used >= cap) return null;
    db.prepare("insert into eve_usage (actor_id, day, messages) values (?, ?, 1) on conflict (actor_id, day) do update set messages = messages + 1").run(actorId, day);
    return day;
  });
}
/** Gives back a message counted on `day` (the day `countMessage` gave, even past midnight): Eve didn't take it. */
export function uncountMessage(db: DB, actorId: string, day: string): void {
  db.prepare("update eve_usage set messages = messages - 1 where actor_id = ? and day = ? and messages > 0").run(actorId, day);
}

/** How long ending a conversation may take: a stalled Eve must not hold the 410 or the sweep. */
const END_TIMEOUT_MS = 5_000;
/** Ends one conversation at Eve, as its owner. True once Eve has ended it, or says it was no longer active. */
async function endSession(sessionId: string, actorId: string, secret: string): Promise<boolean> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), END_TIMEOUT_MS);
  try {
    const ended = await fetch(`${eveUrl()}/eve/v1/session/${encodeURIComponent(sessionId)}/end`, {
      method: "POST", body: JSON.stringify({ reason: "30 days old" }), signal: stop.signal,
      headers: { authorization: `Bearer ${signEveToken(actorId, SESSION_AUDIENCE, secret)}`, "content-type": "application/json" },
    }).catch(() => null);
    return !!ended && (ended.ok || ended.status === 409);
  } finally {
    clearTimeout(timer);
  }
}
/**
 * Ends every conversation past its 30 days and forgets it here (audit A-37), so one nobody returns to, or one paused
 * at its usage ceiling, is not kept longer. At most once an hour, from any admin's chat; a failed end is tried again.
 */
export async function sweepOldSessions(db: DB, secret: string, now = Date.now()): Promise<void> {
  if (now - lastSweep < SWEEP_EVERY_MS) return;
  lastSweep = now;
  const old = db.prepare("select session_id, actor_id from eve_sessions where created_at < ?").all(new Date(now - SESSION_MAX_AGE_MS).toISOString()) as { session_id: string; actor_id: string }[];
  for (const { session_id, actor_id } of old) {
    if (await endSession(session_id, actor_id, secret)) db.prepare("delete from eve_sessions where session_id = ?").run(session_id);
  }
}
export const resetSessionSweep = () => { lastSweep = 0; };
const toolCalls = rateLimit(240, 10 * 60_000);

/** The shared secret, or null while Eve isn't set up (the assistant then says so and nothing else changes). */
export function eveSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.EVE_SHARED_SECRET ?? "";
  return secret.length >= 32 ? secret : null;
}
const eveUrl = (env: Record<string, string | undefined> = process.env) => (env.EVE_URL || "http://127.0.0.1:8790").replace(/\/+$/, "");

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");
const mac = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest();

export function signEveToken(sub: string, aud: string, secret: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const body = `${b64(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64(JSON.stringify({ iss: ISSUER, aud, sub, iat, exp: iat + TOKEN_SECONDS }))}`;
  return `${body}.${mac(body, secret).toString("base64url")}`;
}

/** The token's subject, or null for anything forged, expired, or meant for another audience. */
export function verifyEveToken(token: string, aud: string, secret: string, now = Date.now()): string | null {
  const [header, payload, signature, extra] = token.split(".");
  if (!header || !payload || !signature || extra !== undefined) return null;
  const expected = mac(`${header}.${payload}`, secret);
  const given = Buffer.from(signature, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const head = JSON.parse(Buffer.from(header, "base64url").toString()) as { alg?: unknown };
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString()) as { iss?: unknown; aud?: unknown; sub?: unknown; exp?: unknown };
    if (head.alg !== "HS256" || claims.iss !== ISSUER || claims.aud !== aud) return null;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= now || typeof claims.sub !== "string" || !claims.sub) return null;
    return claims.sub;
  } catch {
    return null;
  }
}

const SECRET_KEY = /token|secret|password|hash|cookie/i;

/** Drops credential-like fields at any depth, so they never reach the model. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, v]) => [key, redact(v)]));
}

function page(items: unknown[], query: string, offset: number, limit: number) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = terms.length ? items.filter((item) => { const text = JSON.stringify(item).toLowerCase(); return terms.every((t) => text.includes(t)); }) : items;
  return { total: hits.length, offset, items: hits.slice(offset, offset + limit) };
}

/** A read's answer for the model: no credentials, one page of each list, and a bounded size. */
export function shapeRead(result: unknown, options: { query?: unknown; offset?: unknown; limit?: unknown } = {}): unknown {
  const query = typeof options.query === "string" ? options.query.slice(0, 120) : "";
  const offset = Number.isInteger(options.offset) && (options.offset as number) > 0 ? (options.offset as number) : 0;
  const limit = Number.isInteger(options.limit) ? Math.min(Math.max(options.limit as number, 1), MAX_PAGE) : PAGE;
  const clean = redact(result);
  const shaped = Array.isArray(clean)
    ? page(clean, query, offset, limit)
    : isObject(clean)
      ? Object.fromEntries(Object.entries(clean).map(([key, v]) => [key, Array.isArray(v) ? page(v, query, offset, limit) : v]))
      : clean;
  const text = JSON.stringify(shaped ?? null);
  if (text.length > MAX_RESULT) return { tooLarge: true, message: "That result is too large. Search with a query or ask for a smaller limit." };
  return shaped ?? null;
}

const operation = (name: unknown, kind: EveOperation["kind"]): EveOperation => {
  const op = typeof name === "string" && Object.hasOwn(EVE_OPERATIONS, name) ? EVE_OPERATIONS[name] : undefined;
  if (!op || op.kind !== kind) throw new AccessError(`Unknown ${kind} operation.`, 400);
  return op;
};

export const eveCatalog = () => Object.entries(EVE_OPERATIONS).map(([name, { kind, area, label, input, notifies, destructive }]) =>
  ({ name, kind, area, label, input, ...(notifies ? { notifies } : {}), ...(destructive ? { destructive } : {}) }));

/**
 * Stores a change for the admin to confirm. One that can't be put on a card is refused here instead: a key the
 * operation doesn't take, input its own check refuses, or a target that isn't there.
 */
export async function propose(c: Ctx, name: unknown, input: unknown, now = Date.now()): Promise<{ proposalId: string; status: "waiting_for_admin" }> {
  const { db } = c;
  const me = requireAdmin(db, c.actor);
  const op = operation(name, "write");
  const text = JSON.stringify(input ?? {});
  if (text.length > MAX_INPUT) throw new AccessError("That change is too large.", 400);
  await cardOf(c, op, input ?? {});
  const id = randomUUID();
  db.prepare("insert into eve_proposals (id, actor_id, operation, input, expires_at) values (?, ?, ?, ?, ?)")
    .run(id, me.id, name as string, text, new Date(now + PROPOSAL_MS).toISOString());
  return { proposalId: id, status: "waiting_for_admin" };
}

type ProposalRow = { id: string; operation: string; input: string; expires_at: string };

/** What a write's input may be: an object of only the keys it takes, that passes its own check. */
function checkInput(op: EveOperation, input: unknown): Record<string, unknown> {
  if (!isObject(input)) throw new AccessError("Invalid request.", 400);
  op.check?.(input);
  refuseOtherKeys(input, op.keys ?? []);
  return input;
}
/**
 * The confirm card for one change, read from the database and the calendar by its operation (cards.server.ts). A write
 * that only touches the database is run first and rolled back, so a change it would refuse has no card.
 */
async function cardOf(c: Ctx, op: EveOperation, input: unknown): Promise<EveCard> {
  const checked = checkInput(op, input);
  if (!op.describe) throw new AccessError("That request wasn’t found.", 404);
  if (op.rehearse) {
    const rehearse = op.rehearse;
    tx(c.db, () => {
      const result = rehearse === true ? op.run(c, checked) : rehearse(c, checked);
      if (result instanceof Promise) {
        result.catch(() => undefined);
        throw new Error("A write that isn’t synchronous can’t be rehearsed.");
      }
      return null;
    }, "rollback");
  }
  return op.describe(c, checked);
}
/** What a card says, as one value: Confirm sends it back, so the change runs only if it would still say the same. */
const seenOf = (card: EveCard) => createHash("sha256").update(JSON.stringify([card.target, card.rows, card.emails, card.notes])).digest("hex").slice(0, 32);
export const CARD_CHANGED = "What this change would do is no longer what its card said. Read the card again, then confirm.";
/** Thrown by a write that was handed a different card than the one confirmed, before it wrote anything. */
class CardChanged extends Error {
  /** `reason` is set when the card couldn't be made at all (a version that moved on between the two reads). */
  constructor(readonly reason?: string) { super(reason ?? CARD_CHANGED); }
}

export type ProposalCard = {
  id: string; label: string; area: string; notifies: boolean; destructive: boolean; expiresAt: string;
  /** Names what this card says; Confirm sends it back. Empty for a card with a problem. */
  seen: string;
  /** Set when the change can no longer be described (its target is gone, the calendar is down): it can only be cancelled. */
  problem?: string;
} & EveCard;

/** This admin's waiting changes, each described from the stored operation and input (never the model's own summary). */
export async function listProposals(c: Ctx, now = Date.now()): Promise<ProposalCard[]> {
  const { db } = c;
  const me = requireAdmin(db, c.actor);
  const iso = new Date(now).toISOString();
  db.prepare("update eve_proposals set status = 'expired', input = '{}', decided_at = ? where actor_id = ? and status = 'pending' and expires_at <= ?").run(iso, me.id, iso);
  const rows = db.prepare("select id, operation, input, expires_at from eve_proposals where actor_id = ? and status = 'pending' order by created_at").all(me.id) as ProposalRow[];
  // Side by side: a card that waits on the calendar doesn't hold up the others.
  const cards = await Promise.all(rows.map(async (row): Promise<ProposalCard | null> => {
    const op = Object.hasOwn(EVE_OPERATIONS, row.operation) ? EVE_OPERATIONS[row.operation] : undefined;
    if (!op || op.kind !== "write") return null;
    const head = { id: row.id, label: op.label, area: op.area, notifies: !!op.notifies, destructive: !!op.destructive, expiresAt: row.expires_at };
    try {
      const card = await cardOf(c, op, JSON.parse(row.input));
      return { ...head, ...card, seen: seenOf(card) };
    } catch (error) {
      return { ...head, target: null, rows: [], emails: null, notes: [], seen: "", problem: publicError(error).message.slice(0, 300) };
    }
  }));
  return cards.filter((card) => card !== null);
}

/**
 * Runs or cancels one waiting change. Claiming the row first means a double click can't run it twice. A confirm names
 * the card it was shown (`seen`): the card is read again, and if it can't be, or no longer says the same (a guest
 * answered, someone else changed the row), nothing runs and the change waits for her to read it again. A write that
 * reads its facts once more after an `await` (a cancel reads who is on the event) puts them to the same card through
 * `agreed`, before it writes.
 */
export async function decideProposal(c: Ctx, id: unknown, decision: unknown, seen?: unknown, now = Date.now()): Promise<{ ok: boolean; label: string; error?: string; result?: unknown; outcome?: Outcome }> {
  const me = requireAdmin(c.db, c.actor);
  if (typeof id !== "string" || id.length > 64) throw new AccessError("That request wasn’t found.", 404);
  if (decision !== "confirm" && decision !== "cancel") throw new AccessError("Choose confirm or cancel.", 400);
  const iso = new Date(now).toISOString();
  const row = c.db.prepare("select id, operation, input, expires_at from eve_proposals where id = ? and actor_id = ?").get(id, me.id) as ProposalRow | undefined;
  if (!row) throw new AccessError("That request wasn’t found.", 404);
  const op = Object.hasOwn(EVE_OPERATIONS, row.operation) ? EVE_OPERATIONS[row.operation] : undefined;
  if (!op || op.kind !== "write") throw new AccessError("That request wasn’t found.", 404);
  const next = decision === "confirm" ? "running" : "cancelled";
  const clearInput = decision === "cancel" ? ", input = '{}'" : "";
  const claimed = c.db.prepare(`update eve_proposals set status = ?, decided_at = ?${clearInput} where id = ? and actor_id = ? and status = 'pending' and expires_at > ?`)
    .run(next, iso, id, me.id, iso);
  if (!claimed.changes) throw new AccessError("That request expired or was already handled.", 409);
  if (decision === "cancel") return { ok: false, label: op.label };
  const failed = (error: unknown) => {
    const message = publicError(error).message.slice(0, 300);
    c.db.prepare("update eve_proposals set status = 'failed', input = '{}', error = ? where id = ?").run(message, id);
    return { ok: false, label: op.label, error: message };
  };
  // Nothing ran: the change goes back to waiting, where its card says what is the matter and it can be cancelled.
  const refused = (message: string) => {
    c.db.prepare("update eve_proposals set status = 'pending', decided_at = null where id = ? and status = 'running'").run(id);
    return new AccessError(message, 409);
  };
  let input: unknown;
  let current: string;
  try {
    input = JSON.parse(row.input);
    current = seenOf(await cardOf(c, op, input));
  } catch (error) {
    throw refused(`This change can’t be confirmed: ${publicError(error).message.slice(0, 300)}`);
  }
  if (current !== seen) throw refused(CARD_CHANGED);
  try {
    const given = checkInput(op, input);
    const result = await op.run(c, given, (card) => {
      let made: EveCard;
      try {
        made = card();
      } catch (error) {
        throw new CardChanged(publicError(error).message.slice(0, 300));
      }
      if (seenOf(made) !== seen) throw new CardChanged();
    });
    c.db.prepare("update eve_proposals set status = 'done', input = '{}' where id = ?").run(id);
    // What it really did (an email that didn't go included), from what it returned: the admin sees it and Eve is told it.
    let outcome: Outcome | undefined;
    try { outcome = op.outcome?.(c, given, result); } catch { outcome = { text: "It ran, but what it did couldn’t be read back. Check the page before trying again.", ok: false }; }
    return { ok: true, label: op.label, ...(op.revealResult ? { result } : {}), ...(outcome ? { outcome } : {}) };
  } catch (error) {
    if (error instanceof CardChanged) throw refused(error.reason ? `This change can’t be confirmed: ${error.reason}` : CARD_CHANGED);
    return failed(error);
  }
}

/** The Eve service calling back. Its signed token names the admin; that admin is checked again on every call. */
export async function toolRequest(db: DB, request: Request): Promise<Response> {
  return respond(async () => {
    const secret = eveSecret();
    if (!secret) throw new HttpError("Eve isn’t set up.", 503);
    const bearer = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1] ?? "";
    const sub = verifyEveToken(bearer, TOOL_AUDIENCE, secret);
    const user = sub ? db.prepare(`select id, email from "user" where id = ?`).get(sub) as { id: string; email: string } | undefined : undefined;
    if (!user) throw new AccessError("Please sign in.", 401);
    const actor: Actor = { id: user.id, email: user.email };
    const c: Ctx = { db, actor };
    requireAdmin(db, actor);
    if (!toolCalls(user.id)) throw new HttpError("Eve is doing too much at once. Try again shortly.", 429);
    checkSize(request, MAX_TOOL_BYTES);
    const body = await request.json().catch(() => null) as unknown;
    if (!isObject(body)) throw new AccessError("Invalid request.", 400);
    if (body.action === "catalog") return { operations: eveCatalog() };
    if (body.action === "read") return { data: shapeRead(await operation(body.operation, "read").run(c, body.input ?? {}), body) };
    if (body.action === "propose") return propose(c, body.operation, body.input);
    throw new AccessError("Invalid request.", 400);
  });
}

const SESSION_PATH = /^v1\/session(?:\/([\w-]{1,128})(?:\/(stream|cancel|end))?)?$/;

/** The admin's browser to the Eve service: admin-only, one conversation per owner, and only the chat routes. */
export async function proxyEve(c: Ctx, request: Request, path: string): Promise<Response> {
  try {
    const me = requireAdmin(c.db, c.actor);
    const secret = eveSecret();
    if (!secret) return refusal(new HttpError("Eve isn’t set up yet.", 503));
    const match = SESSION_PATH.exec(path);
    if (!match) throw new AccessError("Not found.", 404);
    const [, sessionId, action] = match;
    const method = request.method;
    if (method !== (action === "stream" ? "GET" : "POST")) throw new AccessError("Not found.", 404);
    if (sessionId) {
      const owner = c.db.prepare("select actor_id, created_at from eve_sessions where session_id = ?").get(sessionId) as { actor_id: string; created_at: string } | undefined;
      if (owner?.actor_id !== me.id) throw new AccessError("Not found.", 404);
      // A message to a conversation past its 30 days ends it; the chat then starts a new one (eve-llm.ts).
      if (method === "POST" && !action && Date.now() - Date.parse(owner.created_at) > SESSION_MAX_AGE_MS) {
        if (await endSession(sessionId, me.id, secret)) c.db.prepare("delete from eve_sessions where session_id = ?").run(sessionId);
        throw new HttpError("This conversation is 30 days old, so Eve starts a new one.", 410);
      }
    }
    void sweepOldSessions(c.db, secret).catch(() => undefined);
    let body: string | undefined;
    let counted: string | null = null;
    if (method === "POST") {
      checkSize(request, MAX_MESSAGE_BYTES);
      if (!action && !messages(me.id)) throw new HttpError("That’s a lot of messages. Try again in a few minutes.", 429);
      body = await request.text();
      if (!action) {
        const cap = dailyMessageCap();
        counted = countMessage(c.db, me.id, cap);
        if (!counted) throw new HttpError(`That’s today’s ${cap} messages to Eve. She’s back at midnight UTC.`, 429);
      }
    }
    const search = new URL(request.url).search;
    const upstream = await fetch(`${eveUrl()}/eve/${path}${action === "stream" ? search : ""}`, {
      method, body, signal: request.signal,
      headers: { authorization: `Bearer ${signEveToken(me.id, SESSION_AUDIENCE, secret)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    }).catch(() => null);
    // Given back only when Eve refused it, or never answered and the admin didn't stop it: a stopped request may
    // still have reached Eve, so its message stays counted.
    if (counted && (upstream ? !upstream.ok : !request.signal.aborted)) uncountMessage(c.db, me.id, counted);
    if (!upstream) return refusal(new HttpError("Eve isn’t answering right now.", 502));
    const started = upstream.headers.get("x-eve-session-id")?.trim();
    let text: string | null = null;
    let created = started;
    if (!sessionId && upstream.ok) {
      text = await upstream.text();
      try { created = (JSON.parse(text) as { sessionId?: string }).sessionId ?? started; } catch { /* the header above still names it */ }
      if (created && /^[\w-]{1,128}$/.test(created)) c.db.prepare("insert or ignore into eve_sessions (session_id, actor_id) values (?, ?)").run(created, me.id);
    }
    const headers = new Headers({ "cache-control": "no-store, no-transform" });
    for (const name of ["content-type", "x-eve-session-id"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(text ?? upstream.body, { status: upstream.status, headers });
  } catch (error) {
    return refusal(error);
  }
}
