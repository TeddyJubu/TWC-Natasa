# Event visibility (part 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each event is Link only, Members only or Public, and the server keeps members-only events from everyone who isn't an approved member or admin.

**Architecture:** A small SQLite table holds the members-only event uids; a members-only event is also `hidden` in Cal, so either lock alone keeps it off public lists. Every read in `cal.server.ts` takes the database (and the caller, where it matters). Public pages never change by viewer; `/calendar`, `/feed`, `/account` and the event's own page add internal events for members.

**Tech Stack:** TanStack Start, React, `node:sqlite`, Vitest, Cal API through `@teddyjubu/cal-agent-tools`. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-01-event-visibility-calendars-design.md`, Phase 1. Parts 2 and 3 get their own plans.

## Global Constraints

- Payment is out of scope: no prices, tickets or dues.
- Every approved member sees every members-only event (owner's decision). No split by constellation or tier.
- A visitor learns nothing about a members-only event; a members-only address answers exactly like an unknown one.
- No test contacts the real Cal and no test sends mail. Use the existing stubbed `fetch`.
- SQL is parameterised and names its columns. Never edit an applied migration.
- The word people read is "events". The "who can see it" choice uses `SelectControl`.
- Run the suite under Node 22: `fnm exec --using 22 npx vitest run …` (the VPS runs Node 22).
- Work in a worktree from `origin/main`. Each commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Someone clears "hidden" inside Cal: the event must stay members-only on our site. (Task 1)
2. A guest has the RSVP form open when the event becomes members-only: the post must be refused and nothing sent to Cal. (Task 1)
3. Cal fails while an event moves between Members only and Public: it must end up restricted, never public. (Task 2)
4. A member's approval is withdrawn: the next read of a members-only event, its cover or the members' list must be refused. (Tasks 1 and 3)
5. An admin picks Members only on a second connected business: refuse with a sentence, because members couldn't RSVP to it. (Task 2)

Also pinned: signing out on a shared computer drops internal events from the browser's memory. (Task 3)

## Files

- Create `db/migrations/0023_event_settings.sql`: the table.
- Create `src/features/cal/event-settings.server.ts`: read and write the table, nothing else.
- Modify `src/features/cal/cal.server.ts`: enforcement, save order, `listMemberEvents`.
- Modify `src/features/cal/types.ts`: `EventVisibility`; `fns.ts`, `queries.ts`: the members' list.
- Modify `src/features/cal/admin-ui.tsx`, `src/features/eve/catalog.server.ts`: the admin's choice.
- Modify `src/server/covers.ts`, `src/routes/media/$.ts`, `src/routes/sitemap[.]xml.ts`, `src/features/events/fns.ts`: pass the caller or database.
- Modify `src/routes/_authenticated/calendar.tsx`, `src/features/cal/events-ui.tsx`, `src/app/layout/StatusPages.tsx`: what people see.
- Tests beside each. Docs: `AGENTS.md`, `README.md`.

---

### Task 1: Keep members-only events from everyone else

**Files:**
- Create: `db/migrations/0023_event_settings.sql`, `src/features/cal/event-settings.server.ts`
- Modify: `src/features/cal/cal.server.ts`, `src/features/cal/types.ts`, `src/features/cal/fns.ts`, `src/features/events/fns.ts`, `src/server/covers.ts`, `src/routes/media/$.ts`, `src/routes/sitemap[.]xml.ts`
- Test: `src/features/cal/cal.server.test.ts`, `src/server/covers.test.ts`, `src/server/db.test.ts`

**Interfaces:**
- Produces: `membersOnlyUids(db: DB): ReadonlySet<string>`, `setMembersOnly(db: DB, uid: string, on: boolean): void`
- Produces: `listPublicEvents(db: DB, input?: ListInput)`, `listMemberEvents(c: Ctx, input?: ListInput)`, `getPublicEvent(c: Ctx, slugOrUid: string, business?: string)`, `coverSource(c: Ctx, uid: string, business?: string)`, `sitemapEvents(db: DB)`, `publicGatherings(db: DB, from: string)`
- Produces: `filterListed(events: RawEvent[], filter: EventFilter, listed: (e: RawEvent) => boolean)`, replacing `filterPublic`
- Produces: `CalEventDetail = CalEvent & { unlisted: boolean; membersOnly: boolean }`

- [ ] **Step 1: Write the failing tests.** In `cal.server.test.ts`, import `setMembersOnly` from `./event-settings.server` and `listMemberEvents`, `publicGatherings` from `./cal.server`; add after the `eventsApi` helper:

```ts
describe("members-only events (0023)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA, PIA, DEE] = ["a2", "b2", "c2", "d2"].map(id);
  let db: DB;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const COVER = "https://images.example/inner.jpg";
  // `inner` is hidden in Cal as saved; `leaky` is members-only here although someone cleared "hidden" inside Cal.
  const inner = event("inner", { hidden: true, category: "Inner", coverImageUrl: COVER, capacity: 1, spotsLeft: 0, goingCount: 1 });
  const leaky = event("leaky", { hidden: false, category: "Leaky" });
  const shown = event("shown", { category: "Supper" });
  const link = event("link", { hidden: true });
  const outsiders = (): [string, Ctx][] => [["a visitor", as(null)], ["a pending account", as(PIA)], ["a declined account", as(DEE)]];
  const insiders = (): [string, Ctx][] => [["a member", as(BEA)], ["an admin", as(ADMIN)]];

  beforeEach(() => {
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-inner-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA, PIA, DEE]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    }
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    db.prepare("update profiles set status = 'declined' where id = ?").run(DEE);
    for (const uid of ["inner", "leaky"]) setMembersOnly(db, uid, true);
    answer = eventsApi([shown, link, inner, leaky]);
  });

  it("no public read carries one, for anyone, even with hidden cleared in Cal", async () => {
    const list = await listPublicEvents(db, { tab: "all" });
    expect(list.events.map((e) => e.uid)).toEqual(["shown"]);
    expect(list.total).toBe(1);
    expect(list.categories).toEqual(["Supper"]);
    expect((await listPublicEvents(db, { tab: "all", q: "leaky" })).events).toEqual([]);
    expect((await sitemapEvents(db)).map((e) => e.slug)).toEqual(["shown"]);
    expect((await publicGatherings(db, new Date().toISOString())).map((g) => g.id)).toEqual(["shown"]);
  });

  it("its page and cover answer an outsider exactly like an unknown event", async () => {
    const unknown = await getPublicEvent(as(null), "nope").catch((e: Error) => e);
    for (const [who, c] of outsiders()) {
      for (const uid of ["inner", "leaky"]) {
        const refused = await getPublicEvent(c, uid).catch((e: Error) => e);
        expect(refused, who).toMatchObject({ message: (unknown as Error).message, status: 404 });
      }
      expect(await coverSource(c, "inner"), who).toBeNull();
    }
  });

  it("a member or admin opens it, out of search, with a cover no cache may keep", async () => {
    for (const [who, c] of insiders()) {
      expect(await getPublicEvent(c, "inner"), who).toMatchObject({ uid: "inner", unlisted: true, membersOnly: true });
      expect(await coverSource(c, "inner"), who).toEqual({ url: COVER, unlisted: true, membersOnly: true });
    }
    expect(await getPublicEvent(as(BEA), "link")).toMatchObject({ unlisted: true, membersOnly: false });
  });

  it("members' lists add it; link-only events stay out of them", async () => {
    for (const [who, c] of insiders()) {
      expect((await listMemberEvents(c, { tab: "all" })).events.map((e) => e.uid).sort(), who).toEqual(["inner", "leaky", "shown"]);
      expect((await memberGatherings(c)).map((g) => g.id).sort(), who).toEqual(["inner", "leaky", "shown"]);
    }
    for (const [who, c] of outsiders()) await expect(listMemberEvents(c, {}), who).rejects.toThrow(/sign in|members only/i);
  });

  it("a withdrawn approval closes it on the next read", async () => {
    expect((await getPublicEvent(as(BEA), "inner")).uid).toBe("inner");
    db.prepare("update profiles set status = 'declined' where id = ?").run(BEA);
    await expect(getPublicEvent(as(BEA), "inner")).rejects.toMatchObject({ status: 404 });
    expect(await coverSource(as(BEA), "inner")).toBeNull();
    await expect(listMemberEvents(as(BEA), {})).rejects.toThrow(/members only/i);
  });

  it("the visitors' RSVP and waitlist posts are refused before Cal hears of them", async () => {
    const post = (path: string, body: unknown) => {
      const text = JSON.stringify(body);
      return new Request(`http://app.test/api/gatherings/inner/${path}`, {
        method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": "198.51.100.231" },
      });
    };
    expect((await rsvpRequest(post("rsvp", { name: "Guest", email: "g@x.test", status: "GOING" }), "inner", db)).status).toBe(404);
    expect((await waitlistRequest(db, post("waitlist", { name: "Guest", email: "g@x.test" }), "inner")).status).toBe(404);
    expect(calls).toEqual([]);
    expect(db.prepare("select count(*) as n from event_waitlist").get()).toEqual({ n: 0 });
  });

  it("going back to public reopens it; setting it twice changes nothing", async () => {
    setMembersOnly(db, "leaky", true);
    setMembersOnly(db, "leaky", false);
    expect((await listPublicEvents(db, { tab: "all" })).events.map((e) => e.uid).sort()).toEqual(["leaky", "shown"]);
  });
});
```

In `covers.test.ts`, after the "unlisted event's cover" test:

```ts
  it("a members-only event's cover is never stored by any cache", async () => {
    const url = fresh();
    const res = await serve(url, async () => TINY.jpg, async () => ({ url, unlisted: true, membersOnly: true }));
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex");
  });
```

In `db.test.ts`: both `toBe(22)` become `toBe(23)`; add `writeFileSync(join(dir, "0023_event_settings.sql"), "this would fail if it ran again");` after the 0022 line; `0023_bad.sql` becomes `0024_bad.sql`, `/0023_bad\.sql/` becomes `/0024_bad\.sql/` and `/0023/` becomes `/0024/`.

- [ ] **Step 2: Run them.** `fnm exec --using 22 npx vitest run src/features/cal/cal.server.test.ts src/server/covers.test.ts src/server/db.test.ts`. Expected: FAIL, `./event-settings.server` not found.

- [ ] **Step 3: The table and its module.**

`db/migrations/0023_event_settings.sql`:

```sql
-- What we keep about a Cal event that Cal has no field for, by its uid. members_only = 1: only approved members and
-- admins may reach it (also hidden in Cal). No row means no such rule.
create table event_settings (
  event_uid text primary key check (length(event_uid) between 1 and 64),
  members_only integer not null default 0 check (members_only in (0, 1)),
  created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
```

`src/features/cal/event-settings.server.ts`:

```ts
// Server-only: what we keep about a Cal event that Cal has no field for (event_settings, 0023).
import type { DB } from "@/server/db";

/** Every members-only event's uid, in one read: lists check against it instead of asking once per event. */
export const membersOnlyUids = (db: DB): ReadonlySet<string> =>
  new Set((db.prepare("select event_uid from event_settings where members_only = 1").all() as { event_uid: string }[]).map((r) => r.event_uid));

export function setMembersOnly(db: DB, uid: string, on: boolean): void {
  db.prepare(
    `insert into event_settings (event_uid, members_only) values (?, ?)
     on conflict (event_uid) do update set members_only = excluded.members_only, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, on ? 1 : 0);
}
```

- [ ] **Step 4: Enforce it in `cal.server.ts`.** Import `isAdmin, isMember` with the guards, and `membersOnlyUids, setMembersOnly`. Replace `filterPublic` with:

```ts
/** Who a list is for. Link-only events are in neither: they are reachable only by their direct link. */
const publicly = (inner: ReadonlySet<string>) => (e: RawEvent) => e.hidden !== true && !inner.has(e.uid);
const forMembers = (inner: ReadonlySet<string>) => (e: RawEvent) => e.hidden !== true || inner.has(e.uid);
const isInsider = ({ db, actor }: Ctx) => isMember(db, actor?.id) || isAdmin(db, actor?.id);

export function filterListed(events: RawEvent[], { tab = "upcoming", category, month, q, now = Date.now() }: EventFilter, listed: (e: RawEvent) => boolean): RawEvent[] {
  const direction = tab === "past" ? -1 : 1;
  return events
    .filter(listed)
    .filter((e) => tab === "all" || (tab === "past") === isPast(e, now))
    .filter((e) => !category || e.category === category)
    .filter((e) => !q?.trim() || matches(e, q.trim()))
    .filter((e) => !month || monthKey(e.startTime, e.timeZone) === month)
    .sort((a, b) => direction * (Date.parse(a.startTime) - Date.parse(b.startTime)));
}
```

Replace `listPublicEvents`, `getPublicEvent`, `coverSource`, `sitemapEvents`:

```ts
async function listed(input: ListInput, show: (e: RawEvent) => boolean): Promise<EventList> {
  const acc = account(input.business);
  const [events, host] = await Promise.all([allEvents(acc), me(acc).catch(() => null)]);
  const { now: _clock, ...filters } = input;
  const shown = filterListed(events, filters, show);
  const skip = clamp(input.skip, 0, 100_000);
  const take = clamp(input.take, 24, PAGE) || 24;
  return {
    events: shown.slice(skip, skip + take).map((e) => toPublicEvent(e, acc.name)),
    total: shown.length,
    categories: categoriesOf(events.filter(show)),
    host: host?.name ?? events.find(show)?.host?.name ?? null,
  };
}
/** The public list: the same for everyone, members included. */
export const listPublicEvents = async (db: DB, input: ListInput = {}): Promise<EventList> => listed(input, publicly(membersOnlyUids(db)));
/** Public and members-only events, for /calendar. */
export async function listMemberEvents({ db, actor }: Ctx, input: ListInput = {}): Promise<EventList> {
  requireMember(db, actor);
  return listed(input, forMembers(membersOnlyUids(db)));
}

/**
 * One event by slug or uid. A hidden one is reachable this way, marked `unlisted` for `noindex`; a members-only one
 * only by a member or admin, and for anyone else exactly like an event that doesn't exist.
 */
export async function getPublicEvent(c: Ctx, slugOrUid: string, business?: string): Promise<CalEventDetail> {
  const acc = account(business);
  const event = (await allEvents(acc)).find((e) => e.slug === slugOrUid || e.uid === slugOrUid);
  const membersOnly = !!event && membersOnlyUids(c.db).has(event.uid);
  if (!event || (membersOnly && !isInsider(c))) throw notFound("That event");
  return { ...toPublicEvent(event, acc.name), unlisted: membersOnly || event.hidden === true, membersOnly };
}

/** The cover behind `/media/covers/<uid>`: the same reach as the event page, by uid only. */
export async function coverSource(c: Ctx, uid: string, business?: string): Promise<{ url: string; unlisted: boolean; membersOnly: boolean } | null> {
  const event = (await allEvents(account(business))).find((e) => e.uid === uid);
  const membersOnly = membersOnlyUids(c.db).has(uid);
  if (!event?.coverImageUrl || (membersOnly && !isInsider(c))) return null;
  return { url: event.coverImageUrl, unlisted: membersOnly || event.hidden === true, membersOnly };
}

/** Listed events for the sitemap: never a hidden or members-only one. An unreachable calendar simply adds nothing. */
export async function sitemapEvents(db: DB): Promise<{ slug: string; updated: string }[]> {
  try {
    return (await allEvents(account())).filter(publicly(membersOnlyUids(db))).filter((e) => e.status === "SCHEDULED").map((e) => ({ slug: e.slug, updated: e.startTime }));
  } catch {
    return [];
  }
}
```

The cards:

```ts
const upcomingListed = async (acc: Account, from: string, show: (e: RawEvent) => boolean) =>
  filterListed(await allEvents(acc), { tab: "upcoming", now: Date.parse(from) || Date.now() }, show)
    .filter((e) => e.status === "SCHEDULED" && Date.parse(e.startTime) >= (Date.parse(from) || 0));

export async function publicGatherings(db: DB, from: string): Promise<GatheringRow[]> {
  return (await upcomingListed(account(), from, publicly(membersOnlyUids(db)))).map(toGathering);
}
export async function memberGatherings({ db, actor }: Ctx, from?: string): Promise<GatheringRow[]> {
  requireMember(db, actor);
  return (await upcomingListed(account(), from ?? new Date().toISOString(), forMembers(membersOnlyUids(db)))).map(toGathering);
}
```

In `plansOf`: `(await upcomingListed(acc, new Date().toISOString(), forMembers(membersOnlyUids(db)))).slice(0, 20)`.

Add above `rsvpRequest`, and call `openToVisitors(db, uid)` in `rsvpRequest` and `waitlistRequest` right after the rate-limit line. `rsvpRequest`'s `db` becomes required (`db: DB`), and its two `if (db …)` checks lose `db`:

```ts
/** The visitors' routes know no caller, so a members-only event isn't there for them; members answer as themselves. */
function openToVisitors(db: DB, uid: string) {
  if (membersOnlyUids(db).has(uidOf(uid))) throw notFound("That event");
}
```

- [ ] **Step 5: Pass the caller.** `types.ts`:

```ts
/** A detail page's event; `unlisted` puts `noindex` on the page, `membersOnly` marks an internal event. */
export type CalEventDetail = CalEvent & { unlisted: boolean; membersOnly: boolean };
```

`cal/fns.ts`: `serve((c) => m.listPublicEvents(c.db, { … }))` with the same fields, and `serve((c) => m.getPublicEvent(c, String(data.slug).slice(0, 120), data.business))`. `events/fns.ts`: `serve((c) => m.publicGatherings(c.db, data.from))`. `sitemap[.]xml.ts`: `await sitemapEvents(getDb())`. `media/$.ts` covers branch:

```ts
          const [{ getDb }, { actorFrom }, { serveCover }, { coverSource }] = await Promise.all([
            import("@/server/db"), import("@/server/context.server"), import("@/server/covers"), import("@/features/cal/cal.server"),
          ]);
          const c = { db: getDb(), actor: await actorFrom(request.headers) };
          return serveCover(url, request.headers, (uid, business) => coverSource(c, uid, business));
```

`covers.ts`: `CoverSource` resolves `{ url: string; unlisted: boolean; membersOnly?: boolean } | null`, and:

```ts
      "Cache-Control": cover.membersOnly ? "private, no-store" : open ? "public, max-age=60" : "private, max-age=3600",
```

- [ ] **Step 6: Update the existing tests for the new signatures.** In `cal.server.test.ts` add at module level `const plain: Ctx = { db: openDb(":memory:"), actor: null };`. Existing calls become `listPublicEvents(plain.db, …)`, `getPublicEvent(plain, …)`, `coverSource(plain, …)`, `sitemapEvents(plain.db)`. The `filterPublic` line becomes `expect(filterListed([event("x", { hidden: true })], { tab: "all" }, (e) => e.hidden !== true)).toEqual([]);`. The two `coverSource` expectations gain `membersOnly: false`. In `event-route.test.tsx`, `detail()` gains `membersOnly: false`.

- [ ] **Step 7: Run.** `fnm exec --using 22 npx vitest run src/features/cal src/server/covers.test.ts src/server/db.test.ts src/app/event-route.test.tsx && npm run typecheck`. Expected: PASS.

- [ ] **Step 8: Commit.** `git commit -am "Members-only events: only members and admins reach them, on every read, cover and RSVP (0023)"` (after `git add` of the two new files).

---

### Task 2: The admin's choice: Link only, Members only, Public

**Files:**
- Modify: `src/features/cal/types.ts`, `src/features/cal/cal.server.ts` (`toAdminEvent`, `adminEvents`, `adminEvent`, `saveAdminEvent`), `src/features/cal/admin-ui.tsx`, `src/features/eve/catalog.server.ts`
- Test: `src/features/cal/cal.server.test.ts`, `src/features/cal/admin-editor.test.tsx`, `src/features/cal/covers-ui.test.tsx`

**Interfaces:**
- Consumes: `membersOnlyUids`, `setMembersOnly` (Task 1)
- Produces: `EventVisibility = "link" | "members" | "public"`, `EVENT_VISIBILITIES`, `AdminCalEvent.visibility` and `EventInput.visibility`, both replacing `hidden`

- [ ] **Step 1: Write the failing tests.** Inside the Task 1 `describe`:

```ts
  describe("saving who can see it", () => {
    const body = (visibility: string) => ({
      title: "Inner circle", startTime: future(2), endTime: future(3), timeZone: "America/New_York", visibility, showAttendees: false,
    });
    const marked = (uid: string) => ({ ...(db.prepare("select members_only from event_settings where event_uid = ?").get(uid) ?? { members_only: 0 }) });
    let hiddenInCal: boolean | undefined;
    let patchStatus = 200;
    beforeEach(() => {
      hiddenInCal = undefined;
      patchStatus = 200;
      answer = (c) => {
        if (c.method === "PATCH" && patchStatus !== 200) return new Response("down", { status: patchStatus });
        if (c.method !== "GET") hiddenInCal = (c.body as { hidden?: boolean }).hidden;
        const uid = /community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh";
        return ok(event(uid, { hidden: hiddenInCal ?? uid !== "shown" }));
      };
    });

    it.each([["link", true, 0], ["members", true, 1], ["public", false, 0]] as const)("a new %s event", async (visibility, hidden, members_only) => {
      const saved = await saveAdminEvent(as(ADMIN), { event: body(visibility) });
      expect(saved.visibility).toBe(visibility);
      expect(hiddenInCal).toBe(hidden);
      expect(marked("fresh")).toEqual({ members_only });
      expect(calls.every((c) => !c.body || !("visibility" in (c.body as object)))).toBe(true);
    });
    it("closes here first when an event becomes members-only, even if Cal then fails", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "shown", event: body("members") })).rejects.toMatchObject({ status: 503 });
      expect(marked("shown")).toEqual({ members_only: 1 });
    });
    it("stays members-only when Cal fails on the way to public", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "inner", event: body("public") })).rejects.toMatchObject({ status: 503 });
      expect(marked("inner")).toEqual({ members_only: 1 });
    });
    it("opens it once Cal has it public", async () => {
      expect((await saveAdminEvent(as(ADMIN), { uid: "inner", event: body("public") })).visibility).toBe("public");
      expect(marked("inner")).toEqual({ members_only: 0 });
    });
    it("needs one of the three, so an old form can't open an internal event by leaving it out", async () => {
      await expect(saveAdminEvent(as(ADMIN), { uid: "inner", event: { ...body("public"), visibility: undefined, hidden: false } })).rejects.toThrow(/who can see it/i);
      expect(calls).toEqual([]);
      expect(marked("inner")).toEqual({ members_only: 1 });
    });
    it("refuses members-only on another connected business", async () => {
      vi.stubEnv("CAL_ACCOUNTS", JSON.stringify({ Club: { apiKey: "k1", baseUrl: "http://cal.test" }, Shop: { apiKey: "k2", baseUrl: "http://cal.test" } }));
      vi.stubEnv("CAL_DEFAULT_ACCOUNT", "Club");
      await expect(saveAdminEvent(as(ADMIN), { business: "Shop", event: body("members") })).rejects.toThrow(/club.s own calendar/i);
      expect(calls.filter((c) => c.method !== "GET")).toEqual([]);
    });
    it("tells the admin which it is", async () => {
      answer = eventsApi([shown, link, inner, leaky]);
      const rows = (await adminEvents(as(ADMIN), {})).events;
      expect(Object.fromEntries(rows.map((e) => [e.uid, e.visibility]))).toEqual({ shown: "public", link: "link", inner: "members", leaky: "members" });
    });
  });
```

Add `adminEvents` to the imports. Before running, confirm the `CAL_ACCOUNTS` entry's field names in `node_modules/@teddyjubu/cal-agent-tools` (the type of `CalAccounts`' entries) and use those in the test.

In `admin-editor.test.tsx`: the fixture's `hidden: false` becomes `visibility: "public"`; `expect(sent().event.hidden).toBe(true)` becomes `expect(sent().event.visibility).toBe("link")`; `hidden: true` in the duplicate's expectation becomes `visibility: "link"`; PublishBar props `hidden: true` become `visibility: "link"`, and its expectation `hidden: false` becomes `visibility: "public"`. Add:

```ts
  it("can go to members only, in one press", async () => {
    save.mockResolvedValue(event);
    renderWithQueries(<PublishBar event={{ ...event, visibility: "link" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish to members only" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event).toMatchObject({ visibility: "members", title: "Coffee Connection" });
  });
  it("an edit keeps a members-only event members-only", async () => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    renderWithQueries(<EventEditorForm event={{ ...event, visibility: "members" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.visibility).toBe("members");
  });
```

In `covers-ui.test.tsx`, the admin fixture's `hidden: false` becomes `visibility: "public"`.

- [ ] **Step 2: Run.** `fnm exec --using 22 npx vitest run src/features/cal`. Expected: FAIL on `visibility`.

- [ ] **Step 3: Types** (`types.ts`):

```ts
/** Who can see an event: anyone with its link (a draft is this too), approved members and admins, or everyone. */
export const EVENT_VISIBILITIES = ["link", "members", "public"] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];
```

`AdminCalEvent` becomes `CalEvent & { visibility: EventVisibility; showAttendees: boolean; waiting?: number }`. In `EventInput`, `hidden: boolean` becomes `visibility: EventVisibility`. In `checkEvent`, before the `errors` return:

```ts
  const visibility = input.visibility as EventVisibility;
  if (!EVENT_VISIBILITIES.includes(visibility)) errors.visibility = "Please choose who can see it.";
```

and in the value, `hidden: input.hidden === true` becomes `visibility`.

- [ ] **Step 4: Server.** `toAdminEvent(e, inner, business)`; every caller passes `membersOnlyUids(db)` (read once in `adminEvents`):

```ts
const toAdminEvent = (e: RawEvent, inner: ReadonlySet<string>, business?: string | null): AdminCalEvent => ({
  ...toPublicEvent(e, business),
  visibility: inner.has(e.uid) ? "members" : e.hidden === true ? "link" : "public",
  showAttendees: e.showAttendees !== false,
});
```

In `saveAdminEvent`, replace from `const body` to the `invalidate(acc)` line:

```ts
  const { visibility, ...fields } = checked(checkEvent(input.event));
  const acc = account(businessOf(input));
  const members = visibility === "members";
  if (members && acc.name !== account().name) throw new CalError("Members-only events work only on the club’s own calendar.", 400, "BAD_REQUEST");
  const body = { ...fields, hidden: visibility !== "public" };
  const uid = input.uid === undefined ? null : uidOf(input.uid);
  const before = uid ? await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}` }) : null;
  // Closing happens here before Cal, opening after it: a failure on the way leaves the event restricted.
  if (uid && members) setMembersOnly(db, uid, true);
  const saved = uid
    ? await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(uid)}`, method: "PATCH", body })
    : await call<RawEvent>(acc, "community-events", { body });
  if (!uid && members) setMembersOnly(db, saved.uid, true);
  if (!members) setMembersOnly(db, saved.uid, false);
  invalidate(acc);
```

The read-back becomes `toAdminEvent(await call<RawEvent>(…), membersOnlyUids(db), acc.name)`.

- [ ] **Step 5: Admin pages** (`admin-ui.tsx`, importing `EVENT_VISIBILITIES` and `type EventVisibility`):

```tsx
const VISIBILITY_LABEL: Record<EventVisibility, string> = { link: "Link only", members: "Members only", public: "Public" };
const VISIBILITY_HINT: Record<EventVisibility, string> = {
  link: "Off the calendar and out of search. Anyone with the link can open it.",
  members: "Approved members see it when signed in. Nobody else can open it, even with the link.",
  public: "On the calendar, for everyone.",
};
```

Table: `{e.visibility !== "public" && <span className="ml-2 align-middle"><Chip>{VISIBILITY_LABEL[e.visibility]}</Chip></span>}`. Editor state: `visibility: (event ? event.visibility : "link") as EventVisibility` instead of `hidden`; `raw` sends `visibility: d.visibility`. The Draft/Unlisted `Toggle` becomes:

```tsx
      <FormField label="Who can see it" hint={VISIBILITY_HINT[d.visibility]} error={errors.visibility}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.visibility} onValueChange={(v) => set("visibility", v as EventVisibility)}>
            {EVENT_VISIBILITIES.map((v) => <option key={v} value={v}>{VISIBILITY_LABEL[v]}</option>)}
          </SelectControl>
        )}
      </FormField>
```

Submit label: `d.visibility === "link" ? "Save draft" : "Create and publish"`. `asInput` sends `visibility: e.visibility`. `PublishBar`: `mutationFn: (visibility: EventVisibility)` using `{ ...asInput(event), visibility }`; hidden unless `event.visibility === "link"`; two buttons, the existing one calling `publish.mutate("public")` and:

```tsx
      <button type="button" className={secondaryButton} disabled={publish.isPending} onClick={() => publish.mutate("members")}>Publish to members only</button>
```

`eve/catalog.server.ts`: in `EVENT`, `hidden: boolean` becomes `visibility: "link" | "members" | "public"`.

- [ ] **Step 6: Run.** `fnm exec --using 22 npx vitest run src/features/cal src/features/eve src/server/policy.test.ts && npm run typecheck`. Expected: PASS. `event-mail.test.ts` uses raw Cal events, whose `hidden` stays; any `checkEvent` input there gains `visibility: "public"`.

- [ ] **Step 7: Commit.** `git commit -am "Events: one choice of who can see it (link only, members only, public), closing before Cal and opening after it"`

---

### Task 3: What members see

**Files:**
- Modify: `src/features/cal/fns.ts`, `src/features/cal/queries.ts`, `src/routes/_authenticated/calendar.tsx`, `src/features/cal/events-ui.tsx` (`EventHero`), `src/routes/events_.$slug.tsx`, `src/app/layout/StatusPages.tsx`, `src/app/auth-events.ts`
- Test: `src/app/auth-events.test.ts`, `src/app/calendar-route.test.tsx`, `src/app/event-route.test.tsx`, `src/app/status-pages.test.tsx`, `src/server/policy.test.ts`

**Interfaces:**
- Consumes: `listMemberEvents(c, input)` (Task 1), `CalEventDetail.membersOnly`
- Produces: `memberCalEventsFn`, `memberEventsQuery(params: EventsParams)`, `useGridEvents(month, filters, initial?, list?)`

- [ ] **Step 1: Write the failing tests.** `policy.test.ts`, with `listMemberEvents` imported:

```ts
  it("only members and admins read the members' calendar", async () => {
    await refusedBeforeCal(() => listMemberEvents(anon(), {}));
    await refusedBeforeCal(() => listMemberEvents(as(C), {}));
    await reachesCal(() => listMemberEvents(as(B), {}));
    await reachesCal(() => listMemberEvents(as(A), {}));
  });
```

`calendar-route.test.tsx`: every seeded `["cal", "events", …]` key becomes `["cal", "member-events", …]`. Add:

```tsx
  it("anyone not yet a member keeps the public calendar", () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined }],
      [["cal", "events", { tab: "all", month: "2026-12", take: 100 }], { events: [event("p1", "Public coffee", "2026-12-05T15:00:00.000Z")], total: 1, categories: [], host: "Host" }],
      [["cal", "member-events", { tab: "all", month: "2026-12", take: 100 }], { events: [event("i1", "Inner circle", "2026-12-06T15:00:00.000Z")], total: 1, categories: [], host: "Host" }],
    ]);
    expect(screen.getAllByRole("link", { name: /Public coffee/ }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Inner circle/ })).toBeNull();
  });
```

`event-route.test.tsx`:

```tsx
  it("marks a members-only event and keeps it out of search", () => {
    vi.stubEnv("VITE_SITE_URL", "https://club.test");
    loaderData = { event: detail({ unlisted: true, membersOnly: true }), viewer: { ...signedOut, signedIn: true, member: true } };
    expect(head(loaderData).meta).toContainEqual({ name: "robots", content: "noindex" });
    expect(head(loaderData).scripts).toEqual([]);
    renderWithQueries(<Page />);
    expect(screen.getByText("Members only")).toBeTruthy();
  });
```

`status-pages.test.tsx`, in `NotFound`:

```tsx
  it("under /events says the same line for every address, so it tells nobody which events exist", () => {
    for (const path of ["/events/inner-circle", "/events/never-existed"]) {
      window.history.replaceState(null, "", path);
      try {
        renderWithQueries(<NotFound />);
        expect(screen.getByRole("link", { name: "log in to see it" }).getAttribute("href")).toBe("/auth");
      } finally {
        window.history.replaceState(null, "", "/");
        cleanup();
      }
    }
    renderWithQueries(<NotFound />);
    expect(screen.queryByRole("link", { name: "log in to see it" })).toBeNull();
  });
```

`auth-events.test.ts` (import `QueryClient` and `handleAuthEvent` if the file doesn't):

```ts
describe("signing out and members-only events", () => {
  it("drops every list and event page that could hold one, and keeps the public list", () => {
    const client = new QueryClient();
    const keys = [["cal", "member-events", {}], ["cal", "event", "inner", null], ["events"], ["rsvps", "u1"]];
    for (const key of keys) client.setQueryData(key, { secret: true });
    client.setQueryData(["cal", "events", {}], { events: [] });
    handleAuthEvent("SIGNED_OUT", client, () => undefined);
    for (const key of keys) expect(client.getQueryData(key), key.join("/")).toBeUndefined();
    expect(client.getQueryData(["cal", "events", {}])).toEqual({ events: [] });
  });
});
```

- [ ] **Step 2: Run.** `fnm exec --using 22 npx vitest run src/app/auth-events.test.ts src/app/calendar-route.test.tsx src/app/event-route.test.tsx src/app/status-pages.test.tsx src/server/policy.test.ts`. Expected: FAIL (the policy test passes already; it pins Task 1).

- [ ] **Step 3: The members' list.** `fns.ts`:

```ts
/** /calendar for members: public and members-only events (requireMember in cal.server.ts). */
export const memberCalEventsFn = createServerFn()
  .validator(pass<ListInput>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await load();
    const { tab, category, month, q, skip, take } = data ?? {};
    return serve((c) => m.listMemberEvents(c, { tab, category, month, q: typeof q === "string" ? q.slice(0, 100) : undefined, skip, take }));
  });
```

`queries.ts` (import `memberCalEventsFn`; `invalidateCal` already covers the `["cal"]` prefix):

```ts
/** The same list with members-only events, for approved members and admins. */
export const memberEventsQuery = (params: EventsParams = {}) =>
  queryOptions({ queryKey: ["cal", "member-events", params], queryFn: () => memberCalEventsFn({ data: params }), staleTime: FRESH, retry: false });
```

`useGridEvents` takes a fourth parameter `list: (p: EventsParams) => ReturnType<typeof calEventsQuery> | ReturnType<typeof memberEventsQuery> = calEventsQuery`, and its queries become:

```ts
  const results = useQueries({ queries: months.map((m) => ({
    queryKey: list({ ...filters, tab: "all", month: m, take: MONTH_LIMIT }).queryKey as readonly unknown[],
    queryFn: () => fetchList(list, { ...filters, tab: "all", month: m, take: MONTH_LIMIT }),
    staleTime: FRESH, initialData: initial?.[m],
  })) });
```

with, above it:

```ts
const fetchList = (list: unknown, params: EventsParams): Promise<EventList> =>
  list === memberEventsQuery ? memberCalEventsFn({ data: params }) : calEventsFn({ data: params });
```

(One plain option object for both lists: two differently keyed `queryOptions` types don't unify inside `useQueries`.)

- [ ] **Step 4: `/calendar`.** Move the `viewer` facts up and choose the list; nothing loads until the viewer is known, so a member never sees the public list flash first:

```ts
  const canRsvp = viewer.data?.member === true || viewer.data?.admin === true;
  const list = canRsvp ? memberEventsQuery : calEventsQuery;
  const known = !viewer.isPending;
  const nextPublic = useQuery({ ...calNextQuery(), enabled: known && !canRsvp && !search.month });
  const nextMember = useQuery({ ...memberEventsQuery({ tab: "upcoming", take: 1 }), enabled: known && canRsvp && !search.month });
  const next = canRsvp ? nextMember : nextPublic;
  const month = search.month ?? (!known || next.isPending ? undefined : openingMonth(monthKey(new Date().toISOString(), "America/New_York"), next.data?.events[0]));
  const { category } = search;
  const cal = useGridEvents(known ? month : undefined, { category }, undefined, list);
```

Delete the later duplicate `const canRsvp`. Replace the file's top comment's "nothing here is members-only data" sentence with: "Approved members and admins also get members-only events (listMemberEvents); anyone else signed in keeps the public list."

- [ ] **Step 5: The event page and 404.** `EventHero({ event, membersOnly })`, with `{membersOnly && <span className="twc-tag">Members only</span>}` beside `EventStatus`; the route passes `membersOnly={event.membersOnly}`. In `StatusPages.tsx`'s `NotFound`:

```tsx
  const underEvents = useLocation().pathname.startsWith("/events/");
```

and as the first child of `StatusPage`:

```tsx
      {/* The same for every address under /events, so it says nothing about any one event. */}
      {underEvents && <p className="text-sm">If this is a members’ event, <a href="/auth" className="twc-inlink">log in to see it</a>.</p>}
```

- [ ] **Step 6: Sign-out.** In `handleAuthEvent`'s `SIGNED_OUT` branch, after the directory line:

```ts
    queryClient.removeQueries({ queryKey: ["cal", "member-events"] });
    queryClient.removeQueries({ queryKey: ["events"] });
    queryClient.removeQueries({ queryKey: ["rsvps"] });
    void queryClient.resetQueries({ queryKey: ["cal", "event"] }); // an event page still open asks again, as a visitor
```

The event page's `useQuery` also takes the loader's event as `initialData`; `invalidateRouter()` reruns that loader, which then answers 404. In `GatheringPage`, use `initialData: viewer.data?.member || viewer.data?.admin || !loaded?.event?.membersOnly ? loaded?.event ?? undefined : undefined`, with `viewer` declared above `query`, so a reset never restores an internal event from the old loader answer.

- [ ] **Step 7: Run.** The Step 2 command, plus `fnm exec --using 22 npx vitest run src/app src/features/cal && npm run typecheck`. Expected: PASS.

- [ ] **Step 8: Commit.** `git commit -am "Members see internal events on /calendar, /feed, /account and the event page; everyone else the public calendar"`

---

### Task 4: Docs, full check, look at it

**Files:** Modify `AGENTS.md` (the Cal paragraph and the `/calendar` sentence), `README.md` (Cal scheduling table)

- [ ] **Step 1: `AGENTS.md`.** After "a hidden event opens only by direct link with `noindex`" add: "A members-only event (`event_settings.members_only`, migration 0023) is also hidden in Cal and reaches only approved members and admins: public lists, the sitemap, covers and the visitors' RSVP routes treat it as missing, and only `listMemberEvents`, `memberGatherings` and the event page add it for members. `saveAdminEvent` closes here before Cal and opens after it, so a failure leaves it restricted. Members only works on the club's own calendar." In the `/calendar` sentence, "the members' view of the public Cal calendar" becomes "the members' calendar (public and members-only events; a signed-in non-member gets the public list)".
- [ ] **Step 2: `README.md`.** The `/events` row: "An event is Link only (opens only by link, with `noindex`), Members only (approved members and admins, signed in) or Public."
- [ ] **Step 3: Full check.** `npm run typecheck && npm run lint && fnm exec --using 22 npx vitest run && npm run build`. Expected: all pass.
- [ ] **Step 4: Look at it.** On a local app with a fake Cal (never the real one), at 1280px and 375px: the editor's choice, both Publish buttons, a members-only event as admin, as member and signed out, and `/calendar` as a member and as a pending account.
- [ ] **Step 5: Commit, push to main, confirm the deploy** (`journalctl -u twc-natasa-deploy`, `/healthz` 200, migration 0023 applied). Create no test event on the real Cal.

## Self-review

- **Spec coverage:** table, three choices and write order (Tasks 1–2); every row of the enforcement table (Task 1); Eve (Task 2); `/calendar`, 404 line and the event page (Task 3); duplicate starts Link only (Task 2, existing test). JSON-LD follows `unlisted`, covered in Task 3.
- **Not here:** RSVP places, Luma, Google sync and feeds (parts 2 and 3).
- **Types:** `visibility` replaces `hidden` everywhere but Cal's own body; `membersOnly` is on `CalEventDetail` and covers only.
