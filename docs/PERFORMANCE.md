# Performance

How fast the public pages are, how much the server spends serving them, how to measure both, and what changed on
2026-12-15 against origin/main `54d3c116`.

## How to measure

`scripts/perf-bench.mjs` runs the built app (`bun run build`) the way production does (`server.mjs`,
`NODE_ENV=production`) on an empty scratch database. By default the server runs on 4 CPUs (`--cpus 0-3`) under the
production unit's memory budget (`--budget 320M/384M`: `MemoryHigh`/`MemoryMax` through `systemd-run --user`). Run the
load itself on the other CPUs (`taskset -c 4-7`). The machine runs other services, so compare two builds by
alternating runs and taking medians, never one run each.

```sh
bun run build
# Resource use on this machine: boot, idle and peak RSS, CPU ms per page view, throughput, latency.
taskset -c 4-7 node scripts/perf-bench.mjs server --seconds 10 --out server.json
# Speed in a real cloud browser (Browserbase), through a short-lived cloudflared address. Needs BROWSERBASE_API_KEY in
# the environment only (set -a && . ~/.config/browserbase/env && set +a); the server never sees it.
taskset -c 4-7 node scripts/perf-bench.mjs browser --runs 5 --out browser.json
# The change between two runs of the same mode.
node scripts/perf-bench.mjs compare before.json after.json
```

- **server** replays *cold* views (the page plus every asset it links, six at a time, as a browser with an empty
  cache asks for them) and then *warm* views (the HTML only), with 16 workers. It reads the server's CPU time from
  `/proc/<pid>/stat` and counts bytes on the wire with raw `node:http`, so compression is measured as sent.
- **browser** opens each of `/`, `/membership`, `/constellations`, `/partnerships`, `/leadership`, `/join` and `/auth`
  `--runs` times in a new tab with the cache disabled. It uses two profiles: desktop (1366×900) and phone (390×844, 4×
  CPU slowdown, 9 Mbit/s, 60 ms). It reports medians of TTFB, FCP, LCP, CLS, TBT, DOMContentLoaded, load, request count
  and bytes by type, DOM size, JS heap, and main-thread script, task and layout time. The tab is brought to the front,
  because a background tab never paints and reports no FCP.

The phone profile emulates a touch phone (`mobile: true`, touch, no hover), so pages take their phone paths, such as
no pointer trail. CLS is the largest session window: shifts less than 1 s apart, within 5 s. TBT counts long tasks after
FCP only, and is left out when a load has no FCP. The tables below were measured just before those three changes. Their
phone runs were a narrow desktop with a mouse, and their CLS summed every shift. Both sides of each comparison were
measured the same way, so the changes stand; rerun both builds before comparing them with new numbers.

The browser numbers include the tunnel. Cloudflare re-compresses what it relays, so they show transfer sizes as
Cloudflare sends them, not as the server does.

## Results

### Browser (Browserbase, us-east-1; medians of 5 cold loads per page and profile)

Means over the seven pages. FCP and LCP are averaged over the pages that recorded one in both builds: 5 of 7 on desktop and 4 of 7 on a phone (`compare` prints these as `matched.*`). The others never painted in the old build.

| | Desktop before | Desktop after | | Phone before | Phone after | |
|---|---:|---:|---:|---:|---:|---:|
| FCP (ms) | 375 | 231 | −38% | 859 | 547 | −36% |
| LCP (ms) | 411 | 231 | −44% | 921 | 547 | −41% |
| CLS | 0 | 0 | | 0.032 | 0.008 | −76% |
| TBT (ms) | 0 | 0 | | 114 | 106 | −8% |
| Load event (ms) | 312 | 274 | −12% | 815 | 771 | −5% |
| Bytes (KB) | 520 | 493 | −5% | 484 | 458 | −5% |
| Fonts (KB) | 134 | 108 | −19% | 134 | 108 | −19% |
| Layout and style (ms) | 43 | 35 | −20% | 185 | 141 | −23% |

LCP by page (ms, before → after). "—" means no FCP or LCP was ever recorded: the page stayed at opacity 0 through the
route fade (below) until the measurement ended.

| Page | Desktop | Phone |
|---|---|---|
| `/` | 572 → 248 (−57%) | 1396 → 604 (−57%) |
| `/membership` | 416 → 228 (−45%) | 1088 → 552 (−49%) |
| `/constellations` | — → 260 | 644 → 536 (−17%) |
| `/partnerships` | — → 236 | — → 580 |
| `/leadership` | 360 → 204 (−43%) | 556 → 496 (−11%) |
| `/join` | 412 → 264 (−36%) | — → 556 |
| `/auth` | 296 → 212 (−28%) | — → 524 |

### Server (this machine, production budget; medians of 4 alternating runs, 10 s each)

| | Before | After | |
|---|---:|---:|---:|
| Cold: CPU per view (ms) | 119.8 | 56.5 | −53% |
| Cold: views per second | 20.6 | 30.4 | +48% |
| Cold: HTML p95 (ms) | 221 | 68 | −69% |
| Cold: any request p95 (ms) | 210 | 115 | −45% |
| Cold: peak RSS (MB) | 214 | 152 | −29% |
| Cold: MB sent per view | 0.52 | 0.48 | −8% |
| Warm: CPU per view (ms) | 8.06 | 5.82 | −28% |
| Warm: views per second | 199 | 270 | +35% |
| Warm: HTML p50 / p95 (ms) | 76 / 131 | 56 / 88 | −26% / −33% |
| Warm: peak RSS (MB) | 192 | 157 | −18% |
| Boot (ms) / idle RSS (MB) | 768 / 108 | 799 / 106 | ±noise |

Without the memory budget, the old build's peak RSS reached 434 MB under the same load, above the unit's 384 MB
`MemoryMax`.

## What changed

1. **The first page is shown at once** (`src/routes/__root.tsx`). `.motion-route-in`, a 300 ms fade from opacity 0,
   wrapped every page, the landing page included. The page was therefore invisible until the fade ran after the CSS,
   and on several pages the browser recorded no contentful paint at all. Pages reached by navigation still fade in.
   This is the largest speed gain.
2. **Static files are compressed at build time** (`precompress` in `vite.config.ts`, `encodings: true` in
   `server.mjs`). Every text asset of 1 KB or more gets a Brotli-11 `.br` and a gzip-9 `.gz` beside it, kept when it
   saves at least 10%. Before, srvx Brotli-compressed every asset on every request at quality 4, which was most of a
   cold view's CPU. For example, the entry script is 585 KB raw and 164 KB as `.br`.
3. **Page paths skip the file lookups** (`filesOnly` in `server.mjs`). Every file in `dist/client` has an extension,
   so a path without one goes straight to the app, without srvx's three failed `stat` calls.
4. **HTML is gzipped whole** (`src/server/edge.ts`). No page streams, so one `zlib.gzip` call replaces a
   `CompressionStream` fed one small React chunk at a time. The output is the same size for less CPU. JSON and XML keep
   the stream.
5. **Archivo is cut to the widths the site uses** (fonts in `src/design-system/assets/fonts/`). The `wdth` axis is
   instanced to 62–100% with fontTools' `varLib.instancer`. This saves 26–30 KB per file, and rendering is
   pixel-identical at weights 400–900 and widths 62/75/80/100%. Cutting `wght` changed rendering, so that axis is kept
   whole.
6. **All four first-screen faces are preloaded** (`src/app/fonts.ts`, `__root.tsx`): Archivo, Instrument Serif normal
   and italic, and IBM Plex Mono 500. Every measured page already downloaded all four, so this adds no bytes. Once the
   page paints at once (1), a face that arrived later moved the page: CLS was 0.14 on a phone `/auth` and the heading
   rewrapped when the real italic came. Now it is 0.
7. **Lower sections are drawn only near the screen** (`content-visibility: auto` at the end of
   `src/app/twc-sections.css`). This covers the footer and the long pages' lower sections. Full-page screenshots with
   and without the rule match to within 2 px on 11 pages at 1366 and 390 wide. The rule is not used on blocks that can
   start in the first screen. The `/membership` price arches were first laid out at the 640 px stand-in and then at
   their real height, which gave CLS 0.09 on a phone, so they were taken out of the rule.
   Since 2026-12-24 it holds for the first paint only: when the browser is idle the root marks `<html data-drawn>` and
   the rule lets go, because the 640 px stand-ins sent Back and links to a section to the wrong place.

## Findings left as they are

- **`/leadership` on a phone shifted by 0.05** (fixed 2026-12-19). The founder portraits block grew from 0 to 127 px when
  the roster query answered, about 1 s in. Her seat's mat, role and name line now hold their height until it does.
- **Phone TBT on `/` went from 56 to 153 ms**, while the mean phone TBT fell 8%. With the page painting at once,
  hydration now runs after the first paint instead of before an invisible one, so its long task is counted. Phone
  DOMContentLoaded moved later (394 → 540 ms mean) for the same reason. FCP and LCP moved 36–40% earlier.
- **JavaScript (240 KB through Cloudflare) is unchanged.** The every-page chunk is shared React, TanStack Router and
  the design system. Cloudflare re-compresses it, so build-time Brotli doesn't shrink it on the wire.

## Tried and not kept

- `--max-old-space-size=192` on the server. Warm peak RSS fell 34% more, but CPU per view rose 5–10%, and it needs a
  change to the production unit. Worth it if memory, not CPU, is what's tight. It is a one-line `ExecStart` change for
  the operator.
- `--experimental-async-context-frame`, `MALLOC_ARENA_MAX`, `UV_THREADPOOL_SIZE`: no gain once the CPUs were pinned.
- An in-memory cache for static files. Cloudflare caches `/assets/*` for a year (`immutable`), so the origin rarely
  serves them twice.
- Splitting the CSS per area. The shared components use the `air-*` classes on public pages too.
- Lower image quality: it would change how the photos look.
- Dropping `:has()`, `text-wrap` changes, and containing `.twc-cbands`. Each was neutral or unclear.
