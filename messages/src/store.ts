// All of the service's SQL, parameterised, in this one file. Every read and write of a conversation or message checks in
// SQL that the caller is one of its two members: someone else's conversation or message is always NOT_FOUND. The rate
// limits are counted in the database (many instances answer). Times come from `ctx.now`, never from the database.
import { MAX_BODY, OPENS_PER_DAY, PAGE_SIZE, SENDS_PER_MINUTE, type Conversation, type Message, type MessagePage } from "../../src/features/messages/wire.ts";
import { withTx, type DbPool, type Queryable, type Row } from "./db.ts";
import { refuse } from "./errors.ts";

export type Ctx = { pool: DbPool; now: () => number };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
const LIST_LIMIT = 200;
const AFTER_LIMIT = 200;
const NOTICE_LIMIT = 500;
export const USERS_PAGE = 500;
const MINUTE = 60_000;
const DAY = 86_400_000;

const iso = (ms: number) => new Date(ms).toISOString();
const stamp = (v: unknown) => (v instanceof Date ? v : new Date(String(v))).toISOString();
/** The pair in the one fixed order the table stores (bytewise, as COLLATE "C"). */
const pair = (x: string, y: string): [string, string] => (Buffer.compare(Buffer.from(x), Buffer.from(y)) < 0 ? [x, y] : [y, x]);

// ---------------------------------------------------------------------------------------------------------------------
// Rows to the wire's shapes.

const MESSAGE_COLUMNS = "m.id, m.conversation_id, m.sender, m.body, m.deleted, m.client_id, m.created_at";

function toMessage(r: Row, viewer: string, prefix = ""): Message {
  const m: Message = { id: Number(r[`${prefix}id`]), conversationId: String(r[`${prefix}conversation_id`]), from: String(r[`${prefix}sender`]), body: r[`${prefix}deleted`] ? "" : String(r[`${prefix}body`]), createdAt: stamp(r[`${prefix}created_at`]) };
  if (r[`${prefix}deleted`]) m.deleted = true;
  // The sender's own key goes back to her alone.
  if (r[`${prefix}sender`] === viewer && r[`${prefix}client_id`]) m.clientId = String(r[`${prefix}client_id`]);
  return m;
}

/** One conversation as `$1` sees it. `$1` is the viewer; the filter's own parameters follow from `$2`. */
const CONVERSATION = `
  SELECT c.id, c.updated_at, o.other,
    COALESCE(my.position, 0) AS my_read,
    COALESCE(th.shown, 0) AS their_read,
    EXISTS (SELECT 1 FROM blocks k WHERE k.blocker = $1 AND k.blocked = o.other) AS blocked,
    (SELECT count(*) FROM messages u WHERE u.conversation_id = c.id AND u.sender <> $1 AND NOT u.deleted AND u.id > COALESCE(my.position, 0)) AS unread,
    lm.id AS m_id, lm.conversation_id AS m_conversation_id, lm.sender AS m_sender, lm.body AS m_body, lm.deleted AS m_deleted, lm.client_id AS m_client_id, lm.created_at AS m_created_at
  FROM conversations c
  CROSS JOIN LATERAL (SELECT CASE WHEN c.a = $1 THEN c.b ELSE c.a END AS other) o
  LEFT JOIN reads my ON my.conversation_id = c.id AND my.account = $1
  LEFT JOIN reads th ON th.conversation_id = c.id AND th.account = o.other
  LEFT JOIN LATERAL (SELECT id, conversation_id, sender, body, deleted, client_id, created_at FROM messages WHERE conversation_id = c.id ORDER BY id DESC LIMIT 1) lm ON true
  WHERE $1 IN (c.a, c.b)`;

function toConversation(r: Row, viewer: string): Conversation {
  return {
    id: String(r.id),
    with: String(r.other),
    last: r.m_id === null || r.m_id === undefined ? null : toMessage(r, viewer, "m_"),
    unread: Number(r.unread),
    myRead: Number(r.my_read),
    theirRead: Number(r.their_read),
    blocked: Boolean(r.blocked),
    updatedAt: stamp(r.updated_at),
  };
}

async function viewOf(db: Queryable, me: string, id: string): Promise<Conversation> {
  const r = await db.query(`${CONVERSATION} AND c.id = $2`, [me, id]);
  if (!r.rows[0]) return refuse("NOT_FOUND");
  return toConversation(r.rows[0], me);
}

// ---------------------------------------------------------------------------------------------------------------------
// Who may do what.

/** The other member of a conversation she is in; NOT_FOUND for any other id, a malformed one included. */
async function memberOf(db: Queryable, me: string, id: string, lock: "" | "FOR UPDATE" | "FOR SHARE" = ""): Promise<string> {
  if (!isUuid(id)) return refuse("NOT_FOUND");
  const r = await db.query(`SELECT a, b FROM conversations WHERE id = $1 AND $2 IN (a, b) ${lock}`, [id, me]);
  const row = r.rows[0];
  if (!row) return refuse("NOT_FOUND");
  return String(row.a) === me ? String(row.b) : String(row.a);
}

type Relation = { mine: boolean; theirs: boolean; inactive: boolean };
/** Whether she blocked the other, the other blocked her, and whether either has left. */
async function relation(db: Queryable, me: string, other: string): Promise<Relation> {
  const r = await db.query(
    `SELECT EXISTS (SELECT 1 FROM blocks WHERE blocker = $1 AND blocked = $2) AS mine,
            EXISTS (SELECT 1 FROM blocks WHERE blocker = $2 AND blocked = $1) AS theirs,
            EXISTS (SELECT 1 FROM inactive WHERE account IN ($1, $2)) AS inactive`,
    [me, other],
  );
  const row = r.rows[0] ?? {};
  return { mine: Boolean(row.mine), theirs: Boolean(row.theirs), inactive: Boolean(row.inactive) };
}

/** Blocked by her: BLOCKED_BY_ME. Blocked by the other or gone: the same NOT_AVAILABLE, so a block is never disclosed. */
function mustBeOpen(rel: Relation): void {
  if (rel.mine) refuse("BLOCKED_BY_ME");
  if (rel.theirs || rel.inactive) refuse("NOT_AVAILABLE");
}

// ---------------------------------------------------------------------------------------------------------------------
// Conversations.

export async function listConversations(ctx: Ctx, me: string): Promise<Conversation[]> {
  const r = await ctx.pool.query(
    `${CONVERSATION} AND (c.opened_by = $1 OR c.opened_both OR EXISTS (SELECT 1 FROM messages x WHERE x.conversation_id = c.id)) ORDER BY c.updated_at DESC, c.id LIMIT ${LIST_LIMIT}`,
    [me],
  );
  return r.rows.map((row) => toConversation(row, me));
}

/** Conversations with something unread. */
export async function unreadCount(ctx: Ctx, me: string): Promise<number> {
  const r = await ctx.pool.query(
    `SELECT count(*) AS n FROM conversations c
     LEFT JOIN reads my ON my.conversation_id = c.id AND my.account = $1
     WHERE $1 IN (c.a, c.b)
       AND EXISTS (SELECT 1 FROM messages u WHERE u.conversation_id = c.id AND u.sender <> $1 AND NOT u.deleted AND u.id > COALESCE(my.position, 0))`,
    [me],
  );
  return Number(r.rows[0]?.n ?? 0);
}

/**
 * Begins a conversation, or returns the one the two already have (the same one every time, whoever asks and however
 * many ask at once). Only a new one counts against OPENS_PER_DAY and needs both to be open to each other.
 */
export async function openConversation(ctx: Ctx, me: string, other: string): Promise<{ conversation: Conversation; created: boolean }> {
  if (me === other) return refuse("INVALID");
  const [a, b] = pair(me, other);
  const now = ctx.now();
  return withTx(ctx.pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`open:${me}`]);
    const found = await tx.query("SELECT id FROM conversations WHERE a = $1 AND b = $2", [a, b]);
    if (found.rows[0]) {
      await openedToo(tx, me, String(found.rows[0].id));
      return { conversation: await viewOf(tx, me, String(found.rows[0].id)), created: false };
    }
    mustBeOpen(await relation(tx, me, other));
    await tx.query("DELETE FROM opens WHERE account = $1 AND at < $2", [me, iso(now - 2 * DAY)]);
    const count = await tx.query("SELECT count(*) AS n FROM opens WHERE account = $1 AND at > $2", [me, iso(now - DAY)]);
    if (Number(count.rows[0]?.n ?? 0) >= OPENS_PER_DAY) return refuse("RATE_LIMITED", undefined, { "Retry-After": "3600" });
    const made = await tx.query("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $4) ON CONFLICT (a, b) DO NOTHING RETURNING id", [a, b, me, iso(now)]);
    let id: string;
    let created = false;
    if (made.rows[0]) {
      id = String(made.rows[0].id);
      created = true;
      await tx.query("INSERT INTO opens (account, at) VALUES ($1, $2)", [me, iso(now)]);
    } else {
      // The other member began it at the same moment: this is hers too.
      id = String((await tx.query("SELECT id FROM conversations WHERE a = $1 AND b = $2", [a, b])).rows[0]?.id);
      await openedToo(tx, me, id);
    }
    return { conversation: await viewOf(tx, me, id), created };
  });
}

/** She has asked for a conversation the other one opened: from here an empty one is in her list too. */
async function openedToo(db: Queryable, me: string, id: string): Promise<void> {
  await db.query("UPDATE conversations SET opened_both = true WHERE id = $1 AND opened_by <> $2 AND NOT opened_both", [id, me]);
}

export async function getConversation(ctx: Ctx, me: string, id: string): Promise<Conversation> {
  if (!isUuid(id)) return refuse("NOT_FOUND");
  return viewOf(ctx.pool, me, id);
}

// ---------------------------------------------------------------------------------------------------------------------
// Messages.

/** Oldest first. No cursor: the newest page. `before`: the page older than that id. `after`: what came after it. */
export async function getMessages(ctx: Ctx, me: string, id: string, cursor: { before?: number; after?: number }): Promise<MessagePage> {
  await memberOf(ctx.pool, me, id);
  const { before, after } = cursor;
  if (before !== undefined && after !== undefined) return refuse("INVALID");
  if (after !== undefined) {
    const r = await ctx.pool.query(`SELECT ${MESSAGE_COLUMNS} FROM messages m WHERE m.conversation_id = $1 AND m.id > $2 ORDER BY m.id LIMIT ${AFTER_LIMIT}`, [id, after]);
    return { messages: r.rows.map((row) => toMessage(row, me)), earlier: false };
  }
  const r = await ctx.pool.query(
    `SELECT ${MESSAGE_COLUMNS} FROM messages m WHERE m.conversation_id = $1 AND ($2::bigint IS NULL OR m.id < $2) ORDER BY m.id DESC LIMIT ${PAGE_SIZE + 1}`,
    [id, before ?? null],
  );
  const rows = r.rows.slice(0, PAGE_SIZE).reverse();
  return { messages: rows.map((row) => toMessage(row, me)), earlier: r.rows.length > PAGE_SIZE };
}

/**
 * One message, once: the same `clientId` from the same sender is the same message, however many arrive at once (the
 * conversation's row lock queues them). `body` is already cleaned (`cleanBody`).
 */
export async function sendMessage(ctx: Ctx, me: string, id: string, clientId: string, body: string): Promise<{ message: Message; other: string; replay: boolean }> {
  if (!isUuid(id)) return refuse("NOT_FOUND");
  if (!isUuid(clientId) || body.length < 1 || body.length > MAX_BODY) return refuse("INVALID");
  const now = ctx.now();
  return withTx(ctx.pool, async (tx) => {
    const other = await memberOf(tx, me, id, "FOR UPDATE");
    const prior = await tx.query(`SELECT ${MESSAGE_COLUMNS} FROM messages m WHERE m.conversation_id = $1 AND m.sender = $2 AND m.client_id = $3`, [id, me, clientId]);
    if (prior.rows[0]) return { message: toMessage(prior.rows[0], me), other, replay: true };
    mustBeOpen(await relation(tx, me, other));
    // On its own, before the count: a statement sees what was committed when it began, so the count must begin after the lock.
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`send:${me}`]);
    const count = await tx.query("WITH old AS (DELETE FROM sends WHERE account = $1 AND at < $2) SELECT count(*) AS n FROM sends WHERE account = $1 AND at > $3", [me, iso(now - 10 * MINUTE), iso(now - MINUTE)]);
    if (Number(count.rows[0]?.n ?? 0) >= SENDS_PER_MINUTE) return refuse("RATE_LIMITED", undefined, { "Retry-After": "60" });
    // One statement for the three writes: each trip to the database costs a send its distance (25 ms from Chicago to Virginia).
    const made = await tx.query(
      `WITH counted AS (INSERT INTO sends (account, at) VALUES ($2, $5)),
            moved AS (UPDATE conversations SET updated_at = $5 WHERE id = $1)
       INSERT INTO messages (conversation_id, sender, body, client_id, created_at) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, conversation_id, sender, body, deleted, client_id, created_at`,
      [id, me, body, clientId, iso(now)],
    );
    return { message: toMessage(made.rows[0]!, me), other, replay: false };
  });
}

/** Her own message, emptied for both. Someone else's, even in her conversation, is FORBIDDEN; any other, NOT_FOUND. */
export async function deleteMessage(ctx: Ctx, me: string, messageId: number): Promise<{ message: Message; other: string }> {
  return withTx(ctx.pool, async (tx) => {
    const found = await tx.query(
      `SELECT ${MESSAGE_COLUMNS}, c.a, c.b FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1 AND $2 IN (c.a, c.b) FOR UPDATE OF m`,
      [messageId, me],
    );
    const row = found.rows[0];
    if (!row) return refuse("NOT_FOUND");
    if (row.sender !== me) return refuse("FORBIDDEN");
    const done = await tx.query(
      "UPDATE messages SET body = '', deleted = true WHERE id = $1 RETURNING id, conversation_id, sender, body, deleted, client_id, created_at",
      [messageId],
    );
    return { message: toMessage(done.rows[0]!, me), other: String(row.a) === me ? String(row.b) : String(row.a) };
  });
}

/**
 * Moves her read position to the newest message of this conversation up to `messageId`: only forward, never past the
 * newest one. `advanced` says it moved. `tell` says whether the other member should hear of it: not while either has blocked the other, and not
 * once either has left.
 */
export async function markRead(ctx: Ctx, me: string, id: string, messageId: number): Promise<{ myRead: number; other: string; advanced: boolean; tell: boolean }> {
  const now = ctx.now();
  return withTx(ctx.pool, async (tx) => {
    const other = await memberOf(tx, me, id, "FOR SHARE");
    const rel = await relation(tx, me, other);
    const blocked = rel.mine || rel.theirs;
    const before = (await tx.query("SELECT position, shown FROM reads WHERE conversation_id = $1 AND account = $2", [id, me])).rows[0];
    const was = Number(before?.position ?? 0);
    const wasShown = Number(before?.shown ?? 0);
    const newest = (await tx.query("SELECT max(id) AS id FROM messages WHERE conversation_id = $1 AND id <= $2", [id, messageId])).rows[0]?.id;
    if (newest === null || newest === undefined) return { myRead: was, other, advanced: false, tell: false };
    const target = Math.max(was, Number(newest));
    await tx.query(
      `INSERT INTO reads (conversation_id, account, position, shown, read_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (conversation_id, account) DO UPDATE SET
         position = GREATEST(reads.position, EXCLUDED.position),
         shown = CASE WHEN $6::boolean THEN reads.shown ELSE GREATEST(reads.shown, EXCLUDED.position) END,
         read_at = CASE WHEN EXCLUDED.position > reads.position THEN EXCLUDED.read_at ELSE reads.read_at END`,
      [id, me, target, blocked ? 0 : target, iso(now), blocked],
    );
    return { myRead: target, other, advanced: target > was, tell: !blocked && !rel.inactive && target > wasShown };
  });
}

/** Blocks or unblocks the other member. Nothing is ever sent to her about it. */
export async function setBlock(ctx: Ctx, me: string, id: string, on: boolean): Promise<{ conversation: Conversation; other: string }> {
  const now = ctx.now();
  return withTx(ctx.pool, async (tx) => {
    const other = await memberOf(tx, me, id, "FOR UPDATE");
    if (on) await tx.query("INSERT INTO blocks (blocker, blocked, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [me, other, iso(now)]);
    else await tx.query("DELETE FROM blocks WHERE blocker = $1 AND blocked = $2", [me, other]);
    return { conversation: await viewOf(tx, me, id), other };
  });
}

/** Typing: whether she is in this conversation, and who the other is (a cacheable fact). */
export async function peerOf(ctx: Ctx, me: string, id: string): Promise<string | null> {
  if (!isUuid(id)) return null;
  const r = await ctx.pool.query("SELECT a, b FROM conversations WHERE id = $1 AND $2 IN (a, b)", [id, me]);
  const row = r.rows[0];
  return row ? (String(row.a) === me ? String(row.b) : String(row.a)) : null;
}

/** Whether a signal may pass between the two now: no block either way and neither gone. */
export async function mayPass(ctx: Ctx, me: string, other: string): Promise<boolean> {
  const rel = await relation(ctx.pool, me, other);
  return !rel.mine && !rel.theirs && !rel.inactive;
}

// ---------------------------------------------------------------------------------------------------------------------
// The site's own calls.

/**
 * Who should be told, once: unread for `afterSeconds`, not told since she last read, not blocked either way, nobody gone.
 * The id names the conversation, the reader and the newest message that was waiting.
 */
export async function dueNotices(ctx: Ctx, afterSeconds: number): Promise<{ id: string; to: string; from: string; conversationId: string }[]> {
  const cutoff = iso(ctx.now() - afterSeconds * 1000);
  const r = await ctx.pool.query(
    `WITH recips AS (
       SELECT id, a AS reader, b AS writer FROM conversations
       UNION ALL
       SELECT id, b, a FROM conversations
     )
     SELECT r.id AS conversation_id, r.reader, r.writer,
            (SELECT max(m.id) FROM messages m WHERE m.conversation_id = r.id AND m.sender = r.writer AND NOT m.deleted AND m.id > COALESCE(rd.position, 0)) AS newest
     FROM recips r
     LEFT JOIN reads rd ON rd.conversation_id = r.id AND rd.account = r.reader
     LEFT JOIN notices_told t ON t.conversation_id = r.id AND t.account = r.reader
     WHERE EXISTS (SELECT 1 FROM messages m WHERE m.conversation_id = r.id AND m.sender = r.writer AND NOT m.deleted AND m.id > COALESCE(rd.position, 0) AND m.created_at <= $1)
       AND (t.told_at IS NULL OR (rd.read_at IS NOT NULL AND t.told_at <= rd.read_at))
       AND NOT EXISTS (SELECT 1 FROM blocks k WHERE (k.blocker = r.reader AND k.blocked = r.writer) OR (k.blocker = r.writer AND k.blocked = r.reader))
       AND NOT EXISTS (SELECT 1 FROM inactive i WHERE i.account IN (r.reader, r.writer))
     ORDER BY r.id, r.reader
     LIMIT ${NOTICE_LIMIT}`,
    [cutoff],
  );
  return r.rows.map((row) => {
    const conversationId = String(row.conversation_id);
    const to = String(row.reader);
    return { id: Buffer.from(JSON.stringify([conversationId, to, Number(row.newest)])).toString("base64url"), to, from: String(row.writer), conversationId };
  });
}

function readNoticeId(id: unknown): [string, string, number] | null {
  if (typeof id !== "string" || id.length > 600) return null;
  try {
    const v: unknown = JSON.parse(Buffer.from(id, "base64url").toString());
    if (Array.isArray(v) && v.length === 3 && isUuid(v[0]) && typeof v[1] === "string" && v[1] && typeof v[2] === "number" && Number.isInteger(v[2])) return [v[0], v[1], v[2]];
  } catch { /* not ours */ }
  return null;
}

/** Marks notices told. One she has read past since it was handed out is left alone: its spell is over. Returns how many ids were valid. */
export async function ackNotices(ctx: Ctx, ids: unknown[]): Promise<number> {
  const parsed = ids.map(readNoticeId).filter((v): v is [string, string, number] => v !== null);
  const now = iso(ctx.now());
  await withTx(ctx.pool, async (tx) => {
    for (const [conversationId, account, newest] of parsed) {
      await tx.query(
        `INSERT INTO notices_told (conversation_id, account, told_at)
         SELECT c.id, $2, $4 FROM conversations c
         WHERE c.id = $1 AND $2 IN (c.a, c.b)
           AND COALESCE((SELECT position FROM reads WHERE conversation_id = c.id AND account = $2), 0) < $3
         ON CONFLICT (conversation_id, account) DO UPDATE SET told_at = EXCLUDED.told_at`,
        [conversationId, account, newest, now],
      );
    }
  });
  return parsed.length;
}

/** Account ids that appear in any conversation, in order, after `after`: a page of USERS_PAGE. */
export async function listUsers(ctx: Ctx, after: string): Promise<{ ids: string[]; next: string | null }> {
  const r = await ctx.pool.query(
    `SELECT account FROM (SELECT a AS account FROM conversations UNION SELECT b FROM conversations) u
     WHERE account > $1::text COLLATE "C" ORDER BY account COLLATE "C" LIMIT ${USERS_PAGE}`,
    [after],
  );
  const ids = r.rows.map((row) => String(row.account));
  return { ids, next: ids.length === USERS_PAGE ? ids[ids.length - 1]! : null };
}

/** The accounts that may no longer write or be written to: the whole list, replacing the last. */
export async function setInactive(ctx: Ctx, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids)].sort();
  return withTx(ctx.pool, async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["inactive"]);
    await tx.query("DELETE FROM inactive WHERE NOT (account = ANY ($1::text[]))", [unique]);
    await tx.query("INSERT INTO inactive (account) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING", [unique]);
    return unique;
  });
}

/** Erases her: every conversation she was in with both sides' words, and every other row that names her. */
export async function eraseUser(ctx: Ctx, id: string): Promise<{ erased: number; others: string[] }> {
  return withTx(ctx.pool, async (tx) => {
    const mine = await tx.query("SELECT CASE WHEN a = $1 THEN b ELSE a END AS other FROM conversations WHERE $1 IN (a, b)", [id]);
    await tx.query("DELETE FROM conversations WHERE $1 IN (a, b)", [id]);
    await tx.query("DELETE FROM blocks WHERE blocker = $1 OR blocked = $1", [id]);
    await tx.query("DELETE FROM inactive WHERE account = $1", [id]);
    await tx.query("DELETE FROM sends WHERE account = $1", [id]);
    await tx.query("DELETE FROM opens WHERE account = $1", [id]);
    await tx.query("DELETE FROM reads WHERE account = $1", [id]);
    await tx.query("DELETE FROM notices_told WHERE account = $1", [id]);
    return { erased: mine.rows.length, others: mine.rows.map((r) => String(r.other)) };
  });
}

/** One message `reader` received (for a report): not one she wrote, and not one in a conversation she isn't in. */
export async function messageForReport(ctx: Ctx, messageId: number, reader: string): Promise<Message> {
  const r = await ctx.pool.query(
    `SELECT ${MESSAGE_COLUMNS} FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = $1 AND $2 IN (c.a, c.b) AND m.sender <> $2`,
    [messageId, reader],
  );
  if (!r.rows[0]) return refuse("NOT_FOUND");
  return toMessage(r.rows[0], reader);
}

export async function ping(ctx: Ctx): Promise<void> {
  await ctx.pool.query("SELECT 1 AS ok");
}

// ---------------------------------------------------------------------------------------------------------------------
// The demo's (DEMO=on): a guard, a wipe and a seed. Never reachable otherwise.

/** Whether any table names an account whose id doesn't begin with `prefix`. */
export async function hasForeignAccounts(ctx: Ctx, prefix: string): Promise<boolean> {
  const r = await ctx.pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM (
         SELECT a AS x FROM conversations UNION ALL SELECT b FROM conversations
         UNION ALL SELECT blocker FROM blocks UNION ALL SELECT blocked FROM blocks
         UNION ALL SELECT account FROM inactive UNION ALL SELECT account FROM sends
         UNION ALL SELECT account FROM opens UNION ALL SELECT account FROM reads
         UNION ALL SELECT account FROM notices_told UNION ALL SELECT sender FROM messages
       ) t WHERE left(x, length($1::text)) <> $1::text
     ) AS found`,
    [prefix],
  );
  return Boolean(r.rows[0]?.found);
}

export async function countConversations(ctx: Ctx): Promise<number> {
  return Number((await ctx.pool.query("SELECT count(*) AS n FROM conversations")).rows[0]?.n ?? 0);
}

export type SeedConversation = { opener: string; other: string; messages: { from: string; body: string; at: number }[]; read?: { account: string; upTo: number }[] };

/** Replaces everything with these conversations. `read.upTo` is the index in `messages` of the newest one she has read. */
export async function replaceAllWith(ctx: Ctx, seeds: SeedConversation[]): Promise<void> {
  await withTx(ctx.pool, async (tx) => {
    for (const table of ["conversations", "blocks", "inactive", "sends", "opens"]) await tx.query(`DELETE FROM ${table}`);
    for (const seed of seeds) {
      const [a, b] = pair(seed.opener, seed.other);
      const times = seed.messages.map((m) => m.at);
      const first = Math.min(...times, ctx.now()), last = Math.max(...times, first);
      const made = await tx.query("INSERT INTO conversations (a, b, opened_by, created_at, updated_at) VALUES ($1, $2, $3, $4, $5) RETURNING id", [a, b, seed.opener, iso(first), iso(last)]);
      const id = String(made.rows[0]!.id);
      const ids: number[] = [];
      for (const [i, m] of seed.messages.entries()) {
        const row = await tx.query("INSERT INTO messages (conversation_id, sender, body, client_id, created_at) VALUES ($1, $2, $3, gen_random_uuid(), $4) RETURNING id", [id, m.from, m.body, iso(m.at)]);
        ids[i] = Number(row.rows[0]!.id);
      }
      for (const r of seed.read ?? []) {
        const position = r.upTo >= 0 ? (ids[Math.min(r.upTo, ids.length - 1)] ?? 0) : 0;
        await tx.query("INSERT INTO reads (conversation_id, account, position, shown, read_at) VALUES ($1, $2, $3, $3, $4)", [id, r.account, position, iso(last)]);
      }
    }
  });
}
