// A stand-in for Google's OAuth and Gmail API at the fetch level, for admin Mail's tests (design TWCN-17 §10). It holds
// messages with headers, labels, parts and attachments, answers list (every message, whatever the query, so the site's
// own club check is what keeps personal mail out), get, modify, insert, history, profile and the token endpoints, and
// records each call.
import { vi } from "vitest";
import { pacing, resetPacing } from "@/server/gmail";

export type FakePart = { partId?: string; mimeType: string; filename?: string; text?: string; attachment?: string; headers?: Record<string, string>; parts?: FakePart[] };
export type FakeMessage = { id: string; threadId?: string; labels: string[]; date?: number; headers: Record<string, string>; body?: FakePart };
type Call = { method: string; url: URL; body: unknown };

const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");

function part(p: FakePart, id: string): unknown {
  return {
    partId: p.partId ?? id, mimeType: p.mimeType, filename: p.filename ?? "",
    headers: Object.entries(p.headers ?? { "Content-Type": `${p.mimeType}; charset=utf-8` }).map(([name, value]) => ({ name, value })),
    body: p.attachment !== undefined ? { size: p.attachment.length, attachmentId: `att-${p.partId ?? id}` } : { size: p.text?.length ?? 0, ...(p.text !== undefined ? { data: b64u(p.text) } : {}) },
    ...(p.parts ? { parts: p.parts.map((c, i) => part(c, `${id === "" ? "" : `${id}.`}${i}`)) } : {}),
  };
}

export class FakeGmail {
  messages = new Map<string, FakeMessage>();
  calls: Call[] = [];
  account = "club.owner@gmail.test";
  historyId = "100";
  history: unknown[] | "expired" = [];
  scope = "https://www.googleapis.com/auth/gmail.modify";
  refreshToken = "1//refresh-from-google";
  tokenError: string | null = null;
  fail: ((call: Call) => Response | null) | null = null;
  /** Which messages a list answers with (Gmail's query window, as a test sets it); every one when unset. */
  list: ((message: FakeMessage) => boolean) | null = null;
  inserted: { raw: string; threadId?: string; labelIds?: string[] }[] = [];
  /** The pacing's virtual clock: every wait the site asked for, and the time it has reached (no real waiting). */
  waits: number[] = [];
  clock = 1_765_000_000_000;

  /** Google's answer when the per-user quota is used up, word for word (status and reason; no mail in it). */
  static quota403 = () => Response.json({
    error: {
      code: 403, status: "PERMISSION_DENIED",
      message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:000000000000'.",
      errors: [{ message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com' for consumer 'project_number:000000000000'.", domain: "usageLimits", reason: "rateLimitExceeded" }],
      details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: "RATE_LIMIT_EXCEEDED", domain: "googleapis.com", metadata: { quota_limit: "UnitsPerMinutePerUser", service: "gmail.googleapis.com" } }],
    },
  }, { status: 403 });
  static tooMany = (retryAfter?: number) => new Response("{}", { status: 429, headers: retryAfter === undefined ? {} : { "Retry-After": String(retryAfter) } });

  add(...messages: FakeMessage[]): this {
    for (const m of messages) this.messages.set(m.id, m);
    return this;
  }

  json(message: FakeMessage, format: string): unknown {
    const headers = Object.entries(message.headers).map(([name, value]) => ({ name, value }));
    const payload = format === "full" && message.body
      ? { ...(part(message.body, "") as object), headers: [...headers, ...((part(message.body, "") as { headers: unknown[] }).headers)] }
      : { mimeType: message.headers["Content-Type"]?.split(";")[0] ?? "text/plain", headers };
    return { id: message.id, threadId: message.threadId ?? `t-${message.id}`, labelIds: message.labels, internalDate: String(message.date ?? 1_765_000_000_000), payload };
  }

  install(): this {
    resetPacing();
    pacing.now = () => this.clock;
    pacing.sleep = async (ms) => { this.waits.push(ms); this.clock += ms; };
    pacing.random = () => 0.5;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => this.answer(new URL(input), init)));
    return this;
  }

  async answer(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? "GET";
    const raw = init?.body === undefined ? undefined : String(init.body);
    const body = raw === undefined ? undefined : raw.startsWith("{") ? JSON.parse(raw) as unknown : Object.fromEntries(new URLSearchParams(raw));
    const call = { method, url, body };
    this.calls.push(call);
    const failed = this.fail?.(call);
    if (failed) return failed;
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/token") {
      if (this.tokenError) return Response.json({ error: this.tokenError }, { status: 400 });
      const b = body as Record<string, string>;
      return Response.json({ access_token: `access-${b.grant_type}`, expires_in: 3600, scope: this.scope, ...(b.grant_type === "authorization_code" ? { refresh_token: this.refreshToken } : {}) });
    }
    if (url.hostname === "oauth2.googleapis.com" && url.pathname === "/revoke") return new Response(null, { status: 200 });
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/profile") return Response.json({ emailAddress: this.account, historyId: this.historyId });
    if (path === "/history") return this.history === "expired" ? new Response("{}", { status: 404 }) : Response.json({ history: this.history, historyId: this.historyId });
    if (path === "/messages" && method === "GET") {
      const bins = url.searchParams.get("includeSpamTrash") === "true";
      const listed = [...this.messages.values()].filter((m) => (bins || !m.labels.some((l) => l === "SPAM" || l === "TRASH")) && (this.list?.(m) ?? true));
      return Response.json({ messages: listed.sort((a, b) => (b.date ?? 0) - (a.date ?? 0)).map((m) => ({ id: m.id })) });
    }
    if (path === "/messages" && method === "POST") {
      this.inserted.push(body as { raw: string });
      return Response.json({ id: `ins-${this.inserted.length}`, threadId: (body as { threadId?: string }).threadId ?? "t-new", labelIds: ["SENT"] });
    }
    const thread = /^\/threads\/([^/]+)$/.exec(path);
    if (thread && method === "GET") {
      const id = decodeURIComponent(thread[1]!);
      const format = url.searchParams.get("format") ?? "full";
      const messages = [...this.messages.values()].filter((m) => (m.threadId ?? `t-${m.id}`) === id).sort((a, b) => (a.date ?? 0) - (b.date ?? 0));
      return messages.length ? Response.json({ id, messages: messages.map((m) => this.json(m, format)) }) : new Response("{}", { status: 404 });
    }
    const m = /^\/messages\/([^/]+)(\/modify|\/trash|\/untrash|\/attachments\/([^/]+))?$/.exec(path);
    const message = m ? this.messages.get(decodeURIComponent(m[1]!)) : undefined;
    if (!m || !message) return new Response("{}", { status: 404 });
    if (m[2] === "/modify") {
      const change = body as { addLabelIds?: string[]; removeLabelIds?: string[] };
      message.labels = [...new Set([...message.labels.filter((l) => !change.removeLabelIds?.includes(l)), ...(change.addLabelIds ?? [])])];
      return Response.json({ id: message.id, labelIds: message.labels });
    }
    if (m[2] === "/trash" || m[2] === "/untrash") {
      message.labels = m[2] === "/trash" ? [...new Set([...message.labels, "TRASH"])] : message.labels.filter((l) => l !== "TRASH");
      return Response.json({ id: message.id, labelIds: message.labels });
    }
    if (m[3]) {
      const find = (p: FakePart | undefined, id: string): FakePart | undefined => (!p ? undefined : `att-${p.partId ?? id}` === m[3] ? p : p.parts?.map((c, i) => find(c, `${id === "" ? "" : `${id}.`}${i}`)).find(Boolean));
      const found = find(message.body, "");
      return found ? Response.json({ size: found.attachment!.length, data: b64u(found.attachment!) }) : new Response("{}", { status: 404 });
    }
    return Response.json(this.json(message, url.searchParams.get("format") ?? "full"));
  }

  /** Calls to the Gmail API (not OAuth), as "METHOD /path". */
  api(): string[] {
    return this.calls.filter((c) => c.url.hostname === "gmail.googleapis.com").map((c) => `${c.method} ${c.url.pathname.replace("/gmail/v1/users/me", "")}`);
  }
}

/** The four settings that turn admin Mail on, for tests (no real secret: a placeholder and a fixed test key), as
 *  name and value pairs like vi.stubEnv's. */
export const GMAIL_ENV: Record<"GMAIL_CLIENT_ID" | "GMAIL_CLIENT_SECRET" | "GMAIL_ACCOUNT" | "GMAIL_TOKEN_KEY", string> = Object.fromEntries([
  ["GMAIL_CLIENT_ID", "123-test.apps.googleusercontent.com"],
  ["GMAIL_CLIENT_SECRET", "<test-secret>"],
  ["GMAIL_ACCOUNT", "club.owner@gmail.test"],
  ["GMAIL_TOKEN_KEY", Buffer.alloc(32, 7).toString("base64")],
]) as never;
