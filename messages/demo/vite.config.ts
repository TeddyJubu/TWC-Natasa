// The messages demo: the site's own MessagesPage drawn with the site's CSS and fonts over the service's demo addresses
// (docs/agents/messages.md). Built to messages/demo/dist, which the service serves from its own origin under a strict CSP:
// script-src 'self', style-src 'self' 'unsafe-inline', connect-src 'self', img-src 'self' data:, frame-ancestors 'self'.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const here = fileURLToPath(new URL("./", import.meta.url));

export default defineConfig({
  root: here,
  base: "./",
  plugins: [tailwindcss(), react()],
  resolve: { tsconfigPaths: true },
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)), emptyOutDir: true,
    // No inline script, and no font or image as a data: URL: every file is the page's own.
    assetsInlineLimit: 0, modulePreload: { polyfill: false }, cssCodeSplit: false, sourcemap: false,
  },
});
