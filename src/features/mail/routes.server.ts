// Server-only: admin Mail's two GET routes (design TWCN-17 §2, §6). The callback finishes Connect Gmail: a one-time
// state, bound to the admin who started it, ten minutes, PKCE; the account that consented must be GMAIL_ACCOUNT and the
// grant must hold gmail.modify, or it is revoked at once. The attachment route hands one attachment of a club message to
// an admin as a download, never stored. Both are a 404 while the settings are off and never show Google's words.
import { logAudit } from "@/server/audit-log";
import { tx, type DB } from "@/server/db";
import { exchangeCode, forgetAccess, gmailApi, gmailConfig, GMAIL_SCOPE, parseMessage, parseOr, revokeToken, sealToken, type GmailConfig } from "@/server/gmail";
import { AccessError, isAdmin, type Actor } from "@/server/guard";
import { HttpError } from "@/server/request";
import { z } from "zod";
import { headerMap, isClubMail } from "./club";
import { partById } from "./mime";
import { accessFor, profile, wakeGmailSync } from "./sync.server";

export const CONNECT_MS = 10 * 60_000;
/** The largest attachment handed over (Gmail's own limit for a message). */
export const ATTACHMENT_MAX = 25 * 1024 * 1024;

export type ConnectOutcome = "connected" | "expired" | "mismatch" | "cancelled" | "failed" | "wrong-account" | "scope";

const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
const plain = (status: number, text: string) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Back to /admin/mail, saying how it went (the page reads the fragment; the address never carries the code). */
const back = (outcome: ConnectOutcome) => new Response(null, {
  status: 303, headers: { Location: `/admin/mail#gmail-${outcome}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});

type Connect = { state: string; user_id: string; verifier: string; created_at: number };

/** Google's redirect after the consent: checks, swaps the code, keeps the token encrypted. */
export async function gmailCallbackRequest(db: DB, request: Request, actor: Actor, now = Date.now()): Promise<Response> {
  const c = gmailConfig();
  if (!c) return notFound();
  const params = new URL(request.url).searchParams;
  const state = params.get("state") ?? "";
  // One use, whatever happens next: a second arrival with the same state finds nothing.
  const row = /^[\w-]{32,128}$/.test(state)
    ? tx(db, () => {
      const found = db.prepare("select * from gmail_connects where state = ?").get(state) as Connect | undefined;
      if (found) db.prepare("delete from gmail_connects where state = ?").run(state);
      return found;
    })
    : undefined;
  if (!row || now - row.created_at > CONNECT_MS) return back("expired");
  if (!actor || !isAdmin(db, actor) || actor.id !== row.user_id) return back("mismatch");
  const code = params.get("code");
  if (params.get("error") || !code) return back("cancelled");
  let tokens: { refresh: string; access: string; scope: string };
  try {
    tokens = await exchangeCode(c, code, row.verifier);
  } catch {
    return back("failed");
  }
  if (!tokens.scope.split(/\s+/).includes(GMAIL_SCOPE)) {
    await revokeToken(tokens.refresh);
    return back("scope");
  }
  let email: string;
  try {
    email = (await profile(tokens.access)).emailAddress.toLowerCase();
  } catch {
    await revokeToken(tokens.refresh);
    return back("failed");
  }
  if (email !== c.account) {
    await revokeToken(tokens.refresh);
    return back("wrong-account");
  }
  tx(db, () => {
    db.prepare("delete from gmail_messages").run();
    db.prepare("delete from gmail_state").run();
    db.prepare(`insert into gmail_state (id, account, token, connected_by, connected_at) values (1, ?, ?, ?, ?)`)
      .run(c.account, sealToken(tokens.refresh, c.key), actor.id, new Date(now).toISOString());
    logAudit(db, { actor: actor.id, kind: "gmail.connected" });
  });
  forgetAccess();
  wakeGmailSync();
  return back("connected");
}

const AttachmentAnswer = z.object({ data: z.string() });
const ID = /^[\w-]{1,64}$/;
const PART = /^[\d.]{1,20}$/;

export type AttachmentFile = { name: string; type: string; size: number; data: Buffer };

/** One attachment's bytes of a club message, read live from Gmail and never stored; `max` is its size ceiling. */
export async function attachmentBytes(db: DB, c: GmailConfig, messageId: string, partId: string, max = ATTACHMENT_MAX, tooLarge = "That attachment is too large to download here. Open the message in Gmail."): Promise<AttachmentFile> {
  const access = await accessFor(db, c);
  const raw = await gmailApi(access, `/messages/${encodeURIComponent(messageId)}`, { query: { format: "full" } });
  const message = raw === null ? null : parseMessage(raw);
  if (!message || !isClubMail(headerMap(message.payload?.headers), c.club)) throw new AccessError("Not found.", 404);
  const part = partById(message.payload, partId);
  if (!part) throw new AccessError("Not found.", 404);
  if ((part.body?.size ?? 0) > max) throw new HttpError(tooLarge, 413, "TOO_LARGE");
  let data = part.body?.data;
  if (!data && part.body?.attachmentId) {
    const answer = await gmailApi(access, `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(part.body.attachmentId)}`);
    if (answer === null) throw new AccessError("Not found.", 404);
    data = parseOr(AttachmentAnswer, answer).data;
  }
  const bytes = Buffer.from(data ?? "", "base64url");
  if (bytes.length > max) throw new HttpError(tooLarge, 413, "TOO_LARGE");
  return {
    name: (part.filename || "attachment").replace(/[\r\n"\\]/g, "_").slice(0, 200),
    type: (part.mimeType || "application/octet-stream").slice(0, 100),
    size: bytes.length, data: bytes,
  };
}

/** One attachment of a club message, for an admin, as a download. */
export async function gmailAttachmentRequest(db: DB, actor: Actor, messageId: string, partId: string): Promise<Response> {
  const c = gmailConfig();
  if (!c) return notFound();
  if (!actor) return plain(401, "Sign in first.");
  if (!isAdmin(db, actor)) return plain(403, "Only admins can do that.");
  if (!ID.test(messageId) || !PART.test(partId)) return notFound();
  if (!db.prepare("select 1 from gmail_messages where id = ? and spam = 0").get(messageId)) return notFound();
  try {
    const file = await attachmentBytes(db, c, messageId, partId);
    try {
      tx(db, () => logAudit(db, { actor: actor.id, kind: "mail.attachment_downloaded", subject: { type: "gmail_message", id: messageId } }));
    } catch {
      console.warn("[mail] attachment handed over, but its audit row was not written");
    }
    return new Response(new Uint8Array(file.data), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${file.name.replace(/[^\x20-\x7e]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Content-Length": String(file.data.length),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const e = error as { status?: number; message?: string; code?: string };
    if (e.status === 404) return notFound();
    if (e.status === 413) return plain(413, e.message ?? "That attachment is too large to download here. Open the message in Gmail.");
    return typeof e.status === "number" && e.code?.startsWith("GMAIL_") ? plain(e.status, e.message ?? "Gmail didn’t answer.") : plain(502, "Gmail didn’t answer. Try again in a minute.");
  }
}
