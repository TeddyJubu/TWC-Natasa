// A small stand-in for the messages service (messages/, on Vercel) for the site's tests: a real HTTP server on node:http
// that checks the signed notes (token.ts) the way the service does and answers from what a test sets. It records every call.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { verify } from "@/features/messages/token";
import type { Conversation, Message } from "@/features/messages/wire";

export const SECRET = "a-test-secret-of-at-least-32-characters-long";
export type Call = { method: string; path: string; scope: string | null; sub: string | null; body: unknown };

export type FakeService = {
  url: string;
  calls: Call[];
  /** Whose conversations `GET /v1/conversations` lists, by the token's `sub`. */
  conversations: Record<string, Pick<Conversation, "id" | "with">[]>;
  unread: Record<string, number>;
  ids: string[];
  /** Pages of 2 ids, to test paging. */
  pageSize: number;
  notices: { id: number; to: string; from: string; conversationId: string }[];
  messages: Record<number, (Message & { readers: string[] })>;
  inactive: string[][];
  acked: unknown[];
  erased: string[];
  /** The status the next call to a path begins with answers (default 200), and for how many ms it waits first. */
  fail: Record<string, number>;
  delay: number;
  /** Answer by closing the connection. */
  down: boolean;
  close: () => Promise<void>;
};

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString();
  try { return text ? JSON.parse(text) : undefined; } catch { return undefined; }
}

export async function startFakeMessages(): Promise<FakeService> {
  const fake = { calls: [], conversations: {}, unread: {}, ids: [], pageSize: 2, notices: [], messages: {}, inactive: [], acked: [], erased: [], fail: {}, delay: 0, down: false } as unknown as FakeService;
  const server: Server = createServer((req, res) => void (async () => {
    const url = new URL(req.url ?? "/", "http://x");
    const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
    const claims = verify(SECRET, bearer, "site") ?? verify(SECRET, bearer, "member");
    const body = await bodyOf(req);
    fake.calls.push({ method: req.method ?? "", path: url.pathname + url.search, scope: claims?.scope ?? null, sub: claims?.sub ?? null, body });
    if (fake.down) return void req.socket.destroy();
    if (fake.delay) await new Promise((r) => setTimeout(r, fake.delay));
    const send = (status: number, json?: unknown) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(json === undefined ? "" : JSON.stringify(json)); };
    const failing = Object.entries(fake.fail).find(([prefix]) => url.pathname.startsWith(prefix));
    if (failing) return send(failing[1], { error: "no", code: "FAILED" });
    if (!claims) return send(401, { error: "no", code: "UNAUTHENTICATED" });
    const path = url.pathname;
    if (claims.scope === "member") {
      if (req.method === "GET" && path === "/v1/conversations") return send(200, { conversations: fake.conversations[claims.sub] ?? [] });
      if (req.method === "GET" && path === "/v1/unread") return send(200, { count: fake.unread[claims.sub] ?? 0 });
      return send(404, { error: "no", code: "NOT_FOUND" });
    }
    if (req.method === "GET" && path === "/internal/users") {
      const after = url.searchParams.get("after");
      const start = after === null ? 0 : Number(after);
      const slice = fake.ids.slice(start, start + fake.pageSize);
      return send(200, { ids: slice, next: start + fake.pageSize < fake.ids.length ? String(start + fake.pageSize) : null });
    }
    if (req.method === "PUT" && path === "/internal/inactive") { fake.inactive.push((body as { ids: string[] }).ids); return send(200, { ids: (body as { ids: string[] }).ids }); }
    if (req.method === "GET" && path === "/internal/notices") return send(200, { notices: fake.notices });
    if (req.method === "POST" && path === "/internal/notices/ack") { fake.acked.push(...(body as { ids: unknown[] }).ids); return send(200, { acked: (body as { ids: unknown[] }).ids.length }); }
    const gone = /^\/internal\/users\/([^/]+)$/.exec(path);
    if (req.method === "DELETE" && gone) { fake.erased.push(decodeURIComponent(gone[1]!)); return send(200, { erased: true }); }
    const one = /^\/internal\/messages\/(\d+)$/.exec(path);
    if (req.method === "GET" && one) {
      const m = fake.messages[Number(one[1])];
      if (!m || !m.readers.includes(url.searchParams.get("reader") ?? "")) return send(404, { error: "no", code: "NOT_FOUND" });
      const { readers: _readers, ...message } = m;
      return send(200, message);
    }
    return send(404, { error: "no", code: "NOT_FOUND" });
  })());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  fake.close = () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  return fake;
}
