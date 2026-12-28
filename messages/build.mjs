// `bun run messages:build`: bundles the service (messages/api/server.ts) into one ESM file and writes Vercel's Build
// Output API v3 at the repository's `.vercel/output` (gitignored):
//   functions/api/server.func/{server.mjs,.vc-config.json}   the function: Node 22, response streaming, 5 minutes, iad1
//   static/                                                    messages/demo/dist, when it has been built
//   config.json                                                /v1, /internal, /demo, /healthz and /socket.io go to the function
// The routes rewrite to the function, which sees the request's own path (the migrations' SQL is read here and put into
// the bundle, as the bundle has no folder to read it from).
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const output = join(root, ".vercel", "output");
const func = join(output, "functions", "api", "server.func");

const migrations = readdirSync(join(here, "db"))
  .filter((name) => /^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  .sort()
  .map((name) => ({ name, sql: readFileSync(join(here, "db", name), "utf8") }));

rmSync(output, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

await build({
  entryPoints: [join(here, "api", "server.ts")],
  outfile: join(func, "server.mjs"),
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  // pg's optional native binding and ws's optional speed-ups are required inside a try; left out, the bundle still runs.
  external: ["pg-native", "bufferutil", "utf-8-validate", "supports-color"],
  // CommonJS packages inside an ES module bundle call `require` for Node's own modules.
  banner: { js: "import { createRequire as __createRequire } from 'node:module';\nconst require = __createRequire(import.meta.url);" },
  define: { __MESSAGES_MIGRATIONS__: JSON.stringify(migrations) },
  legalComments: "none",
  logLevel: "warning",
});

writeFileSync(
  join(func, ".vc-config.json"),
  `${JSON.stringify({ runtime: "nodejs22.x", handler: "server.mjs", launcherType: "Nodejs", shouldAddHelpers: false, supportsResponseStreaming: true, maxDuration: 300, regions: ["iad1"] }, null, 2)}\n`,
);

const demo = join(here, "demo", "dist");
const hasDemo = existsSync(demo);
mkdirSync(join(output, "static"), { recursive: true });
if (hasDemo) cpSync(demo, join(output, "static"), { recursive: true });

writeFileSync(
  join(output, "config.json"),
  `${JSON.stringify({
    version: 3,
    routes: [
      // Files first (the demo's page), then the service's addresses; the path reaches the function unchanged.
      { handle: "filesystem" },
      { src: "^/(?:v1|internal|demo|socket\\.io)(?:/.*)?$", dest: "/api/server" },
      { src: "^/healthz/?$", dest: "/api/server" },
    ],
  }, null, 2)}\n`,
);

console.log(`messages: wrote ${output} (${migrations.length} migration${migrations.length === 1 ? "" : "s"}, ${hasDemo ? "with" : "without"} the demo)`);
