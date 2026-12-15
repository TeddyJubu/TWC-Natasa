// Production server (`bun run start`): the built TanStack Start handler plus dist/client's static files, on
// HOST:PORT (default 127.0.0.1:8788, where Caddy proxies). Every response, static ones included, gets the
// security headers from src/app/security-headers.ts. The door answers first (canonicalPath in src/server/canonical.ts):
// a path that is not written the one way the router reads it (a doubled slash, an encoded dot or slash, `/f/..%20`) is a
// plain 400, so every check below and the router decide on the same path. Then the body limit (bodyLimit in src/server/edge.ts):
// a body longer than its path allows is refused from its Content-Length, unread, and one that states no length is cut
// off at the same limit as the app reads it (withBodyLimit, in fetch below). Then a request to the site's old address
// (APP_OLD_URLS) is redirected to APP_URL where it may be (src/server/old-host.ts). Then, while SITE_PIN is set, every
// request passes the PIN gate (src/server/site-pin.ts) before anything else answers it. Then (src/server/edge.ts) an old /gatherings address gets a 301 to /events, a page path with a trailing slash
// gets a 308 to the path without it, hashed /assets/* files are cached for a year, .txt files say UTF-8, and the
// app's HTML/JSON/XML is gzipped when the client takes it (static files are compressed at build time, vite.config.ts).
import { serve } from "srvx";
import { hostOnly } from "./dist/server/server.js";
import { staticMiddleware } from "srvx/static";
import app, { MAX_BODY, bodyLimit, canonicalPath, compressResponse, tooLargeResponse, withBodyLimit, pinGate, renamedPageRedirect, trailingSlashRedirect, withAppFiles, withAssetCaching, withSecurityHeaders, withTextCharset, oldHostRedirect, legacyRedirect } from "./dist/server/server.js";

// Every file in dist/client has an extension, so a path without one (every page) skips the three lookups srvx would try
// for it (path, path.html, path/index.html), each a failed stat.
const filesOnly = (middleware) => (request, next) => (/\.[^/]*$/.test(new URL(request.url).pathname) ? middleware(request, next) : next());

serve({
  hostname: process.env.HOST || "127.0.0.1",
  port: Number(process.env.PORT || 8788),
  maxRequestBodySize: MAX_BODY,
  // Caddy keeps its connections to this server open for 2 minutes (reverse_proxy's default keepalive) and reads no
  // Keep-Alive hint, so an idle connection stays open longer here than there: at Node's default 5 s, a request Caddy
  // sends on a connection this server is closing meets a reset, and anything but a GET becomes a 502 (Caddy's docs
  // warn of exactly this). The browser pass's client met the same reset on a busy CI runner. test-built/server.test.ts.
  node: { keepAliveTimeout: 125_000 },
  middleware: [
    async (_request, next) => withSecurityHeaders(await next()),
    (request, next) => canonicalPath(request) ?? next(),
    (request, next) => bodyLimit(request) ?? next(),
    // The site's old address after a move (APP_OLD_URLS): its pages go to APP_URL, before the gate, which a redirect needs
    // no PIN for (src/server/old-host.ts).
    (request, next) => oldHostRedirect(request) ?? legacyRedirect(request) ?? next(),
    async (request, next) => (await pinGate(request)) ?? next(),
    // The assistant's tools route answers this machine only: decided here, from the socket (src/server/host-only.ts).
    (request, next) => hostOnly(request) ?? next(),
    (request, next) => renamedPageRedirect(request) ?? trailingSlashRedirect(request) ?? next(),
    async (request, next) => {
      const { pathname } = new URL(request.url);
      return withTextCharset(withAppFiles(pathname, withAssetCaching(pathname, await next())));
    },
    // The build writes each text asset's .br and .gz beside it (precompress in vite.config.ts): served as they are, with
    // on-the-fly compression left for a file that has neither.
    filesOnly(staticMiddleware({ dir: "dist/client", encodings: true })),
  ],
  // The app reads the request through withBodyLimit, so a chunked body is cut off at its path's limit too, and a read
  // that went past it is answered 413 whatever the reader made of it.
  fetch: async (request) => {
    const limited = withBodyLimit(request);
    let response;
    try {
      response = await app.fetch(limited.request);
    } catch (error) {
      if (!limited.tooLarge()) throw error;
    }
    if (limited.tooLarge()) {
      void response?.body?.cancel().catch(() => undefined);
      return tooLargeResponse();
    }
    return compressResponse(request, response);
  },

});
