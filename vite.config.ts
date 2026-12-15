import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { brotliCompress, constants as zlib, gzip } from "node:zlib";
import { defineConfig, loadEnv, type Plugin } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { publicFnId } from "./src/server/pin-open";

// Every component file of the design system and of the component library (src/ui/) is free of side effects (audit A-42):
// a page that imports one export from a barrel must not load the others, most of which it doesn't render.
const COMPONENTS = /src\/(design-system\/components|ui)\/[^/]+\.tsx?$/;

// Every text asset of the client build is written beside itself compressed once, at the strongest settings (name.br at
// Brotli 11, name.gz at gzip 9), and server.mjs serves those (srvx's static `encodings`): smaller files than compressing
// each request on the fly at Brotli 4, and no CPU spent on it per request. A file that doesn't shrink by a tenth is left.
const COMPRESSIBLE = /\.(js|mjs|css|svg|json|webmanifest|txt|xml|html|wasm)$/;
function precompress(): Plugin {
  const br = promisify(brotliCompress), gz = promisify(gzip);
  return {
    name: "twc:precompress",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    async writeBundle(options, bundle) {
      const dir = options.dir ?? "dist/client";
      await Promise.all(Object.values(bundle).filter((file) => COMPRESSIBLE.test(file.fileName)).map(async (file) => {
        const body = Buffer.from(file.type === "chunk" ? file.code : file.source);
        if (body.length < 1024) return;
        const [brotli, gzipped] = await Promise.all([
          br(body, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: body.length } }),
          gz(body, { level: 9 }),
        ]);
        if (brotli.length < body.length * 0.9) await writeFile(join(dir, file.fileName + ".br"), brotli);
        if (gzipped.length < body.length * 0.9) await writeFile(join(dir, file.fileName + ".gz"), gzipped);
      }));
    },
  };
}

// Builds a Node server (dist/server/server.js, from src/server.ts) and the client assets (dist/client);
// server.mjs serves both (`bun run start`).
export default defineConfig(({ mode }) => {
  // Server code reads process.env (APP_URL, BETTER_AUTH_SECRET, …): in dev, take them from .env / .env.local too.
  process.env = { ...loadEnv(mode, process.cwd(), ""), ...process.env };
  return {
    server: { host: "localhost", port: 8080 },
    // `@/*` comes from tsconfig.json `paths` (Vite's native resolver; no plugin, no duplicate alias).
    // `@eve-chat` is an alias so the chat's heavy component types stay in their own typecheck (tsconfig.eve.json).
    resolve: { tsconfigPaths: true, alias: { "@eve-chat": fileURLToPath(new URL("./src/features/eve/EveChat.tsx", import.meta.url)) } },
    // The form pages' few browser-called functions get fixed ids, so the PIN gate can leave just those open.
    plugins: [tailwindcss(), tanstackStart({ serverFns: { generateFunctionId: publicFnId } }), viteReact(), precompress()],
    build: { rollupOptions: { treeshake: { moduleSideEffects: (id: string) => !COMPONENTS.test(id) } } },
  };
});
