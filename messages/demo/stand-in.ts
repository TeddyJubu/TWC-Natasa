// A small local stand-in for the messages service, for looking at the page and the demo before (or without) the real
// service: the same REST calls and Socket.IO events (the page's tests' in-memory service, `src/test/fake-messages.ts`, put
// behind real HTTP and real sockets), the demo's own addresses (`/demo/people`, `/demo/session`, `/demo/grant`,
// `/demo/reset`) and the built demo from `messages/demo/dist`, under the strict CSP the demo must build for.
//   bun run messages:demo && bunx tsx messages/demo/stand-in.ts        (PORT=4180 by default)
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { Server } from "socket.io";
import { FakeService } from "../../src/test/fake-messages.ts";
import { verify } from "../../src/features/messages/token.ts";
import type { Person } from "../../src/features/messages/site.ts";
import type { ServerEvents } from "../../src/features/messages/wire.ts";

const PORT = Number(process.env.PORT ?? 4180);
// Run from the repository root (DEMO_DIST names another folder).
const DIST = (process.env.DEMO_DIST ?? join(process.cwd(), "messages/demo/dist")).replace(/\/?$/, "/");
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'";

export const DEMO_PEOPLE: Person[] = [
  { id: "maya", name: "Maya Okafor", area: "Brownstone Brooklyn", slug: "maya-okafor" },
  { id: "ines", name: "Ines Moreau", area: "Western Queens", slug: "ines-moreau" },
  { id: "cara", name: "Cara Lindqvist", area: "North Brooklyn", slug: "cara-lindqvist" },
  { id: "hana", name: "Hana Volkova", area: "Uptown", slug: "hana-volkova" },
  { id: "priya", name: "Priya Raman", area: "Downtown", slug: "priya-raman" },
  { id: "anastasia", name: "Anastasia Bartholomew-Featherstonehaugh", area: "Brownstone Brooklyn", slug: "anastasia-bartholomew-featherstonehaugh" },
];

class StandIn extends FakeService {
  hub: Server | null = null;
  at(minutes = 0) { return new Date(Date.now() + minutes * 60_000).toISOString(); }
  emit(users: string[], name: keyof ServerEvents, ...args: unknown[]) { for (const u of users) this.hub?.to(`user:${u}`).emit(name, ...args); }
  reset() {
    this.rooms.clear(); this.nextId = 1; this.reports = [];
    // Maya and Ines: a long conversation, the last two unread by Maya.
    const t = (n: number) => -60 * 24 * 3 + n * 4;
    for (let i = 0; i < 70; i++) this.say(i % 3 === 1 ? "maya" : "ines", i % 3 === 1 ? "ines" : "maya", LINES[i % LINES.length]!, t(i));
    this.say("maya", "ines", "Here is the one I mentioned: https://example.org/workshops/spring?utm=message and the other: javascript:alert(1)", -50);
    this.say("ines", "maya", "Perfect, thank you. I’ll bring the sign-up sheet, and some tea.", -22);
    this.say("ines", "maya", "Also: Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious", -20);
    this.room("maya", "ines").read.maya = this.nextId - 3; this.room("maya", "ines").read.ines = this.nextId - 4;
    // Maya and Cara: short, and Cara has read the last one.
    const a = this.say("cara", "maya", "Loved meeting you at the market on Saturday!", -400); this.room("maya", "cara").read.maya = a.id;
    const b = this.say("maya", "cara", "Same! Coffee next week?", -390); this.room("maya", "cara").read.cara = b.id;
    // Hana wrote first and Maya hasn't opened it.
    this.say("hana", "maya", "Hi Maya, I saw your studio in the directory. Do you take commissions?", -45);
    // Anastasia has a very long name.
    const c = this.say("anastasia", "maya", "Hello!", -3000); this.room("maya", "anastasia").read.maya = c.id;
    // Priya: blocked by Maya.
    const d = this.say("priya", "maya", "Are you free on Thursday?", -9000); const r = this.room("maya", "priya"); r.read.maya = d.id; r.blockedBy.add("maya");
    // Maya opened a conversation with Hana's neighbour and hasn't written yet (shown only to her).
  }
}
const LINES = [
  "Did you see the new schedule for the spring series?", "I did! The Thursday one looks perfect for you.", "Morning! Quick question about the print run.",
  "Yes, I can take that on. Same price as last time?", "Same price. Let me know if you want the matte stock instead.", "Matte, please. And thank you for sorting this out.",
];

const service = new StandIn(DEMO_PEOPLE);
service.reset();

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".json": "application/json" };
const body = async (req: IncomingMessage) => { const chunks: Buffer[] = []; for await (const c of req) chunks.push(c as Buffer); return Buffer.concat(chunks).toString("utf8"); };
const send = (res: ServerResponse, status: number, data: unknown, type = "application/json") => { res.writeHead(status, { "Content-Type": type, "Content-Security-Policy": CSP, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS" }); res.end(typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };

const http = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
  try {
    if (req.method === "OPTIONS") return send(res, 204, "");
    if (url.pathname === "/healthz") return send(res, 200, { ok: true });
    if (url.pathname.startsWith("/v1/")) {
      const payload = ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : await body(req);
      const out = await service.fetch(url.pathname + url.search, { method: req.method, headers: { Authorization: String(req.headers.authorization ?? "") }, ...(payload ? { body: payload } : {}) });
      return send(res, out.status, await out.text());
    }
    if (url.pathname.startsWith("/demo/")) {
      const data = req.method === "POST" ? JSON.parse((await body(req)) || "{}") as Record<string, unknown> : {};
      if (url.pathname === "/demo/people" && req.method === "GET") return send(res, 200, { people: DEMO_PEOPLE.map((p, i) => ({ id: p.id, number: 100 + i, name: p.name, area: p.area })) });
      if (url.pathname === "/demo/session") { const me = DEMO_PEOPLE.find((p) => p.id === data.as); return me ? send(res, 200, { token: service.tokenFor(me.id), me: me.id }) : send(res, 404, { error: "No such member.", code: "NOT_FOUND" }); }
      if (url.pathname === "/demo/grant") { const p = DEMO_PEOPLE[Number(data.number) - 100]; return p && DEMO_PEOPLE.some((x) => x.id === data.as) ? send(res, 200, { grant: `grant:${p.id}` }) : send(res, 404, { error: "No such member.", code: "NOT_FOUND" }); }
      if (url.pathname === "/demo/reset") { service.reset(); service.hub?.emit("changed"); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: "Not found.", code: "NOT_FOUND" });
    }
    // The built demo: a file, else the page.
    const asked = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    const file = join(DIST, asked.endsWith("/") ? asked + "index.html" : asked);
    const text = await readFile(file.startsWith(DIST) ? file : join(DIST, "index.html")).catch(() => null) ?? await readFile(join(DIST, "index.html"));
    const known = text && file.startsWith(DIST) && TYPES[extname(file)];
    return send(res, 200, text, known || "text/html; charset=utf-8");
  } catch (e) { return send(res, 500, { error: String(e), code: "FAILED" }); }
});

const io = new Server(http, { transports: ["websocket"], cors: { origin: "*" } });
service.hub = io;
io.use((socket, next) => {
  const claims = verify(service.secret, (socket.handshake.auth as { token?: string }).token, "member");
  if (!claims) return next(new Error("UNAUTHENTICATED"));
  socket.data.user = claims.sub; socket.data.exp = claims.exp;
  next();
});
io.on("connection", (socket) => {
  const user = socket.data.user as string;
  void socket.join(`user:${user}`);
  // As the real service does: the socket ends with its token, and the page reconnects with a fresh one.
  const timer = setTimeout(() => socket.disconnect(true), Math.max(1000, (socket.data.exp as number) * 1000 - Date.now()));
  socket.on("disconnect", () => clearTimeout(timer));
  socket.on("typing", ({ conversationId }: { conversationId: string }) => {
    const r = service.rooms.get(conversationId);
    if (r && (r.a === user || r.b === user)) io.to(`user:${r.a === user ? r.b : r.a}`).emit("typing", { conversationId, from: user });
  });
});
http.listen(PORT, () => console.log(`messages stand-in on http://localhost:${PORT}`));
