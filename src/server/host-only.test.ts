// The assistant's tools route answers this machine only (host-only.ts, wired in server.mjs).
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { serve } from "srvx";
import { describe, expect, it } from "vitest";
import { HOST_ONLY, hostOnly, isThisHost, machineAddresses } from "./host-only";
import { isPinOpen } from "./pin-open";

// Production's addresses: the app listens on the Docker bridge's own address; containers have the others.
const BRIDGE = "172.18.0.1";
const CONTAINER = "172.18.0.5";
/** The host's own public address, from which a process on the host reaches the bridge address. */
const PUBLIC = "72.61.9.27";

/** A request as srvx's Node adapter hands it to a middleware: the socket hangs off `runtime.node.req`. */
const from = (path: string, socket?: { remoteAddress?: string; localAddress?: string }, method = "POST") =>
  Object.assign(new Request(`http://${BRIDGE}:8788${path}`, { method }), socket ? { runtime: { node: { req: { socket } } } } : {});

describe("isThisHost", () => {
  it("is true for loopback and for a peer arriving from the address it called", () => {
    expect(isThisHost("127.0.0.1", "127.0.0.1")).toBe(true);
    expect(isThisHost("127.0.0.1", BRIDGE)).toBe(true);
    expect(isThisHost("127.1.2.3", undefined)).toBe(true);
    expect(isThisHost("::1", "::1")).toBe(true);
    expect(isThisHost("::ffff:127.0.0.1", "::ffff:127.0.0.1")).toBe(true);
    expect(isThisHost(BRIDGE, BRIDGE)).toBe(true);
    expect(isThisHost(`::ffff:${BRIDGE}`, BRIDGE)).toBe(true);
    expect(isThisHost("FE80::1", "fe80::1")).toBe(true);
  });

  // Production, measured on the server (2026-12-05): Eve on the host calls http://172.18.0.1:8788 and the socket shows
  // the host's public address as the peer, with the bridge address as the local end. Both are the machine's own.
  it("is true for a process on the host that arrives from another of the machine's own addresses, as Eve does", () => {
    const machine = ["127.0.0.1", "::1", PUBLIC, BRIDGE, "fe80::1"];
    expect(isThisHost(PUBLIC, BRIDGE, machine)).toBe(true);
    expect(isThisHost(`::ffff:${PUBLIC}`, `::ffff:${BRIDGE}`, machine)).toBe(true);
    expect(isThisHost(`::FFFF:${PUBLIC}`, BRIDGE, [`::ffff:${PUBLIC}`])).toBe(true);
  });

  it("never takes a link-local address from the interface list, since another link can use the same one", () => {
    expect(isThisHost("fe80::1", BRIDGE, ["fe80::1"])).toBe(false);
    expect(isThisHost("FE80::1%en0", BRIDGE, ["fe80::1%en0"])).toBe(false);
    expect(isThisHost("febf::2", BRIDGE, ["febf::2"])).toBe(false);
  });

  it("is false for a container on the bridge, or any address the machine does not hold, whatever the machine holds", () => {
    const machine = ["127.0.0.1", "::1", PUBLIC, BRIDGE];
    expect(isThisHost(CONTAINER, BRIDGE, machine)).toBe(false);
    expect(isThisHost(`::ffff:${CONTAINER}`, `::ffff:${BRIDGE}`, machine)).toBe(false);
    expect(isThisHost("172.18.0.10", BRIDGE, machine)).toBe(false);
    expect(isThisHost("72.61.9.2", BRIDGE, machine)).toBe(false);
    expect(isThisHost("172.19.0.4", BRIDGE, machine)).toBe(false);
    expect(isThisHost(CONTAINER, BRIDGE, ["", CONTAINER.slice(0, -1)])).toBe(false);
    expect(isThisHost(undefined, BRIDGE, machine)).toBe(false);
  });

  it("reads the machine's interfaces itself when not given them", () => {
    for (const address of machineAddresses().filter((a) => !/^fe[89ab][0-9a-f]:/i.test(a))) expect(isThisHost(address, undefined), address).toBe(true);
    expect(isThisHost("203.0.113.9", undefined)).toBe(machineAddresses().includes("203.0.113.9"));
  });

  it("is false for any other peer, and for one it can't see", () => {
    expect(isThisHost(CONTAINER, BRIDGE)).toBe(false);
    expect(isThisHost(`::ffff:${CONTAINER}`, `::ffff:${BRIDGE}`)).toBe(false);
    expect(isThisHost("203.0.113.9", BRIDGE)).toBe(false);
    expect(isThisHost("1127.0.0.1", BRIDGE)).toBe(false);
    expect(isThisHost("127.0.0.1.evil", BRIDGE)).toBe(false);
    expect(isThisHost(CONTAINER, undefined)).toBe(false);
    expect(isThisHost(undefined, BRIDGE)).toBe(false);
    expect(isThisHost("", "")).toBe(false);
  });
});

describe("hostOnly", () => {
  it("names the tools route, which the PIN gate leaves open", () => {
    expect([...HOST_ONLY]).toEqual(["/api/eve-tools"]);
    for (const path of HOST_ONLY) expect(isPinOpen(path), path).toBe(true);
  });

  it("refuses the tools route to a container on the bridge, which is how Caddy and so the internet arrive", async () => {
    const res = hostOnly(from("/api/eve-tools", { remoteAddress: CONTAINER, localAddress: BRIDGE }))!;
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(hostOnly(from("/api/eve-tools", { remoteAddress: "203.0.113.9", localAddress: BRIDGE }))?.status).toBe(404);
    expect(hostOnly(from("/api/eve-tools", { remoteAddress: CONTAINER, localAddress: BRIDGE }, "GET"))?.status).toBe(404);
  });

  it("lets Eve through as it really arrives: from the host's public address, to the bridge address", () => {
    // The test machine does not hold 72.61.9.27, so it stands in with one of its own non-loopback addresses.
    const own = machineAddresses().find((address) => !/^(127\.|::1$|::ffff:127\.|fe[89ab][0-9a-f]:)/i.test(address));
    if (own) expect(hostOnly(from("/api/eve-tools", { remoteAddress: own, localAddress: BRIDGE }))).toBeNull();
    expect(hostOnly(from("/api/eve-tools", { remoteAddress: CONTAINER, localAddress: BRIDGE }))?.status).toBe(404);
  });

  it("lets Eve through: a process on the host calling the bridge address, or loopback", () => {
    expect(hostOnly(from("/api/eve-tools", { remoteAddress: BRIDGE, localAddress: BRIDGE }))).toBeNull();
    expect(hostOnly(from("/api/eve-tools", { remoteAddress: "127.0.0.1", localAddress: "127.0.0.1" }))).toBeNull();
  });

  it("refuses when it can't see the peer at all", () => {
    expect(hostOnly(from("/api/eve-tools"))?.status).toBe(404);
    expect(hostOnly(from("/api/eve-tools", {}))?.status).toBe(404);
  });

  it("refuses every spelling of the path the router could match", () => {
    const outside = { remoteAddress: CONTAINER, localAddress: BRIDGE };
    for (const path of ["/API/Eve-Tools", "/api/eve-tools/", "/api/eve-tools//", "//api//eve-tools", "/api/eve%2Dtools", "/api/%65ve-tools", "/api%2Feve-tools", "/api/eve-tools?x=1", "/api/./eve-tools", "/x/../api/eve-tools"])
      expect(hostOnly(from(path, outside))?.status, path).toBe(404);
  });

  it("leaves every other path alone, whoever calls", () => {
    const outside = { remoteAddress: CONTAINER, localAddress: BRIDGE };
    for (const path of ["/", "/api/eve/v1/session", "/api/eve-proposals", "/api/eve-tools-x", "/api/eve-tools/x", "/f/eve-tools", "/api/contact", "/healthz", "/%E0%A4%A"])
      expect(hostOnly(from(path, outside)), path).toBeNull();
  });
});

describe("over real HTTP", () => {
  const start = async (hostname: string) => {
    const server = serve({
      hostname, port: 0, silent: true,
      middleware: [(request, next) => hostOnly(request) ?? next()],
      fetch: () => new Response("tools"),
    });
    await server.ready();
    return server;
  };
  const call = async (base: string | undefined, path = "/api/eve-tools") => {
    const res = await fetch(new URL(path, base), { method: "POST" });
    return [res.status, await res.text()];
  };

  it("answers a caller on this machine over loopback", async () => {
    const server = await start("127.0.0.1");
    try {
      expect(await call(server.url)).toEqual([200, "tools"]);
      expect(await call(server.url, "/other")).toEqual([200, "tools"]);
    } finally {
      await server.close(true);
    }
  });

  // What Eve does in production: the app listens on one of the machine's own non-loopback addresses (the bridge's),
  // and a process on the same machine calls that address, so it arrives from it.
  const own = Object.values(networkInterfaces()).flat().find((address) => address && address.family === "IPv4" && !address.internal)?.address;
  it.skipIf(!own)("answers a caller on this machine that used the machine's own outside address, as Eve does", async () => {
    const server = await start(own!);
    try {
      expect(await call(`http://${own}:${new URL(server.url!).port}`)).toEqual([200, "tools"]);
    } finally {
      await server.close(true);
    }
  });
});

describe("server.mjs", () => {
  it("asks hostOnly before static files or the app answer", () => {
    const server = readFileSync("server.mjs", "utf8");
    const gate = "(request, next) => hostOnly(request) ?? next()";
    expect(server.split(gate)).toHaveLength(2);
    expect(server.split("hostOnly(request)")).toHaveLength(2);
    expect(server.indexOf(gate)).toBeGreaterThan(server.indexOf("withSecurityHeaders(await next())"));
    expect(server.indexOf(gate)).toBeLessThan(server.indexOf("renamedPageRedirect(request)"));
    expect(server.indexOf(gate)).toBeLessThan(server.indexOf("staticMiddleware("));
    // The peer must be the socket's: with srvx's trustProxy a forwarded header could stand in for it.
    expect(server).not.toContain("trustProxy");
  });
});
