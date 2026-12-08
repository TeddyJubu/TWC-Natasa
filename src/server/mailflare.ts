// Server-only: the site's one client of Mailflare, the club's mailboxes on its own Cloudflare account
// (docs/superpowers/specs/2026-12-08-mailflare-design.md, docs/MAILFLARE-SETUP.md). Off unless MAILFLARE_URL,
// MAILFLARE_API_KEY and MAILFLARE_MAILBOXES all parse; while it is off nothing calls Mailflare and the site behaves as it
// did before. The key is read here only and sent only in the Authorization header: it is never logged and never part of
// an error. A failure reaches the browser as one of four fixed refusals, and the journal gets one line of the status and
// a fixed code, never an address, a subject or Mailflare's own text. Only two of its endpoints are used
// (GET /api/v1/messages, POST /api/v1/send) plus JMAP's Email/set to mark a message read.
import { z } from "zod";
import { HttpError } from "./request";

type Env = Record<string, string | undefined>;
export type Mailbox = { address: string; id: string };
export type MailflareConfig = { url: string; key: string; mailboxes: Mailbox[] };

/** How long one call may take, answer and body together, like an email send (SEND_TIMEOUT_MS). */
export const MAILFLARE_TIMEOUT_MS = 10_000;

const ADDRESS = /^[a-z0-9._%+-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;
const MAILBOX_ID = /^[\w-]{1,100}$/;
const KEY = /^[\x21-\x7e]{8,512}$/;

/** An https origin with nothing after it; http only for localhost outside production (a local Mailflare). */
function origin(raw: string, env: Env): string | null {
  try {
    const url = new URL(raw);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(url.protocol === "http:" && local && env.NODE_ENV !== "production")) return null;
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** `info@…=mbx_1,support@…=mbx_2`: each club address and its Mailflare mailbox id; the first is the default. */
function mailboxList(raw: string): Mailbox[] | null {
  const mailboxes: Mailbox[] = [];
  for (const pair of raw.split(",")) {
    const parts = pair.split("=").map((s) => s.trim());
    if (parts.length !== 2) return null;
    const address = parts[0]!.toLowerCase();
    const id = parts[1]!;
    if (!ADDRESS.test(address) || address.length > 254 || !MAILBOX_ID.test(id)) return null;
    if (mailboxes.some((m) => m.address === address || m.id === id)) return null;
    mailboxes.push({ address, id });
  }
  return mailboxes.length ? mailboxes : null;
}

/** The settings, or null (off) unless all three are set and well formed. Read at each call, so a restart flips it. */
export function mailflareConfig(env: Env = process.env): MailflareConfig | null {
  const url = env.MAILFLARE_URL?.trim();
  const key = env.MAILFLARE_API_KEY?.trim();
  const list = env.MAILFLARE_MAILBOXES?.trim();
  if (!url || !key || !list || !KEY.test(key)) return null;
  const base = origin(url, env);
  const mailboxes = mailboxList(list);
  return base && mailboxes ? { url: base, key, mailboxes } : null;
}

export const mailflareOn = (env: Env = process.env) => mailflareConfig(env) !== null;

/** True when some of the three are set but they don't make a whole: the start-up log says so (names only). */
export const mailflarePartial = (env: Env = process.env) =>
  ["MAILFLARE_URL", "MAILFLARE_API_KEY", "MAILFLARE_MAILBOXES"].some((name) => env[name]?.trim()) && !mailflareOn(env);

export const mailUnavailable = () => new HttpError("Mailflare didn’t answer. Try again in a minute.", 502, "MAIL_UNAVAILABLE");
const keyRefused = () => new HttpError("Mailflare refused the site’s key. A new one is needed: see docs/MAILFLARE-SETUP.md.", 502, "MAIL_KEY_REFUSED");
const refused = () => new HttpError("Mailflare refused that. Check the mailbox settings: see docs/MAILFLARE-SETUP.md.", 502, "MAIL_REFUSED");
const suppressed = () => new HttpError("Mailflare won’t send to that address: mail to it bounced or was reported before.", 422, "SUPPRESSED");

const CODE = /^[\w.-]{1,40}$/;
function failed(status: number | "none", why: string): void {
  console.error(`[mailflare] request failed (status ${status}, code ${CODE.test(why) ? why : "other"})`);
}

type Call = { method?: "GET" | "POST"; body?: unknown };

async function call(config: MailflareConfig, path: string, { method = "GET", body }: Call = {}): Promise<unknown> {
  const signal = AbortSignal.timeout(MAILFLARE_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(config.url + path, {
      method,
      headers: { Authorization: `Bearer ${config.key}`, Accept: "application/json", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal,
    });
  } catch {
    failed("none", signal.aborted ? "timeout" : "network");
    throw mailUnavailable();
  }
  if (!response.ok) {
    failed(response.status, "status");
    if (response.status === 401) throw keyRefused();
    if (response.status === 422) throw suppressed();
    if (response.status === 403 || response.status === 404) throw refused();
    throw mailUnavailable();
  }
  try {
    return await response.json();
  } catch {
    failed(response.status, signal.aborted ? "timeout" : "body");
    throw mailUnavailable();
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  failed(200, "shape");
  throw mailUnavailable();
}

const when = z.union([z.string(), z.number()]);
/** The fields the site reads of one Mailflare message; everything else (the HTML body, raw keys, spam signals) is dropped here. */
const MessageRow = z.object({
  id: z.string().min(1).max(200),
  userId: z.string().min(1).max(200),
  mailboxId: z.string().nullish(),
  direction: z.enum(["inbound", "outbound"]),
  fromAddr: z.string().max(2000),
  toAddr: z.string().max(20000),
  ccAddr: z.string().max(20000).nullish(),
  replyTo: z.string().max(2000).nullish(),
  subject: z.string().nullish(),
  snippet: z.string().nullish(),
  textBody: z.string().nullish(),
  status: z.string(),
  read: z.union([z.boolean(), z.number()]).transform(Boolean),
  threadId: z.string().max(998).nullish(),
  providerMessageId: z.string().max(998).nullish(),
  references: z.string().nullish(),
  spamVerdict: z.string().nullish(),
  trashedAt: when.nullish(),
  createdAt: when,
});
export type MailRow = z.infer<typeof MessageRow>;

/** A mailbox's newest messages (Mailflare's own order), at most `limit`, matching `q` in Mailflare's search syntax. */
export async function listMessages(config: MailflareConfig, mailboxId: string, { q, limit }: { q?: string; limit: number }): Promise<MailRow[]> {
  const params = new URLSearchParams({ mailboxId, limit: String(limit) });
  if (q) params.set("q", q);
  const { messages } = parse(z.object({ messages: z.array(z.unknown()) }), await call(config, `/api/v1/messages?${params}`));
  const rows = messages.flatMap((message) => {
    const row = MessageRow.safeParse(message);
    return row.success ? [row.data] : [];
  });
  if (rows.length < messages.length) console.warn(`[mailflare] ${messages.length - rows.length} message(s) of another shape left out of the list`);
  return rows;
}

export type Outgoing = {
  mailboxId: string; from: string; to: string; subject: string; text: string;
  inReplyTo?: string; references?: string[]; threadId?: string;
};

/** Sends one plain-text message from a club mailbox; Mailflare queues it and keeps it in the mailbox's Sent. */
export async function sendMessage(config: MailflareConfig, message: Outgoing): Promise<{ messageId: string }> {
  return parse(z.object({ messageId: z.string() }), await call(config, "/api/v1/send", { method: "POST", body: message }));
}

/** Marks one message read in Mailflare (JMAP Email/set; the account is the key's own, the row's userId). */
export async function markRead(config: MailflareConfig, accountId: string, id: string): Promise<void> {
  await call(config, "/jmap/api", {
    method: "POST",
    body: {
      using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
      methodCalls: [["Email/set", { accountId, update: { [id]: { "keywords/$seen": true } } }, "read"]],
    },
  });
}
