// What server.mjs refuses unless the caller is this machine itself. The assistant (Eve) runs on the host and calls
// its tools route there; that route is open past the preview PIN and trusts one shared secret, so it is not for the
// internet or for the other containers on the Docker bridge. Only server.mjs can decide this: it sees the socket.
// No secrets.
import { networkInterfaces } from "node:os";

/** Lower case, as the router matches them. */
export const HOST_ONLY = new Set(["/api/eve-tools"]);

const plain = (address: string) => address.toLowerCase().replace(/^::ffff:/, "");

/** Every address configured on this machine's own interfaces, read now (Docker can add a bridge at any time). */
export function machineAddresses(): string[] {
  return Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map((entry) => entry.address));
}

/**
 * True when the peer is this machine: a loopback address, the address the connection arrived on, or any address on
 * one of this machine's own interfaces. A process on the host that calls the bridge address (Eve,
 * `TWC_APP_URL=http://172.18.0.1:8788`) does not arrive from the bridge address: measured on the server, it arrives
 * from the host's public address (the bridge's address stays the local end). A container on the bridge (Caddy, so
 * everyone on the internet, and Cal) arrives from its own address, which no interface of this machine holds.
 * A TCP peer cannot claim an address it does not have, so this is decided by the kernel, not by anything sent.
 * Link-local IPv6 addresses are left out of the interface list: the same text can be another host on another link.
 */
export function isThisHost(remote: string | undefined, local: string | undefined, own: Iterable<string> = machineAddresses()): boolean {
  if (!remote) return false;
  const peer = plain(remote);
  if (peer === "::1" || /^127\.\d+\.\d+\.\d+$/.test(peer) || (!!local && peer === plain(local))) return true;
  // A link-local address (fe80::/10) names a host only on one link, so another link's peer could share its text.
  if (/^fe[89ab][0-9a-f]:/i.test(peer)) return false;
  for (const address of own) if (address && plain(address) === peer) return true;
  return false;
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
