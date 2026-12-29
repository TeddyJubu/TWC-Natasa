// The demo's page and its files, answered by the service itself where nothing in front of it does (a Cloudflare Container;
// on Vercel they are static files of the deployment). Read once into memory, so a request never names a path on disk.
import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { extname, join, relative, sep } from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon",
};

export type File = { body: Buffer; type: string; cache: string };

/** Every file under `dir` by its address; `index.html` is `/` too. A folder that isn't there has none. */
export function readFiles(dir: string): Map<string, File> {
  const files = new Map<string, File>();
  let entries;
  try { entries = readdirSync(dir, { recursive: true, withFileTypes: true }); } catch { return files; }
  for (const e of entries) {
    if (!e.isFile()) continue;
    const full = join(e.parentPath, e.name);
    const path = `/${relative(dir, full).split(sep).join("/")}`;
    // A built asset has its content's hash in its name; the page itself is asked for again each time.
    const cache = path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    files.set(path, { body: readFileSync(full), type: TYPES[extname(e.name)] ?? "application/octet-stream", cache });
  }
  const index = files.get("/index.html");
  if (index) files.set("/", index);
  return files;
}

/** Puts `headers` on every answer and answers a GET or HEAD for one of `files`; everything else goes on to the service. */
export function serveFiles(server: Server, files: Map<string, File>, headers: Record<string, string>): void {
  // As Socket.IO does for its own path: the listeners there are kept, and called for what is not a file.
  const rest = server.listeners("request") as ((req: IncomingMessage, res: ServerResponse) => void)[];
  server.removeAllListeners("request");
  server.on("request", (req, res) => {
    for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
    const file = req.method === "GET" || req.method === "HEAD" ? files.get((req.url ?? "/").split("?", 1)[0]!) : undefined;
    if (!file) { for (const listener of rest) listener.call(server, req, res); return; }
    res.writeHead(200, { "Content-Type": file.type, "Content-Length": file.body.length, "Cache-Control": file.cache });
    res.end(req.method === "HEAD" ? undefined : file.body);
  });
}
