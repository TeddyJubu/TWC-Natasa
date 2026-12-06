# Apex coming-soon page

The static page served at https://thewomenscollective.club/ until the full site launches. It is not part of the app's
build: nothing in `src/` imports it, and the app never serves it.

The server's copy is the page: `index.html` here is `/opt/nbwc/site/index.html` as the server had it on 2026-12-06,
byte for byte, and a change to the page is made on the server first and copied back here. The nightly drift check
(README "Drift check") compares the two and emails when they differ.

## Files

| File | What | Installed |
|------|------|-----------|
| `index.html` | The page | `/opt/nbwc/site/index.html` |
| `archivo-latin-wdth-normal.woff2` | Archivo variable, latin subset, wght 100–900 and wdth 62–125 (`@fontsource-variable/archivo` 5.3.0) | `/opt/nbwc/site/archivo-latin-wdth-normal.woff2` |
| `archivo-OFL.txt` | Archivo's SIL Open Font License, which goes with the font file here | not installed (the server's `fonts-OFL.txt` covers the fonts it serves) |

Only the two installed apex files are listed in `deploy/installed-files`. The rest of what the page loads lives only on the server,
next to `index.html` in `/opt/nbwc/site/`, and is not in this repository: `site.css`, `site.js`, the Instrument Serif
and IBM Plex Mono fonts with `fonts-OFL.txt`, `the-womens-collective-club-lockup-ink.webp`, the favicons,
`robots.txt`, `sitemap.xml`, `constellations/` and `assets/`.

## Deploy (VPS)

The server's copy leads, so nothing here is installed over it. To change the page, back up the old one on the server
first (`cp /opt/nbwc/site/index.html /opt/nbwc/site/index.html.bak-$(date +%Y%m%d)`), edit it there, then bring it
back into this folder in a pull request. To roll back, copy the `.bak-*` file back.
