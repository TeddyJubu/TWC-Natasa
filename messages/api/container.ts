// The Cloudflare Container's entry (docs/agents/messages.md): the server api/server.ts makes from the environment, listening
// on a port, and stopping when it is told to. messages/cloudflare/ has the Worker in front of it and the image. Besides
// api/server.ts's variables:
//   PORT           the port the Worker asks (8080)
//   DB_POOL_MAX    query connections: one instance serves everyone here, so more than Vercel's two (the image sets it)
//   DB_IDLE_SECONDS  how long a quiet one is kept; Vercel's 5 seconds would make a message after a pause wait for a new one
//   DEMO           `on` also serves the demo's page, from `files/` beside the bundle
import { join } from "node:path";
import { readFiles, serveFiles } from "../src/files.ts";
import server from "./server.ts";

declare const __MESSAGES_PAGE_HEADERS__: Record<string, string>;

const STOP_MS = 8_000;

serveFiles(server, process.env.DEMO === "on" ? readFiles(join(process.cwd(), "files")) : new Map(), __MESSAGES_PAGE_HEADERS__);
server.listen(Number(process.env.PORT) || 8080, "0.0.0.0", () => console.error("[messages] listening"));

// A deploy or a move to another host sends SIGTERM: the sockets are closed, so every tab reconnects to the next instance
// and reads what it missed, and the process ends at once rather than when Cloudflare loses patience (15 minutes).
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  console.error("[messages] stopping");
  setTimeout(() => process.exit(0), STOP_MS).unref();
  void server.shutdown().then(() => process.exit(0), () => process.exit(1));
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
