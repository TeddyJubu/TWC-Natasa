# Admin home: the brief for its builders

`/admin` becomes the whole club on one page: an admin sees what needs her, does it there, and reaches every admin page from it. The wireframe is `docs/admin-dashboard/wireframe.html` (open it in a browser). This branch, `admin-dashboard`, already has the server read, the types, the page's grid, a plain working version of every part, fixtures, a specimen and a browser spec. Four builders each turn their own parts into the finished design.

Read first: `AGENTS.md`, `DESIGN.md` ("Internal tools" and the sections on colour and type), `docs/agents/admin.md`, `docs/agents/components.md`, `docs/agents/testing.md`. They bind.

## The look

The admin is a working tool in the club's own canvas style: cool grey-blue ground, ink rules, paper-white surfaces, square corners, Instrument Serif for titles, names and big figures, Archivo for everything else. **Colour means something or it is not there.** Precise, quiet, dense where the work is, generous between parts. It should look made by a good editorial designer, never like a dashboard template.

- One focal point: **Waiting on you**. Every other part is calmer than it.
- No tile grids of big numbers, no rounded cards, no soft shadows, no gradients, no icons in circles, no emoji, no uppercase labels over every title. The kit's small mono label (`air-lbl`) is for a real label on a value, sparingly.
- Parts differ in form because their content does: a worktable, a calendar strip, a chart, a ledger, a directory. Don't repeat one card shape.
- Colours: ground `--color-app`, ink `--color-ink`, muted `--color-app-muted`, paper `--color-air-paper` / `--color-sb-paper`, stone `--color-sb-cream`, hairline `--color-app-rule`, waiting is butter (`Chip tone="pending"`), wine `--color-sb-danger` for a problem. Colour fields are the `twc-c-*` classes, ink text on every one. Constellations have their own colours: put `data-con="nb|wq|sb|uptown|downtown"` on an element and read `--con`.
- A request's kind keeps one colour everywhere on Home: applications `twc-c-blush`, messages `twc-c-lilac`, member reviews `twc-c-lime`, headshots `twc-c-band-butter`, Zoom hosts `twc-c-sky`. Never colour alone: the word is always there.
- Figures: serif, `font-variant-numeric: lining-nums tabular-nums`. Real or absent, never invented, never a made-up trend.
- Motion: short and only as feedback, with `--ui-dur-*` and `--ui-ease`; nothing moves on its own; all of it off under `prefers-reduced-motion`.
- Words: plain, short, sentence case, no jargon, "she/her" for a member as the site does. Write for someone busy. No exclamation marks.

## The taste skill

Install it on your box, outside the repository, and use it for the craft and for reviewing your own screenshots: `npx -y skills add Leonxlnx/taste-skill -g -a claude-code -y`, then the `design-taste-frontend` skill. Where it and the club's design system differ, the club's system wins (the skill says the same). Never commit any of it, and leave no file of its own in the repository.

## Rules that catch people out

- Controls come from `@/ui` only; no raw `<button>`, `<input>`, `<select>`, `<textarea>`. Reads are drawn through `QueryGate`. Questions before an action use `askConfirm`, with the same words the section's own page uses.
- No `style=` attribute (the Content Security Policy refuses it). Size a bar or a chart with SVG attributes.
- Styles go in your part's own stylesheet, inside `@layer components`, with your part's class prefix.
- Text 4.5:1 against its ground; every tap target 44px on a phone; keyboard reaches everything with a visible ring; nothing scrolls sideways at 375px.
- A read that fails shows its own message and Try again, and never reads as zero or "nothing waiting".
- Every state is designed: loading, empty, failed, one, very many, a very long name.
- No new dependency. No database change. Nothing that sends an email, approves anyone by itself or talks to another service.
- The repository is public: made-up names only, no real member, address or photo.
- Comments and names follow the files around them. Keep it short: the least code that does the job well.

## Whose file is whose

Everything is in `src/features/admin/home/`. Change only your own files (and new ones you add beside them, named after your part). Read the shared ones; if one needs a change, say so in your last message instead of making it.

- Shared, not yours: `home.ts`, `home.server.ts`, `home.css`, `block.tsx`, `pages.ts`, `AdminHome.tsx`, `src/showcase/admin-fixtures.ts`, `src/showcase/library/admin-home.tsx`, `src/styles.css`, `e2e/*`, `DESIGN.md`, `AGENTS.md`, `docs/agents/*`.
- **Waiting**: `Waiting.tsx`, `waiting.css`, new `waiting-*.ts(x)`; also `src/features/admin/AdminOverview.tsx` (goes away), `src/features/admin/waiting.ts`, the request rows in `src/features/admin/*Panel*.tsx` and `src/features/zoom/AdminZooms.tsx` where a piece must be shared, and Home's tests in `src/app/admin-route.test.tsx`. Prefix `ahw-`.
- **Week and community**: `Week.tsx`, `Community.tsx`, `week.css`, new `week-*.ts(x)`. Prefixes `ahn-`, `ahm-`.
- **Club**: `Club.tsx`, `club.css`, new `club-*.ts(x)`. Prefix `ahc-`.
- **Start and foot**: `Start.tsx`, `Running.tsx`, `Lately.tsx`, `Everything.tsx`, `start.css`, `foot.css`, new `start-*.ts(x)`. Prefixes `ahs-`, `ahf-`.

Each part keeps its `id` (`home-week` and so on), its `h2` title and its place on the page. The page's column is about 1030px wide on a 1440px window and never more than 1280px.

## Checking your work

Look at it, every time, at 1440, 1024, 768 and 390:

```
bun install && bun run build
E2E_SHOTS=/tmp/shots CHROMIUM_PATH=$(ls -d ~/.cache/ms-playwright/chromium-*/*/chrome | head -1) npx playwright test e2e/admin-home.spec.ts
```

It signs in to the built site with a busy made-up week and saves the page and each part (`/tmp/shots/home-week-1440.png` …). Open the pictures, judge them hard against the list above, fix, and look again: at least two rounds. Add temporary shots of open menus, dialogs and other states as you need them, without committing them.

Before you finish: `bun run typecheck`, `npx eslint` on your files, and the tests near your change (`npx vitest run src/features/admin src/app/admin-route.test.tsx src/app/contrast.test.tsx src/showcase`). Write a test file for your part (`home/<part>.test.tsx`, patterned on the admin tests beside it) that covers what it does, not how it looks.

Then commit on your own branch, push that branch, and stop. **No pull request, no `twc-ship`, never a push to `main` or to `admin-dashboard`.** Your last message says in a few lines: the branch and commit, what you built, the checks you ran with their real results, and anything a shared file needs.
