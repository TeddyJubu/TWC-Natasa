// What server.mjs refuses unless the caller is this machine itself. The assistant (Eve) runs on the host and calls
// its tools route there; that route is open past the preview PIN and trusts one shared secret, so it is not for the
// internet or for the other containers on the Docker bridge. Only server.mjs can decide this: it sees the socket.
// Web APIs only, no secrets.

/** Lower case, as the router matches them. */
export const HOST_ONLY = new Set(["/api/eve-tools"]);

const plain = (address: string) => address.toLowerCase().replace(/^::ffff:/, "");

/**
 * True when the peer is this machine: a loopback address, or the very address the connection arrived on. A process on
 * the host that calls the bridge address (Eve, `TWC_APP_URL=http://172.18.0.1:8788`) arrives from that same address;
 * a container on the bridge (Caddy, so everyone on the internet, and Cal) arrives from its own.
 */
export function isThisHost(remote: string | undefined, local: string | undefined): boolean {
  if (!remote) return false;
  const peer = plain(remote);
  return peer === "::1" || /^127\.\d+\.\d+\.\d+$/.test(peer) || (!!local && peer === plain(local));
}

// The path the router would match: decoded, slashes collapsed, no trailing slash, lower case.
function routed(pathname: string): string {
  let path = pathname;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    // Not valid percent-encoding: no route matches it either.
  }
  return path.replace(/[/\\]+/g, "/").replace(/(?<=.)\/$/, "").toLowerCase();
}

type NodeSocket = { remoteAddress?: string; localAddress?: string };
const socketOf = (request: Request) =>
  (request as Request & { runtime?: { node?: { req?: { socket?: NodeSocket } } } }).runtime?.node?.req?.socket;

/** A 404 for a host-only path called by anyone but this machine, or null. An unknown peer is refused. */
export function hostOnly(request: Request): Response | null {
  if (!HOST_ONLY.has(routed(new URL(request.url).pathname))) return null;
  const socket = socketOf(request);
  if (isThisHost(socket?.remoteAddress, socket?.localAddress)) return null;
  return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
