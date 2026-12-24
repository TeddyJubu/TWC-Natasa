// Server-only: the members' chat Rooms (/rooms; migration 0079, docs/agents/lexicon.md "Rooms"). A room is one channel in
// one constellation. Tiers §2 "Directory and chat rooms": nothing on the guest tier, a Member's own constellation, every
// constellation for Business, Nonprofit and admins. A Private channel is closed, to admins too, until she joins it
// herself; who has joined is read only inside that room and never logged, mailed or listed anywhere else. Messages are
// plain text, and the authors, their portraits and who may open them are the feed's rules (feed.server.ts).
import { createHash } from "node:crypto";
import type { Ctx } from "@/server/context.server";
import { logAudit } from "@/server/audit-log";
import { tx } from "@/server/db";
import { may, requireFeature } from "@/server/entitlements";
import { areaNames, constellationOf, reachOf } from "@/server/reach";
import { AccessError, isAdmin, requireMember, type SignedIn } from "@/server/guard";
import { replays } from "@/server/replays";
import { HttpError, rateLimit } from "@/server/request";
import { bad, blank, isObject, oneOf, str } from "@/server/validate";
import { conName, type ConId } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import { ACTIVE, AUTHOR, author, avatarRule, type AuthorRow, type FeedAuthor } from "@/features/feed/feed.server";
import { TIERS } from "@/features/lexicon/prompts";
import { tierHas } from "@/features/membership/plans";
import {
  CHANNELS, CHANNEL_IDS, CON_IDS, MAX_DOTS, MAX_LOADED, MAX_MESSAGE, MESSAGES, ONLINE_MS, RECENT_DAYS, isPrivate, type ChannelId,
} from "./channels";

export type Constellation = { id: ConId; name: string };
export type RoomChannel = { id: ChannelId; name: string; private?: true; /** Only a Private one's: whether she is in it. */ joined?: boolean };
export type Rooms = {
  /** The constellation shown; null when she has none of her own and asked for none. */
  con: Constellation | null;
  /** Her neighborhood, so a page with no constellation says whether she has one to choose or one outside the five. */
  neighborhood: string | null;
  /** The ones she may open: her own on the Member tier, all five on Business and for admins. */
  cons: Constellation[];
  channels: RoomChannel[];
  /** Her "Show me as online" switch. */
  online: boolean;
};
export type RoomMessage = { id: number; author: FeedAuthor; body: string; createdAt: string; canDelete: boolean };
/** A dot: filled while she shows herself as online, else hollow, which says nothing about why. `slug` only as the feed gives an author's. */
export type RoomPerson = { name: string; slug?: string; online: boolean; me?: true };
export type Room = {
  messages: RoomMessage[]; /** Older ones remain. */ earlier: boolean;
  people: RoomPerson[]; /** Dots past MAX_DOTS. */ more: number; online: number;
  /** Of the messages she has loaded before these (`from` her oldest), the ids still there: one deleted goes from her page too. */
  older?: number[];
  /** What this answer says, hashed: sent back with the next ask, which then answers `same` while nothing changed. */
  seen: string;
};

type Access = { me: SignedIn; admin: boolean; neighborhood: string | null; own: ConId | null; cons: readonly ConId[] };

/** Who she is here: a member whose tier has the rooms, and the constellations she may open, her own first asked. */
function access({ db, actor }: Ctx): Access {
  const me = requireFeature(db, actor, "directory");
  const row = db.prepare("select neighborhood from profiles where id = ?").get(me.id) as { neighborhood: string | null } | undefined;
  const neighborhood = row?.neighborhood ?? null;
  const own = constellationOf(db, me.id) ?? null;
  return { me, admin: isAdmin(db, me), neighborhood, own, cons: may(db, me, "citywideDirectory") ? CON_IDS : own ? [own] : [] };
}

/** As `lockedWording` words a locked feature, for `LockedWording` to link. */
const ELSEWHERE = "Chat rooms in other constellations come with Business. Upgrade to Business.";

/** The constellation asked for, when it is one of hers; with none asked, her own (an admin's account may have none: the first). */
function conFor({ own, cons, admin }: Access, asked: unknown): ConId | null {
  if (asked === undefined || asked === null) return own ?? (admin ? CON_IDS[0] : null);
  const con = oneOf(asked, CON_IDS, "constellation");
  if (!cons.includes(con)) throw new AccessError(ELSEWHERE, 403, "TIER_LOCKED");
  return con;
}

const joined = ({ db }: Ctx, me: string, con: ConId, channel: string): boolean =>
  !!db.prepare("select 1 from room_members where constellation = ? and channel = ? and user_id = ?").get(con, channel, me);

type Place = Access & { con: ConId; channel: ChannelId };
/** The room an input names, checked for her; `join: false` skips only the Private channels' own door (to join one). */
function enter(c: Ctx, input: unknown, { join = true } = {}): Place {
  const a = access(c);
  if (!isObject(input)) throw bad("room");
  const con = conFor(a, input.con);
  const channel = oneOf(input.channel, CHANNEL_IDS, "channel");
  if (!con) throw new AccessError("Choose your neighborhood on your profile first.", 409, "NO_CONSTELLATION");
  if (join && isPrivate(channel) && !joined(c, a.me.id, con, channel)) {
    throw new AccessError("This room is private. Join it to read it.", 403, "ROOM_PRIVATE");
  }
  return { ...a, con, channel };
}

/** A room she had open when she moved, or changed plan: said as that, not as an offer of a plan. */
function refuseIfMoved(c: Ctx, input: unknown, then = ""): void {
  const a = access(c);
  if (a.own && isObject(input) && CON_IDS.some((con) => con === input.con) && !a.cons.includes(input.con as ConId)) {
    throw new AccessError(`This room is no longer in your constellation${then}. Reload the page to see your rooms.`, 409, "ROOM_CHANGED");
  }
}

/** The channels of a constellation and her own switches. A Private channel she isn't in is its name and nothing more. */
export function rooms(c: Ctx, input: unknown): Rooms {
  const a = access(c);
  // After a move or a smaller plan she can no longer open, so no longer leave, a Private room elsewhere: she is out of it.
  c.db.prepare("delete from room_members where user_id = ? and constellation not in (select value from json_each(?))").run(a.me.id, JSON.stringify(a.cons));
  const con = conFor(a, isObject(input) ? input.con : undefined);
  return {
    con: con && { id: con, name: conName(con) },
    neighborhood: a.neighborhood,
    cons: a.cons.map((id) => ({ id, name: conName(id) })),
    channels: CHANNELS.map((ch) => ({ ...ch, ...("private" in ch && { joined: !!con && joined(c, a.me.id, con, ch.id) }) })),
    online: !!c.db.prepare("select 1 from room_presence where user_id = ?").get(a.me.id),
  };
}

type MessageRow = AuthorRow & { id: number; body: string; created_at: string };

/** A page of messages, oldest first, whose authors are still in: the newest, or the ones before an id. */
function page(c: Ctx, { me, admin, con, channel }: Place, before: number | null): Pick<Room, "messages" | "earlier"> {
  const rows = c.db.prepare(
    `select m.id, m.body, m.created_at, m.author_id, ${AUTHOR} from room_messages m join profiles a on a.id = m.author_id
     where m.constellation = ? and m.channel = ? and m.id < ? and ${ACTIVE} order by m.id desc limit ${MESSAGES + 1}`,
  ).all(con, channel, before ?? Number.MAX_SAFE_INTEGER) as MessageRow[];
  const avatars = avatarRule(c), reach = reachOf(c.db, c.actor), area = areaNames(c.db);
  return {
    earlier: rows.length > MESSAGES,
    messages: rows.slice(0, MESSAGES).reverse().map((r) => ({
      id: r.id, author: author(r, avatars, reach, area), body: r.body, createdAt: r.created_at, canDelete: admin || r.author_id === me.id,
    })),
  };
}

/** The tiers whose members can open a room at all. */
const ROOM_TIERS = JSON.stringify(TIERS.filter((t) => tierHas(t, "directory")));
/** The neighborhoods in this constellation, as JSON. */
const hoodsOf = (db: Ctx["db"], con: ConId): string =>
  JSON.stringify((db.prepare("select name from neighborhoods").all() as { name: string }[]).map((r) => r.name).filter((name) => conOf(name) === con));

/**
 * The dots: herself, who is online in this constellation's rooms, who wrote here lately and, in an open room, the
 * constellation's members who can open it and are listed in the directory, which everyone here reads. In a Private room
 * only who is in it, and never one who has neither written nor shown herself: being there is hers to tell.
 */
function people(c: Ctx, { me, con, channel }: Place, now: number): Pick<Room, "people" | "more" | "online"> {
  const here = "a.id in (select user_id from room_presence where constellation = :con and seen_at > :since)";
  const closed = isPrivate(channel);
  const rows = c.db.prepare(
    `select a.id as author_id, ${AUTHOR}, ${here} as online, count(*) over () as total, sum(${here}) over () as here from profiles a
     where ${ACTIVE} and (a.id = :me or ${here} or a.id in (select author_id from room_messages where constellation = :con and channel = :channel and created_at >= :recent)
       ${closed ? "" : "or (a.status = 'approved' and a.directory_visible = 1 and a.catalogue_number is not null and a.tier in (select value from json_each(:tiers)) and a.neighborhood in (select value from json_each(:hoods)))"})
     ${closed ? "and a.id in (select user_id from room_members where constellation = :con and channel = :channel)" : ""}
     order by a.id = :me desc, online desc, a.full_name collate nocase, a.id limit ${MAX_DOTS}`,
  ).all({
    con, channel, me: me.id, since: now - ONLINE_MS, recent: new Date(now - RECENT_DAYS * 86_400_000).toISOString(), ...(!closed && { tiers: ROOM_TIERS, hoods: hoodsOf(c.db, con) }),
  }) as (AuthorRow & { online: number; total: number; here: number })[];
  const reach = reachOf(c.db, c.actor);
  return {
    more: rows.length ? rows[0].total - rows.length : 0,
    online: rows.length ? rows[0].here : 0,
    people: rows.map((r) => {
      const { name, slug } = author(r, () => false, reach, () => ""); // a dot has no portrait and no place
      return { name, slug, online: r.online === 1, ...(r.author_id === me.id && { me: true as const }) };
    }),
  };
}

/** The ids from her oldest loaded message up to the newest page, the newest MAX_LOADED of them. */
function olderIds(c: Ctx, { con, channel }: Place, from: number, first: number): number[] {
  return (c.db.prepare(
    `select m.id from room_messages m join profiles a on a.id = m.author_id
     where m.constellation = ? and m.channel = ? and m.id >= ? and m.id < ? and ${ACTIVE} order by m.id desc limit ${MAX_LOADED}`,
  ).all(con, channel, from, first) as { id: number }[]).map((r) => r.id);
}

function view(c: Ctx, place: Place, now: number, from: number | null = null): Room {
  const newest = page(c, place, null), first = newest.messages[0]?.id;
  const said = { ...newest, ...people(c, place, now), ...(from !== null && first !== undefined && from < first && { older: olderIds(c, place, from, first) }) };
  return { ...said, seen: createHash("sha256").update(JSON.stringify(said)).digest("base64url").slice(0, 22) };
}

const messageId = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 1) throw bad("message");
  return v;
};

/** The room's newest messages and its dots; `{ same: true }` when that is what she already has (`seen`). */
export function room(c: Ctx, input: unknown, now = Date.now()): Room | { same: true } {
  // Asked again with what she already has: the room was open.
  if (isObject(input) && input.seen != null) refuseIfMoved(c, input);
  const place = enter(c, input);
  const { seen, from } = input as Record<string, unknown>;
  const got = view(c, place, now, from == null ? null : messageId(from));
  return seen != null && str(seen, "room", 64) === got.seen ? { same: true } : got;
}

/** The page of messages before one she has. */
export function earlierMessages(c: Ctx, input: unknown): Pick<Room, "messages" | "earlier"> {
  refuseIfMoved(c, input);
  const place = enter(c, input);
  return page(c, place, messageId((input as Record<string, unknown>).before));
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
/** Plain text: no control or direction-override characters, no run of blank lines, trimmed, 1 to MAX_MESSAGE characters. */
function messageText(v: unknown): string {
  if (typeof v !== "string" || CONTROL.test(v)) throw bad("message");
  const text = v.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/\n\s*\n\s*\n/g, "\n\n").trim();
  if (blank(text)) throw new AccessError("Write a message first.", 400);
  if ([...text].length > MAX_MESSAGE) throw new AccessError(`Please keep a message to ${MAX_MESSAGE.toLocaleString("en-US")} characters.`, 400);
  return text;
}

// ponytail: 30 messages per member per 10 minutes over every room, in memory (see rateLimit); this only stops a runaway.
const sends = rateLimit(30, 10 * 60 * 1000);

/** A message sent again because its answer was lost is the one already in the room. */
const said = replays<void>();

/** Says it in the room as her; returns the room as it now stands. */
export function sendMessage(c: Ctx, input: unknown, now = Date.now()): Room {
  refuseIfMoved(c, input, ", so nothing was posted");
  const place = enter(c, input);
  const body = messageText((input as Record<string, unknown>).body);
  said((input as Record<string, unknown>).attempt, [place.me.id, place.con, place.channel], body, () => {
    if (!sends(place.me.id)) throw new HttpError("That’s a lot of messages at once. Please wait a few minutes.", 429);
    c.db.prepare("insert into room_messages (constellation, channel, author_id, body) values (?, ?, ?, ?)").run(place.con, place.channel, place.me.id, body);
  });
  return view(c, place, now);
}

/**
 * Her own message, or any message an admin can read: an admin who hasn't joined a Private room gets the answer a message
 * that isn't there gets. An admin's removal of another's is one audit row of ids, never which room it was in.
 */
export function deleteMessage(c: Ctx, input: unknown): { ok: true } {
  const me = requireMember(c.db, c.actor);
  const id = messageId(isObject(input) ? input.id : undefined);
  const gone = () => new AccessError("That message has been removed.", 404);
  return tx(c.db, () => {
    const row = c.db.prepare("select constellation, channel, author_id from room_messages where id = ?").get(id) as { constellation: ConId; channel: ChannelId; author_id: string } | undefined;
    if (!row) throw gone();
    if (row.author_id !== me.id) {
      try { enter(c, { con: row.constellation, channel: row.channel }); } catch { throw gone(); }
      if (!isAdmin(c.db, me)) throw new AccessError("You can only delete your own messages.");
      logAudit(c.db, { actor: me.id, kind: "room.message_removed", subject: { type: "room_message", id: String(id) }, detail: { author: row.author_id } });
    }
    c.db.prepare("delete from room_messages where id = ?").run(id);
    return { ok: true as const };
  });
}

/** She joins a Private room herself, admins like anyone else. Nothing is logged and nobody is told. */
export function joinRoom(c: Ctx, input: unknown): { ok: true } {
  const { me, con, channel } = enter(c, input, { join: false });
  if (!isPrivate(channel)) throw bad("channel");
  c.db.prepare("insert into room_members (constellation, channel, user_id) values (?, ?, ?) on conflict do nothing").run(con, channel, me.id);
  return { ok: true };
}

/** She leaves one, at any time, whatever her tier or neighborhood has become since. Her messages stay unless she deletes them. */
export function leaveRoom(c: Ctx, input: unknown): { ok: true } {
  const me = requireMember(c.db, c.actor);
  if (!isObject(input)) throw bad("room");
  c.db.prepare("delete from room_members where constellation = ? and channel = ? and user_id = ?")
    .run(oneOf(input.con, CON_IDS, "constellation"), oneOf(input.channel, CHANNEL_IDS, "channel"), me.id);
  return { ok: true };
}

/** "Show me as online": on makes her row, off deletes it, so she is gone from every room at once. */
export function setOnline(c: Ctx, input: unknown, now = Date.now()): { online: boolean } {
  if (!isObject(input) || typeof input.on !== "boolean") throw bad("online status");
  if (!input.on) {
    c.db.prepare("delete from room_presence where user_id = ?").run(requireMember(c.db, c.actor).id);
    return { online: false };
  }
  const a = access(c);
  const con = conFor(a, input.con);
  if (!con) throw new AccessError("Choose your neighborhood on your profile first.", 409, "NO_CONSTELLATION");
  c.db.prepare("insert into room_presence (user_id, constellation, seen_at) values (?, ?, ?) on conflict (user_id) do update set constellation = excluded.constellation, seen_at = excluded.seen_at").run(a.me.id, con, now);
  return { online: true };
}

/** Her open page is still there. It only ever refreshes a switch that is on, and says whether it is. */
export function heartbeat(c: Ctx, input: unknown, now = Date.now()): { online: boolean } {
  const a = access(c);
  const con = conFor(a, isObject(input) ? input.con : undefined);
  if (!con) return { online: false };
  return { online: c.db.prepare("update room_presence set constellation = ?, seen_at = ? where user_id = ?").run(con, now, a.me.id).changes > 0 };
}
