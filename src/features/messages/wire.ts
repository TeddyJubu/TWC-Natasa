// Private messages between two members: what the site, its page and the messages service (messages/, a host of its own) say to
// each other. Types, limits and checks only: no import, so all three read the same file (docs/agents/messages.md).

/** One message. A deleted one keeps its place with an empty body. `id` orders a conversation and is never reused. */
export type Message = { id: number; conversationId: string; from: string; body: string; createdAt: string; deleted?: true; /** The sender's own key: a retry is the same message. */ clientId?: string };

export type Conversation = {
  id: string;
  /** The other member's account id. Names and photos are the site's (`MessagesSite.people`), never the service's. */
  with: string;
  last: Message | null;
  /** Messages to me after `myRead`. */
  unread: number;
  /** The newest message id each of us has read; 0 for none. */
  myRead: number; theirRead: number;
  /** I blocked her. That she blocked me is never said: a send is refused as NOT_AVAILABLE, as for a member who left. */
  blocked: boolean;
  updatedAt: string;
};

export type MessagePage = { messages: Message[]; /** Older ones remain. */ earlier: boolean };

/** Events the service sends to a member's sockets (Socket.IO), all her tabs included. */
export type ServerEvents = {
  message: (m: Message) => void;
  deleted: (m: Message) => void;
  read: (r: { conversationId: string; by: string; messageId: number }) => void;
  typing: (t: { conversationId: string; from: string }) => void;
  /** Something else about a conversation changed (opened, blocked, erased): ask for the list again. */
  changed: () => void;
};
export type ClientEvents = { typing: (t: { conversationId: string }) => void };

export const MAX_BODY = 2000;
export const PAGE_SIZE = 40;
/** Messages one member may send in a minute, and conversations she may begin in a day. */
export const SENDS_PER_MINUTE = 30;
export const OPENS_PER_DAY = 20;
/** How long a typing signal shows, and the least time between two sent. */
export const TYPING_MS = 5000;
export const TYPING_EVERY_MS = 2500;
/** A member's token, a grant to open one conversation and the site's own calls. */
export const TOKEN_SECONDS = 600;
export const GRANT_SECONDS = 60;
export const SITE_SECONDS = 60;
/** An unread message this old, whose reader hasn't been told since she last read, is told once by the site. */
export const NOTICE_AFTER_SECONDS = 120;

/** The refusals' fixed codes; each answer is `{ error, code }`, as the site's own (src/server/errors.ts). */
export type RefusalCode = "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "INVALID" | "NOT_AVAILABLE" | "BLOCKED_BY_ME" | "RATE_LIMITED" | "FAILED";

/** A body as it is stored: trimmed, 1 to MAX_BODY characters, no control characters but line breaks and tabs; null when it can't be. */
export function cleanBody(v: unknown): string | null {
  if (typeof v !== "string") return null;
  // eslint-disable-next-line no-control-regex -- taking control characters out is the point
  const body = v.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim();
  return body.length > 0 && body.length <= MAX_BODY ? body : null;
}
