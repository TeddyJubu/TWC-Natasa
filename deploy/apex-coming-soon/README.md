# Apex coming-soon page

The static page served at https://thewomenscollective.club/ until the full site launches. It is not part of the app's
build: nothing in `src/` imports it. With `PIN_COMING_SOON=on` the app's PIN gate also serves the two pages from the
release's own copy of this folder to a visitor without the PIN (`src/server/coming-soon.ts`, the apex move:
`docs/APEX-MOVE.md`), with only their addresses rewritten (their files under `/__soon/`, Log in to `/admin`, Apply to
`/join`), so a change here reaches both.

The server's copy is the site: every file here but this README and `archivo-OFL.txt` is the file of the same name in
`/opt/nbwc/site/`, byte for byte (the two pages and `site.css` as the server has had them since 2026-12-09 at 21:30Z,
when a Log in link was added to both headers on the owner's ask; the rest since 2026-12-06 at 20:55Z, after the owner
opened the three forming constellations to applications), and a change is made on the server first
and copied back here. The nightly drift check (README "Drift check") compares each with its installed copy and emails
when one differs or is missing. `src/app/deploy-scripts.test.ts` checks that every local file the two pages and
`site.css` load is listed in `deploy/installed-files`.

## Files

| File | What |
|------|------|
| `index.html` | The coming-soon page, `/`. Its header has Log in (`https://new.thewomenscollective.club/admin`, an outline pill) before the Join pill |
| `constellations/index.html` | The constellations page, `/constellations/`: the two live and three forming constellations, each with its Apply link to `/join?area=…` on the app; the same Log in link is the last of its header's tools |
| `site.css`, `site.js` | The pages' stylesheet (loaded with `?v=20261209`; its last block keeps the header's Log in and Join on one line on a phone) and script (`?v=20261130`) |
| `sitemap.xml` | The apex site's sitemap |
| `archivo-latin-wdth-normal.woff2` | Archivo variable, latin subset, wght 100–900 and wdth 62–125 (`@fontsource-variable/archivo` 5.3.0) |
| `instrument-serif-latin-400-normal.woff2`, `instrument-serif-latin-400-italic.woff2` | Instrument Serif, latin (the same files as `src/assets/fonts/instrument-serif/`) |
| `ibm-plex-mono-latin-500-normal.woff2`, `ibm-plex-mono-latin-600-normal.woff2` | IBM Plex Mono, latin (the same files as `src/assets/fonts/airmail/`) |
| `fonts-OFL.txt` | The SIL Open Font License for the fonts the site serves |
| `the-womens-collective-club-lockup-ink.webp` | The wordmark lockup (the same file as `docs/design-canvas/logos/twc-club-ink.webp`) |
| `favicon.ico`, `favicon.png`, `apple-touch-icon.png` | The icons (the same files as `public/`) |
| `archivo-OFL.txt` | Archivo's licence, kept with the font here; not installed (`fonts-OFL.txt` is the server's) |

Every file but the last is installed at `/opt/nbwc/site/<its path here>` and listed in `deploy/installed-files`. The
server also holds files neither page loads, which are not tracked: `robots.txt`, `favicon-32.png` and `assets/` (brand
images, a hero video and the retired `form-logic.js`).

## Deploy (VPS)

Since the apex move (`docs/APEX-MOVE.md`) the apex's Caddy block proxies to the app, so the static copy in
`/opt/nbwc/site` is no longer served: it stays on disk, unchanged, for the move's undo (the old block serves it again),
and the drift check keeps comparing it until the pull request that archives the folder retires its lines in
`deploy/installed-files`. The app's PIN gate serves the files in this folder, from the release, with
`PIN_COMING_SOON=on`, so **this folder now leads**: change a page here in a pull request, and the deploy brings it.
Never copy a change made in `/opt/nbwc/site` back over it.
