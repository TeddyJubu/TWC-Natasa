// `bun run messages:build container`: the same service for a Cloudflare Container (messages/cloudflare/): one bundle and the
// demo's files at `.cloudflare/container` (gitignored), which is all its Dockerfile copies in.
//
// `bun run messages:build`: bundles the service (messages/api/server.ts) into one CommonJS file and writes Vercel's Build
// Output API v3 at the repository's `.vercel/output` (gitignored):
//   functions/api/server.func/{index.js,package.json,.vc-config.json}   the function: Node 22, response streaming, 5 minutes, iad1
//   static/                                                    messages/demo/dist, when it has been built
//   config.json                                                /v1, /internal, /demo, /healthz and /socket.io go to the function
// The routes rewrite to the function, which sees the request's own path (the migrations' SQL is read here and put into
// the bundle, as the bundle has no folder to read it from).
// The shape is the one measured working on Vercel (nodejs22.x, launcherType Nodejs, no helpers): `index.js` is the
// handler, CommonJS, and `module.exports` IS the http.Server (not `{ default: server }`), so the entry below is a one-line
// CommonJS stub that takes the server out of the ES module's `default`. esbuild would otherwise export the namespace.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const forContainer = process.argv[2] === "container";

const migrations = readdirSync(join(here, "db"))
  .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(here, "db", name), "utf8") }));

const demo = join(here, "demo", "dist");
const hasDemo = existsSync(demo);
const said = `(${migrations.length} migration${migrations.length === 1 ? "" : "s"}, ${hasDemo ? "with" : "without"} the demo)`;

// The demo's page and its files: their own scripts only, never framed elsewhere, kept out of search. Every answer has them.
const PAGE_HEADERS = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; font-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
};

const bundle = (contents, outfile) => build({
  stdin: { contents, resolveDir: here, sourcefile: "index.js", loader: "js" },
  outfile,
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  // pg's optional native binding and ws's optional speed-ups are required inside a try; left out, the bundle still runs.
  external: ["pg-native", "bufferutil", "utf-8-validate", "supports-color"],
  // `import.meta.url` is only read to find the migrations' folder, which the bundle never does (it has them inline).
  define: { __MESSAGES_MIGRATIONS__: JSON.stringify(migrations), __MESSAGES_PAGE_HEADERS__: JSON.stringify(PAGE_HEADERS), "import.meta.url": JSON.stringify("file:///unused/") },
  legalComments: "none",
  logLevel: "warning",
});

if (forContainer) {
  const out = join(root, ".cloudflare", "container");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "files"), { recursive: true });
  await bundle('require("./api/container.ts");', join(out, "server.cjs"));
  if (hasDemo) cpSync(demo, join(out, "files"), { recursive: true });
  console.log(`messages: wrote ${out} ${said}`);
  process.exit(0);
}

const output = join(root, ".vercel", "output");
const func = join(output, "functions", "api", "server.func");
rmSync(output, { recursive: true, force: true });
mkdirSync(func, { recursive: true });
await bundle('module.exports = require("./api/server.ts").default;', join(func, "index.js"));

// The repository's own package.json says "type": "module", and a CommonJS file under it would be read as a module: this
// one states what `index.js` is, wherever the folder ends up.
writeFileSync(join(func, "package.json"), `${JSON.stringify({ type: "commonjs" })}\n`);

writeFileSync(
  join(func, ".vc-config.json"),
  `${JSON.stringify({ runtime: "nodejs22.x", handler: "index.js", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ["iad1"] }, null, 2)}\n`,
);

mkdirSync(join(output, "static"), { recursive: true });
if (hasDemo) cpSync(demo, join(output, "static"), { recursive: true });

writeFileSync(
  join(output, "config.json"),
  `${JSON.stringify({
    version: 3,
    routes: [
      { src: "^/.*$", headers: PAGE_HEADERS, continue: true },
      // Files first (the demo's page), then the service's addresses; the path reaches the function unchanged.
      { handle: "filesystem" },
      { src: "^/(?:v1|internal|demo|socket\\.io)(?:/.*)?$", dest: "/api/server" },
      { src: "^/healthz/?$", dest: "/api/server" },
    ],
  }, null, 2)}\n`,
);

console.log(`messages: wrote ${output} ${said}`);
