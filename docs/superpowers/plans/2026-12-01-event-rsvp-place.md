# One RSVP place (part 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each event takes RSVPs in exactly one place: our site, Partiful (a button) or Luma (a button, or its form on our page after a tap).

**Architecture:** Two columns on `event_settings` hold the outside link and the Luma id. `toPublicEvent` is the one place that empties our numbers for such an event, so every page, list and card that already reads `capacity`, `spotsLeft`, `goingCount` or `attendees` stays honest without its own check; the admin's view keeps the real values. One server check refuses every RSVP and waitlist write. The browser gets one shared link and one panel.

**Tech Stack:** TanStack Start, React, `node:sqlite`, Vitest. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-01-event-visibility-calendars-design.md`, Phase 2. Part 3 (calendars) gets its own plan.

## Global Constraints

- Payment is out of scope: no prices, tickets or dues.
- Links: only `https` on `partiful.com`, `luma.com` or `lu.ma` (with or without `www.`), default port, no credentials. Checked on the server.
- Only `evt-[A-Za-z0-9]+` is stored from Luma's embed code. Luma's button script is never used; Partiful is never framed, copied or proxied.
- Nothing from Luma loads before a tap. CSP gains exactly `frame-src https://luma.com`; `script-src` doesn't change.
- Outside links open a new tab with `rel="noopener noreferrer"`.
- The refusal reads "RSVPs for this event are on Partiful." (or Luma). Nothing is moved or deleted when a link is turned on.
- No test contacts the real Cal, Luma or Partiful, and none sends mail. Never create, move or cancel an event on the real Cal.
- SQL is parameterised and names its columns. Never edit an applied migration. The word people read is "events".
- Run the suite under Node 22: `fnm exec --using 22 npx vitest run …`. Each commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. An admin pastes a link from their own Luma email, which carries a personal key (`?tk=`, `?pk=`): only the page address may be stored and shown. (Task 1)
2. Someone has our RSVP form open when the event moves to Partiful: the answer is refused and the panel turns into the button. (Tasks 1 and 3)
3. A saved edit that says nothing about RSVPs (Publish, Eve, an old tab): the outside link stays. (Tasks 1 and 2)
4. An event with a capacity moves to Luma, is edited, and later moves back: its real capacity survives, though visitors never saw it. (Task 1)
5. A members-only event with an outside link: a visitor still gets the same 404, never "RSVPs are on Partiful". (Task 1)

## Files

- Create `db/migrations/0024_event_rsvp_place.sql`: two columns.
- Modify `src/features/cal/types.ts`: the `OutsideRsvp` shape and its checks, shared by browser and server.
- Modify `src/features/cal/event-settings.server.ts`: read and write it.
- Modify `src/features/cal/cal.server.ts`: what leaves, what is refused, what is saved. `event-mail.server.ts`: the moved-event email's wording.
- Modify `src/features/cal/admin-ui.tsx`, `src/features/eve/catalog.server.ts`: the admin's choice.
- Modify `src/features/cal/ui.tsx` (the shared link), `rsvp.tsx` (the panel), `events-ui.tsx`, `src/routes/events_.$slug.tsx`, `src/features/account/GatheringsList.tsx`, `src/routes/_authenticated/feed.tsx`: what people see.
- Modify `src/app/security-headers.ts`: `frame-src`.
- Tests beside each. Docs: `AGENTS.md`, `README.md`, `DESIGN.md`.

---

### Task 1: The server knows where people RSVP

**Files:**
- Create: `db/migrations/0024_event_rsvp_place.sql`
- Modify: `src/features/cal/types.ts`, `src/features/cal/event-settings.server.ts`, `src/features/cal/cal.server.ts`, `src/features/cal/event-mail.server.ts`
- Test: `src/features/cal/cal.server.test.ts`, `src/features/cal/event-mail.test.ts`, `src/server/db.test.ts`

**Interfaces:**
- Produces: `RsvpPlace = "partiful" | "luma"`, `RSVP_PLACES`, `RSVP_PLACE_NAME: Record<RsvpPlace, string>`, `OutsideRsvp = { place: RsvpPlace; url: string; lumaId: string | null }`, `outsideLink(value: string): { place: RsvpPlace; url: string } | null`
- Produces: `CalEvent.rsvp?: OutsideRsvp | null`, `EventInput.rsvp?: OutsideRsvp | null` (left out keeps what is stored; `null` is our site), `RsvpCode` gains `"RSVP_ELSEWHERE"`, `checkEvent` errors keyed `rsvpUrl` and `lumaId`
- Produces: `outsideRsvps(db: DB): ReadonlyMap<string, OutsideRsvp>`, `setOutsideRsvp(db: DB, uid: string, rsvp: OutsideRsvp | null): void`
- Produces: `toPublicEvent(e: RawEvent, business?: string | null, rsvp?: OutsideRsvp | null): CalEvent`, `GatheringRow.rsvp?: OutsideRsvp | null`

- [ ] **Step 1: Write the failing tests.** In `src/server/db.test.ts`, change both `toBe(23)` to `toBe(24)`, add after the `0023_event_settings.sql` line `writeFileSync(join(dir, "0024_event_rsvp_place.sql"), "this would fail if it ran again");`, rename `0024_bad.sql` to `0025_bad.sql`, and change the two matchers to `/0025_bad\.sql/` and `/0025/`. Add inside `describe("database")`:

```ts
  it("keeps only an https RSVP link and a plain Luma id, and no id without a link (0024)", () => {
    const db = openDb(":memory:");
    const put = (url: string | null, luma: string | null) =>
      db.prepare("insert into event_settings (event_uid, rsvp_url, luma_id) values ('e', ?, ?) on conflict (event_uid) do update set rsvp_url = excluded.rsvp_url, luma_id = excluded.luma_id").run(url, luma);
    for (const [url, luma] of [[null, null], ["https://partiful.com/e/a", null], ["https://luma.com/a", "evt-Ab1"]] as const) expect(() => put(url, luma)).not.toThrow();
    for (const [url, luma] of [["javascript:alert(1)", null], ["http://luma.com/a", null], [null, "evt-Ab1"], ["https://luma.com/a", "evt-"], ["https://luma.com/a", "evt-a/b"]] as const) {
      expect(() => put(url, luma), `${url} ${luma}`).toThrow(/CHECK/);
    }
  });
```

In `cal.server.test.ts`, change the settings import to `import { setMembersOnly, setOutsideRsvp } from "./event-settings.server";` and the types import to `import { checkEvent, outsideLink, type OutsideRsvp } from "./types";`. Add at the end of the file:

```ts
describe("RSVPs on Partiful or Luma (0024)", () => {
  const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
  const [ADMIN, BEA] = ["a3", "b3"].map(id);
  const PARTIFUL: OutsideRsvp = { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null };
  const LUMA: OutsideRsvp = { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" };
  const busy = event("busy", { capacity: 5, spotsLeft: 0, goingCount: 5, maybeCount: 2, attendees: ["Rosa Diaz"] });
  let db: DB;
  let patchStatus = 200;
  const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
  const writes = () => calls.filter((c) => c.method !== "GET");
  let ip = 0;
  const post = (path: string, body: unknown) => {
    const text = JSON.stringify(body);
    return new Request(`http://app.test/api/gatherings/busy/${path}`, {
      method: "POST", body: text, headers: { "content-type": "application/json", "content-length": String(text.length), "cf-connecting-ip": `203.0.113.${ip}` },
    });
  };

  beforeEach(() => {
    ip++;
    patchStatus = 200;
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-rsvp-")));
    db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const who of [ADMIN, BEA]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(who, `${who}@x.test`, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(BEA);
    answer = (c) => {
      if (c.method === "PATCH" && patchStatus !== 200) return new Response("down", { status: patchStatus });
      if (c.url.pathname.endsWith("/rsvps")) return ok([{ uid: "r1", name: "Bea", email: `${BEA}@x.test`, status: "GOING", plusOnes: 0, note: null, createdAt: "", updatedAt: "" }]);
      if (c.url.searchParams.has("period") || c.url.pathname.endsWith("/me")) return eventsApi([busy])(c);
      return ok({ ...busy, uid: /community-events\/([\w-]+)/.exec(c.url.pathname)?.[1] ?? "fresh" });
    };
  });

  it.each([
    ["https://partiful.com/e/abc", "partiful", "https://partiful.com/e/abc"],
    ["https://www.partiful.com/e/abc?c=xyz#top", "partiful", "https://www.partiful.com/e/abc"],
    ["https://lu.ma/abc", "luma", "https://lu.ma/abc"],
    ["https://luma.com:443/abc?tk=secret&pk=g-1", "luma", "https://luma.com/abc"],
    ["  HTTPS://LUMA.COM/Abc ", "luma", "https://luma.com/Abc"],
  ])("takes %s as the page's address alone, without a guest's own key", (value, place, url) => {
    expect(outsideLink(value)).toEqual({ place, url });
  });
  it.each([
    "http://luma.com/abc", "https://luma.com", "https://luma.com/", "https://luma.com:8443/abc", "https://me:pw@luma.com/abc", "https://me@luma.com/abc",
    "https://luma.com.evil.test/abc", "https://evil.test/luma.com", "https://luma.com./abc", "https://notluma.com/abc", "https://constructor/abc",
    "javascript:alert(1)//luma.com/a", "//luma.com/abc", "luma.com/abc", "", `https://luma.com/${"a".repeat(500)}`,
  ])("refuses %s", (value) => {
    expect(outsideLink(value)).toBeNull();
  });

  it("the editor's check: the link must be that place's, and only Luma's id is kept from its embed code", () => {
    const check = (rsvp: unknown) => checkEvent({ ...busy, visibility: "public", rsvp });
    const value = (rsvp: unknown) => { const c = check(rsvp); if (!c.ok) throw new Error(JSON.stringify(c.errors)); return c.value; };
    const errors = (rsvp: unknown) => { const c = check(rsvp); return c.ok ? {} : c.errors; };
    expect(value(undefined)).not.toHaveProperty("rsvp");
    expect(value(null).rsvp).toBeNull();
    expect(value({ place: "partiful", url: PARTIFUL.url, lumaId: "evt-Ab12" }).rsvp).toEqual(PARTIFUL);
    expect(value({ place: "luma", url: LUMA.url, lumaId: "" }).rsvp).toEqual({ ...LUMA, lumaId: null });
    for (const lumaId of ["evt-Ab12", `<iframe src="https://luma.com/embed/event/evt-Ab12/simple" width="600"></iframe>`]) {
      expect(value({ place: "luma", url: LUMA.url, lumaId }).rsvp).toEqual(LUMA);
    }
    // What the form sends, checked again on the server, stays the same.
    expect(value(value(LUMA).rsvp).rsvp).toEqual(LUMA);
    expect(errors({ place: "partiful", url: LUMA.url, lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors({ place: "luma", url: "", lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors({ place: "luma", url: LUMA.url, lumaId: "<script>" })).toHaveProperty("lumaId");
    expect(errors({ place: "luma", url: LUMA.url, lumaId: `evt-${"a".repeat(80)}` })).toHaveProperty("lumaId");
    expect(errors({ place: "eventbrite", url: "https://eventbrite.com/e/1", lumaId: null })).toHaveProperty("rsvpUrl");
    expect(errors("partiful")).toHaveProperty("rsvpUrl");
  });

  it("no read for visitors or members carries our numbers or names; the admin's keeps them", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    const empty = { rsvp: PARTIFUL, capacity: null, spotsLeft: null, goingCount: 0, maybeCount: 0, attendees: [] };
    expect((await listPublicEvents(db)).events[0]).toMatchObject(empty);
    expect((await listMemberEvents(as(BEA))).events[0]).toMatchObject(empty);
    expect(await getPublicEvent(as(null), "busy")).toMatchObject(empty);
    expect((await memberGatherings(as(BEA)))[0]).toMatchObject({ full: false, rsvp: PARTIFUL });
    expect((await publicGatherings(db, ""))[0]).toMatchObject({ full: false, rsvp: PARTIFUL });
    const real = { rsvp: PARTIFUL, capacity: 5, goingCount: 5, maybeCount: 2 };
    expect((await adminEvents(as(ADMIN), {})).events[0]).toMatchObject(real);
    expect(await adminEvent(as(ADMIN), { uid: "busy" })).toMatchObject(real);
    expect(await memberPlans(as(BEA))).toEqual([]);
    expect(await memberRsvps(as(BEA))).toEqual([]);
  });

  it("an event without a link is as it was", async () => {
    expect((await listPublicEvents(db)).events[0]).toMatchObject({ rsvp: null, capacity: 5, goingCount: 5, attendees: ["Rosa"] });
    expect(await memberRsvps(as(BEA))).toEqual(["busy"]);
  });

  it("every RSVP and waitlist write is refused, naming the place, and Cal hears nothing", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    const refusal = { code: "RSVP_ELSEWHERE", status: 409, message: "RSVPs for this event are on Partiful." };
    const rsvp = { name: "Guest", email: "g@x.test", status: "GOING" };
    for (const response of [await rsvpRequest(post("rsvp", rsvp), "busy", db), await waitlistRequest(db, post("waitlist", rsvp), "busy")]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: refusal.message, code: refusal.code });
    }
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toMatchObject(refusal);
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", going: false })).rejects.toMatchObject(refusal);
    for (const on of [true, false]) await expect(setMemberWaitlist(as(BEA), { eventId: "busy", on })).rejects.toMatchObject(refusal);
    await expect(addAdminRsvp(as(ADMIN), { uid: "busy", rsvp })).rejects.toMatchObject(refusal);
    expect(calls).toEqual([]);
    setOutsideRsvp(db, "busy", LUMA);
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toThrow("RSVPs for this event are on Luma.");
  });

  it("a members-only event with a link still answers a visitor like an unknown one", async () => {
    setOutsideRsvp(db, "busy", PARTIFUL);
    setMembersOnly(db, "busy", true);
    const rsvp = { name: "Guest", email: "g@x.test", status: "GOING" };
    expect((await rsvpRequest(post("rsvp", rsvp), "busy", db)).status).toBe(404);
    expect((await waitlistRequest(db, post("waitlist", rsvp), "busy")).status).toBe(404);
    expect(await getPublicEvent(as(BEA), "busy")).toMatchObject({ membersOnly: true, rsvp: PARTIFUL });
    await expect(setMemberRsvp(as(BEA), { eventId: "busy", status: "GOING" })).rejects.toMatchObject({ code: "RSVP_ELSEWHERE" });
  });

  describe("saving it", () => {
    const body = (over: object) => ({ ...busy, visibility: "public", ...over });
    const stored = async (uid = "busy") => (await adminEvent(as(ADMIN), { uid })).rsvp;

    it("keeps it here, sends Cal the real capacity and nothing else, and goes back when cleared", async () => {
      const saved = await saveAdminEvent(as(ADMIN), { uid: "busy", event: body({ rsvp: LUMA }) });
      expect(saved).toMatchObject({ rsvp: LUMA, capacity: 5 });
      expect(writes()[0].body).toMatchObject({ capacity: 5 });
      expect(writes()[0].body).not.toHaveProperty("rsvp");
      await saveAdminEvent(as(ADMIN), { uid: "busy", event: body({ rsvp: null }) });
      expect(await stored()).toBeNull();
      expect((await listPublicEvents(db)).events[0]).toMatchObject({ capacity: 5, rsvp: null });
    });
    it("a save that says nothing about it changes nothing, and neither does changing who can see it", async () => {
      setOutsideRsvp(db, "busy", PARTIFUL);
      await saveAdminEvent(as(ADMIN), { uid: "busy", event: body({ title: "New title", visibility: "members" }) });
      expect(await stored()).toEqual(PARTIFUL);
    });
    it("a new event can start with one", async () => {
      expect((await saveAdminEvent(as(ADMIN), { event: body({ rsvp: PARTIFUL }) })).rsvp).toEqual(PARTIFUL);
      expect(await stored("fresh")).toEqual(PARTIFUL);
    });
    it("changes nothing when Cal fails, or when the link is refused", async () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      setOutsideRsvp(db, "busy", PARTIFUL);
      patchStatus = 502;
      await expect(saveAdminEvent(as(ADMIN), { uid: "busy", event: body({ rsvp: LUMA }) })).rejects.toMatchObject({ status: 503 });
      calls = [];
      await expect(saveAdminEvent(as(ADMIN), { uid: "busy", event: body({ rsvp: { ...LUMA, url: "https://evil.test/a" } }) })).rejects.toThrow(/Luma/);
      expect(calls).toEqual([]);
      patchStatus = 200;
      expect(await stored()).toEqual(PARTIFUL);
    });
  });
});
```

In `event-mail.test.ts`, import `setOutsideRsvp` from `./event-settings.server` and add to `describe("a spot opening on a full event")`:

```ts
  it("says nothing once people RSVP elsewhere: nobody can be added from our waitlist", async () => {
    setOutsideRsvp(db, "e1", { place: "luma", url: "https://luma.com/abc", lumaId: null });
    current = stored({ spotsLeft: 1 });
    await saveAdminEvent(ctx(), { uid: "e1", event: input({ capacity: 12 }) });
    expect(alerts()).toHaveLength(0);
  });
```

and to `describe("moving an event")`:

```ts
  it("still emails those who answered here, and sends them to the outside place for a change", async () => {
    setOutsideRsvp(db, "e1", { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null });
    const result = await saveAdminEvent(ctx(), { uid: "e1", event: input({ startTime: future(3), endTime: future(3.1) }) });
    await settled();
    expect(result.notified).toBe(3);
    const text = send.mock.calls[0][0].text as string;
    expect(text).toContain("RSVPs for this event are now on Partiful: https://partiful.com/e/abc");
    expect(text).not.toContain("change it on the event page");
  });
```

- [ ] **Step 2: Run them and see them fail**

Run: `fnm exec --using 22 npx vitest run src/server/db.test.ts src/features/cal/cal.server.test.ts src/features/cal/event-mail.test.ts`
Expected: FAIL (`setOutsideRsvp` and `outsideLink` are not exported; `user_version` is 23).

- [ ] **Step 3: The migration.** `db/migrations/0024_event_rsvp_place.sql`:

```sql
-- Where people RSVP when it isn't here: a Partiful or Luma page, and Luma's event id for its form on our page.
-- No link means our own RSVP. The hosts are checked in the code (outsideLink), which is also what reads it back.
alter table event_settings add column rsvp_url text
  check (rsvp_url is null or (rsvp_url like 'https://%' and length(rsvp_url) <= 500));
alter table event_settings add column luma_id text
  check (luma_id is null or (rsvp_url is not null and luma_id glob 'evt-?*' and substr(luma_id, 5) not glob '*[^A-Za-z0-9]*' and length(luma_id) <= 64));
```

- [ ] **Step 4: The shape and its checks.** In `types.ts`, add after `EventVisibility`:

```ts
/** Where people RSVP when it isn't on our site. */
export const RSVP_PLACES = ["partiful", "luma"] as const;
export type RsvpPlace = (typeof RSVP_PLACES)[number];
export const RSVP_PLACE_NAME: Record<RsvpPlace, string> = { partiful: "Partiful", luma: "Luma" };
/** `lumaId` (`evt-…`) is Luma's own event id: with it, its form can open on our page. */
export type OutsideRsvp = { place: RsvpPlace; url: string; lumaId: string | null };
const RSVP_HOSTS = new Map<string, RsvpPlace>([
  ["partiful.com", "partiful"], ["www.partiful.com", "partiful"],
  ["luma.com", "luma"], ["www.luma.com", "luma"], ["lu.ma", "luma"], ["www.lu.ma", "luma"],
]);

/**
 * A Partiful or Luma event page, as its address alone: a link copied from someone's own invitation carries their
 * guest key in the query, so the query and hash are dropped. Null for anything else.
 */
export function outsideLink(value: string): { place: RsvpPlace; url: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    return null;
  }
  const { protocol, hostname, port, username, password, origin, pathname } = parsed;
  const place = RSVP_HOSTS.get(hostname);
  const url = origin + pathname;
  if (!place || protocol !== "https:" || port || username || password || pathname === "/" || url.length > 500) return null;
  return { place, url };
}
```

In `CalEvent`, add at the end: `/** Set when people RSVP elsewhere; our counts and names are then left out. */ rsvp?: OutsideRsvp | null;`. Add `"RSVP_ELSEWHERE"` to `RsvpCode`. Add before `EventInput`:

```ts
function checkOutsideRsvp(raw: unknown): CheckResult<OutsideRsvp | null> {
  if (raw === null) return { ok: true, value: null };
  const input = record(raw) ?? {};
  const place = input.place as RsvpPlace;
  if (!RSVP_PLACES.includes(place)) return fail({ rsvpUrl: "Please choose where people RSVP." });
  const link = outsideLink(text(input.url));
  if (link?.place !== place) return fail({ rsvpUrl: `Paste the event’s https:// link from ${RSVP_PLACE_NAME[place]}.` });
  const embed = place === "luma" ? text(input.lumaId) : "";
  const lumaId = /\bevt-[A-Za-z0-9]+/.exec(embed)?.[0] ?? null;
  if ((embed && !lumaId) || (lumaId && lumaId.length > 64)) return fail({ lumaId: "Paste Luma’s embed code, or its event ID (it starts with evt-)." });
  return { ok: true, value: { place, url: link.url, lumaId } };
}
```

`EventInput` gains `/** Left out keeps what is stored; null is our own RSVP. */ rsvp?: OutsideRsvp | null;`. In `checkEvent`, before the `Object.keys(errors).length` line:

```ts
  const rsvp = input.rsvp === undefined ? undefined : checkOutsideRsvp(input.rsvp);
  if (rsvp && !rsvp.ok) Object.assign(errors, rsvp.errors);
```

and in its returned `value`, after `showAttendees`: `...(rsvp?.ok ? { rsvp: rsvp.value } : {}),`.

- [ ] **Step 5: Read and write it.** In `event-settings.server.ts`, import `{ outsideLink, type OutsideRsvp } from "./types"` and add:

```ts
/** Where each event with an outside RSVP takes it, in one read. A stored link is checked again before it can be shown. */
export const outsideRsvps = (db: DB): ReadonlyMap<string, OutsideRsvp> => {
  const rows = db.prepare("select event_uid, rsvp_url, luma_id from event_settings where rsvp_url is not null").all() as { event_uid: string; rsvp_url: string; luma_id: string | null }[];
  return new Map(rows.flatMap((r) => {
    const link = outsideLink(r.rsvp_url);
    return link ? [[r.event_uid, { ...link, lumaId: link.place === "luma" ? r.luma_id : null }] as const] : [];
  }));
};

/** null puts RSVPs back on our site. */
export function setOutsideRsvp(db: DB, uid: string, rsvp: OutsideRsvp | null): void {
  db.prepare(
    `insert into event_settings (event_uid, rsvp_url, luma_id) values (?, ?, ?)
     on conflict (event_uid) do update set rsvp_url = excluded.rsvp_url, luma_id = excluded.luma_id, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(uid, rsvp?.url ?? null, rsvp?.lumaId ?? null);
}
```

- [ ] **Step 6: What leaves.** In `cal.server.ts`, import `outsideRsvps, setOutsideRsvp` and `RSVP_PLACE_NAME, type OutsideRsvp`. Replace `toPublicEvent` and `toAdminEvent`:

```ts
/**
 * The public view of an event, field by field. Attendees are first names, and only when the owner shows them.
 * `coverImageUrl` stays the real address (the admin form saves it back to Cal); pages show `coverSrc`, our own copy.
 * With `rsvp` (people answer on Partiful or Luma) our counts, places and names would be wrong, so none of them leave.
 */
export function toPublicEvent(e: RawEvent, business?: string | null, rsvp: OutsideRsvp | null = null): CalEvent {
  const ours = rsvp === null;
  return {
    uid: e.uid, slug: e.slug, title: e.title, description: e.description ?? null, category: e.category ?? null,
    coverImageUrl: e.coverImageUrl ?? null, coverSrc: coverPath(e.uid, e.coverImageUrl, business), startTime: e.startTime, endTime: e.endTime, timeZone: e.timeZone, location: e.location ?? null,
    capacity: ours ? e.capacity ?? null : null, status: e.status, host: { name: e.host?.name ?? null, username: e.host?.username ?? null },
    goingCount: ours ? e.goingCount ?? 0 : 0, maybeCount: ours ? e.maybeCount ?? 0 : 0, spotsLeft: ours ? e.spotsLeft ?? null : null,
    attendees: !ours || e.showAttendees === false ? [] : (e.attendees ?? []).map((name) => String(name).trim().split(/\s+/)[0]).filter(Boolean),
    rsvp,
  };
}
/** The admin's view keeps the real numbers, whoever takes the RSVPs: the form saves the capacity back to Cal. */
const toAdminEvent = (db: DB, business?: string | null) => {
  const inner = membersOnlyUids(db);
  const outside = outsideRsvps(db);
  return (e: RawEvent): AdminCalEvent => ({
    ...toPublicEvent(e, business),
    rsvp: outside.get(e.uid) ?? null,
    visibility: inner.has(e.uid) ? "members" : e.hidden === true ? "link" : "public",
    showAttendees: e.showAttendees !== false,
  });
};
```

Callers of `toAdminEvent`: `adminEvents` uses `const view = toAdminEvent(db, acc.name);` in place of `const inner = …` and maps `{ ...view(e), waiting: … }`; `adminEvent` returns `{ ...toAdminEvent(db, acc.name)(event), waiting: … }`; in `saveAdminEvent`, `const after = toAdminEvent(db, acc.name)(await call<RawEvent>(acc, "community-events", { path: `/${encodeURIComponent(saved.uid)}` }));`.

`listFor`: after `const show = …` add `const outside = outsideRsvps(db);` and map `toPublicEvent(e, acc.name, outside.get(e.uid))`. `getPublicEvent`: `toPublicEvent(event, acc.name, outsideRsvps(c.db).get(event.uid))`.

`GatheringRow` gains `rsvp?: OutsideRsvp | null`. `toGathering` takes the links, read after Cal answered:

```ts
const toGathering = (outside: ReadonlyMap<string, OutsideRsvp>) => (e: RawEvent): GatheringRow => {
  const rsvp = outside.get(e.uid) ?? null;
  return {
    id: e.uid, slug: e.slug, full: !rsvp && e.capacity != null && e.spotsLeft != null && e.spotsLeft <= 0, title: e.title, description: e.description ?? "", location: e.location ?? "",
    // ponytail: a Cal event's category doubles as its neighborhood; add a real field if the two ever need to differ.
    neighborhood: e.category ?? "", starts_at: e.startTime, kind: "gathering", rsvp,
  };
};
export async function publicGatherings(db: DB, from: string): Promise<GatheringRow[]> {
  const events = await upcomingFor(db, account(), from, publicly);
  return events.map(toGathering(outsideRsvps(db)));
}
export async function memberGatherings({ db, actor }: Ctx, from?: string): Promise<GatheringRow[]> {
  requireMember(db, actor);
  const events = await upcomingFor(db, account(), from ?? new Date().toISOString(), forMembers);
  return events.map(toGathering(outsideRsvps(db)));
}
```

`plansOf`: an answer given here before the event moved says nothing now, so drop those events before the 20:

```ts
  const upcoming = await upcomingFor(db, acc, new Date().toISOString(), forMembers);
  const outside = outsideRsvps(db);
  const events = upcoming.filter((e) => !outside.has(e.uid)).slice(0, 20);
```

- [ ] **Step 7: What is refused.** Add above `memberEventRsvp`:

```ts
/** An event takes RSVPs in one place: with an outside link, ours are closed to visitors, members and admins alike. */
function takenHere(db: DB, uid: string) {
  const rsvp = outsideRsvps(db).get(uid);
  if (rsvp) throw new CalError(`RSVPs for this event are on ${RSVP_PLACE_NAME[rsvp.place]}.`, 409, "RSVP_ELSEWHERE");
}
```

Call `takenHere(db, uid)` in `setMemberRsvp` (after `const uid`), `setMemberWaitlist` (after `const uid`), and `addAdminRsvp` (after the RSVP is checked, before `account(…)`). In `openToVisitors`, after the members-only line: `takenHere(db, uidOf(uid));`. In `alertOpenSpot`, change the first check to `if (!waiting || outsideRsvps(db).has(uid)) return;`.

- [ ] **Step 8: Saving.** In `saveAdminEvent`: `const { visibility, rsvp, ...fields } = checked(checkEvent(input.event));`, and after the second `setMembersOnly` line: `if (rsvp !== undefined) setOutsideRsvp(db, saved.uid, rsvp);`.

- [ ] **Step 9: The moved-event email.** In `event-mail.server.ts`, `EventFacts` gains `rsvp?: OutsideRsvp | null` (import `RSVP_PLACE_NAME, type OutsideRsvp` from `./types`). In `changedMail`, replace the `Your answer still stands…` line:

```ts
      + (after.rsvp
        ? `RSVPs for this event are now on ${RSVP_PLACE_NAME[after.rsvp.place]}: ${after.rsvp.url}\n`
        : `Your answer still stands. If you can't make it now, change it on the event page: ${page(after)}\n`)
```

- [ ] **Step 10: Run the tests**

Run: `fnm exec --using 22 npx vitest run src/server src/features/cal && npm run typecheck`
Expected: PASS, no type errors.

- [ ] **Step 11: Commit** `git add -A && git commit -m "An event's RSVPs can be on Partiful or Luma: stored, checked, and ours then closed on the server"`

---

### Task 2: The admin chooses

**Files:**
- Modify: `src/features/cal/admin-ui.tsx`, `src/features/eve/catalog.server.ts`
- Test: `src/features/cal/admin-editor.test.tsx`

**Interfaces:**
- Consumes: `RSVP_PLACES`, `RSVP_PLACE_NAME`, `RsvpPlace`, `OutsideRsvp`, `AdminCalEvent.rsvp` (Task 1)
- Produces: nothing later tasks use.

- [ ] **Step 1: Write the failing tests.** In `admin-editor.test.tsx`, import `AdminEventsTable, CancelEventDialog, RsvpTable, WaitlistCard` too, extend the `./fns` mock with `adminCalRsvpsFn: rsvps, adminCalWaitlistFn: waitlist` (both `vi.fn()` in `vi.hoisted`), extend the router mock with `Link: routerStubs.Link` (from `@/test/dom`, imported inside the mock factory as the other tests do), and add:

```tsx
describe("where people RSVP", () => {
  const luma = { place: "luma" as const, url: "https://luma.com/abc", lumaId: "evt-Ab12" };
  const upcoming = { ...event, startTime: "2099-01-08T14:00:00.000Z", endTime: "2099-01-08T15:30:00.000Z" };
  beforeEach(() => {
    list.mockResolvedValue({ events: [], total: 0, categories: [] });
    save.mockResolvedValue(event);
    rsvps.mockResolvedValue([]);
    waitlist.mockResolvedValue([{ id: 1, name: "Rosa", email: "rosa@x.test", member: false, createdAt: "2026-12-01T00:00:00Z" }]);
  });

  it("is our site unless chosen, and says so on save", async () => {
    renderWithQueries(<EventEditorForm event={event} />);
    expect(screen.queryByLabelText(/RSVP link/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toBeNull();
  });
  it("takes Luma's link and embed code, keeping only the id", async () => {
    renderWithQueries(<EventEditorForm event={event} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "luma");
    fireEvent.change(screen.getByLabelText(/^Luma RSVP link/), { target: { value: "https://lu.ma/abc?tk=mine" } });
    fireEvent.change(screen.getByLabelText(/^Luma embed code/), { target: { value: `<iframe src="https://luma.com/embed/event/evt-Ab12/simple">` } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toEqual({ place: "luma", url: "https://lu.ma/abc", lumaId: "evt-Ab12" });
  });
  it("refuses another place's link beside its field, and sends nothing", async () => {
    renderWithQueries(<EventEditorForm event={event} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "partiful");
    expect(screen.queryByLabelText(/^Luma embed code/)).toBeNull();
    const link = screen.getByLabelText(/^Partiful RSVP link/);
    fireEvent.change(link, { target: { value: "https://luma.com/abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(link.getAttribute("aria-invalid")).toBe("true"));
    expect(save).not.toHaveBeenCalled();
  });
  it("says how many already answered here before it moves, and what it can't do", () => {
    renderWithQueries(<EventEditorForm event={{ ...upcoming, maybeCount: 1, waiting: 2, visibility: "members" }} />);
    chooseValue(screen.getByLabelText(/^Where people RSVP/), "partiful");
    const note = screen.getByText(/already answered here/).textContent;
    expect(note).toMatch(/3 going, 1 maybe and 2 on the waitlist already answered here/);
    expect(note).toMatch(/Nothing is moved or deleted/);
    expect(screen.getByText(/Anyone with the Partiful link can open it there/)).toBeTruthy();
  });
  it("Publish keeps the link; a duplicate starts without one", async () => {
    const { unmount } = renderWithQueries(<PublishBar event={{ ...event, visibility: "link", rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toEqual(luma);
    unmount();
    save.mockClear();
    renderWithQueries(<EventEditorForm template={{ ...event, rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(sent().event.rsvp).toBeNull();
  });
  it("offers nothing the server refuses: no adding an RSVP, no moving up the waitlist", async () => {
    const full = { ...upcoming, rsvp: luma, capacity: 3, spotsLeft: 1, waiting: 1 };
    const { container } = renderWithQueries(<><RsvpTable event={full} /><WaitlistCard event={full} /></>);
    expect(await screen.findByText("Rosa")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add an RSVP" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add as going/ })).toBeNull();
    expect(container.textContent).not.toMatch(/spot is open/i);
    expect(screen.getByText(/People RSVP on Luma/)).toBeTruthy();
  });
  it("the list names the place instead of calling it full", () => {
    renderWithQueries(<AdminEventsTable events={[{ ...upcoming, rsvp: luma, spotsLeft: 0, waiting: 0 }]} caption="Upcoming events" />);
    expect(screen.getByText("RSVP on Luma")).toBeTruthy();
    expect(screen.queryByText("Full")).toBeNull();
  });
  it("cancelling reminds the admin that Luma's guests must be told there", () => {
    renderWithQueries(<CancelEventDialog event={{ ...upcoming, rsvp: luma }} />);
    fireEvent.click(screen.getByRole("button", { name: "Cancel event" }));
    expect(screen.getByText("Guests on Luma must be told there.")).toBeTruthy();
  });
});
```

Add `beforeEach` to the vitest import.

- [ ] **Step 2: Run them and see them fail**

Run: `fnm exec --using 22 npx vitest run src/features/cal/admin-editor.test.tsx`
Expected: FAIL (no "Where people RSVP" field).

- [ ] **Step 3: The editor.** In `admin-ui.tsx`, import `RSVP_PLACES, RSVP_PLACE_NAME, type RsvpPlace` from `./types`. In the form's initial state, after `visibility: …`:

```ts
      // A copy is a new event: its RSVP page elsewhere isn't this one's.
      rsvpPlace: (event?.rsvp?.place ?? "site") as RsvpPlace | "site", rsvpUrl: event?.rsvp?.url ?? "", lumaId: event?.rsvp?.lumaId ?? "",
```

In the save's `onSuccess`, after `invalidateCal`, show what was kept (a pasted link loses its query): `if (event) setD((v) => ({ ...v, rsvpUrl: saved.rsvp?.url ?? "", lumaId: saved.rsvp?.lumaId ?? "" }));`. In `submit`, add to `raw`: `rsvp: d.rsvpPlace === "site" ? null : { place: d.rsvpPlace, url: d.rsvpUrl, lumaId: d.lumaId },`. Widen `text`'s key type with `"rsvpUrl" | "lumaId"`. After the "Who can see it" field:

```tsx
      <FormField label="Where people RSVP" hint={d.rsvpPlace === "site" ? "On the event’s page here." : `The event’s page links there. If the time or place changes, change it on ${RSVP_PLACE_NAME[d.rsvpPlace]} too.`}>
        {(p) => (
          <SelectControl {...p} className={fieldClass} value={d.rsvpPlace} onValueChange={(v) => set("rsvpPlace", v as RsvpPlace | "site")}>
            <option value="site">On this site</option>
            {RSVP_PLACES.map((place) => <option key={place} value={place}>{RSVP_PLACE_NAME[place]}</option>)}
          </SelectControl>
        )}
      </FormField>
      {d.rsvpPlace !== "site" && (
        <>
          {text("rsvpUrl", `${RSVP_PLACE_NAME[d.rsvpPlace]} RSVP link`, "The event’s https:// link.", true)}
          {d.rsvpPlace === "luma" && text("lumaId", "Luma embed code", "Optional. Paste Luma’s embed code or event ID (evt-…) and people can answer without leaving the page.")}
          {d.visibility === "members" && <p className="text-sm">Anyone with the {RSVP_PLACE_NAME[d.rsvpPlace]} link can open it there: it doesn’t know who is a member.</p>}
          {event && !event.rsvp && event.goingCount + event.maybeCount + (event.waiting ?? 0) > 0 && (
            <p role="status" className="border border-ink bg-app-pending px-3 py-2 text-sm text-ink">
              {event.goingCount} going, {event.maybeCount} maybe and {event.waiting ?? 0} on the waitlist already answered here. Nothing is moved or deleted, and they aren’t told: ask them to RSVP on {RSVP_PLACE_NAME[d.rsvpPlace]}.
            </p>
          )}
        </>
      )}
```

In `asInput`, add `rsvp: e.rsvp ?? null,`.

- [ ] **Step 4: The rest of the admin's screens.** In `eventChip`, the Full branch becomes `: !e.rsvp && e.capacity !== null && (e.spotsLeft ?? 1) <= 0`. In `spotForWaitlist`, start with `!e.rsvp && `. In `AdminEventsTable`, after the visibility chip: `{e.rsvp && <span className="ml-2 align-middle"><Chip>RSVP on {RSVP_PLACE_NAME[e.rsvp.place]}</Chip></span>}`. In `CancelEventDialog`, after the first `<p>`: `{event.rsvp && <p>Guests on {RSVP_PLACE_NAME[event.rsvp.place]} must be told there.</p>}`. In `RsvpTable`: `action={event.rsvp ? undefined : <AddRsvpDialog event={event} business={business} />}` and first inside the card `{event.rsvp && <p className="px-4 pt-3 text-sm">People RSVP on {RSVP_PLACE_NAME[event.rsvp.place]}. This list is who answered here before.</p>}`. In `WaitlistCard`, wrap the "Add as going" button in `{!event.rsvp && (…)}`.

- [ ] **Step 5: Eve.** In `catalog.server.ts`, end `EVENT` with `, showAttendees: boolean, rsvp?: null | { place: "partiful" | "luma", url: "https://…", lumaId: "evt-…"|null } (null = on this site; left out = unchanged) }`.

- [ ] **Step 6: Run the tests**

Run: `fnm exec --using 22 npx vitest run src/features/cal src/features/eve && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 7: Commit** `git add -A && git commit -m "Admin: choose where people RSVP (this site, Partiful or Luma)"`

---

### Task 3: What people see

**Files:**
- Modify: `src/features/cal/ui.tsx`, `src/features/cal/rsvp.tsx`, `src/features/cal/events-ui.tsx`, `src/routes/events_.$slug.tsx`, `src/features/account/GatheringsList.tsx`, `src/routes/_authenticated/feed.tsx`, `src/app/security-headers.ts`
- Test: `src/features/cal/rsvp.test.tsx`, `src/app/event-route.test.tsx`, `src/app/account-route.test.tsx`, `src/app/security-headers.test.ts`

**Interfaces:**
- Consumes: `CalEvent.rsvp`, `EventRow.rsvp`, `RSVP_PLACE_NAME`, code `RSVP_ELSEWHERE` (Task 1)
- Produces: `OutsideRsvpLink({ rsvp, title, label, className }: { rsvp: OutsideRsvp; title: string; label?: string; className?: string })` in `ui.tsx`

- [ ] **Step 1: Write the failing tests.** In `security-headers.test.ts`, put `frame-src https://luma.com; ` before `frame-ancestors 'self'` in the full-policy string (after `font-src 'self'; `), and add beside it:

```ts
  it("frames Luma and nothing else, on every page: moving around the site keeps the first page's policy", () => {
    for (const csp of [contentSecurityPolicy(), contentSecurityPolicy({ nonce: "abc" }), contentSecurityPolicy({ inline: true })]) {
      expect(csp.split("; ").filter((d) => d.startsWith("frame-src"))).toEqual(["frame-src https://luma.com"]);
      expect(csp.split("; ").find((d) => d.startsWith("script-src"))).not.toContain("luma");
    }
  });
```

In `rsvp.test.tsx` (import `EventList` from `./events-ui`):

```tsx
describe("an event whose RSVPs are elsewhere", () => {
  const partiful: CalEvent = { ...event, capacity: null, spotsLeft: null, goingCount: 0, rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null } };
  const luma: CalEvent = { ...partiful, rsvp: { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" } };

  it.each([["a visitor", {}], ["a signed-out visitor", { signedIn: false }], ["a member", { member: true, signedIn: true }], ["someone still being checked", { checking: true }]])(
    "%s gets one button, in a new tab, and no form", (_who, props) => {
      const { container } = renderWithQueries(<RsvpPanel event={partiful} {...props} />);
      const link = screen.getByRole("link", { name: /^RSVP on Partiful/ });
      expect(link.getAttribute("href")).toBe("https://partiful.com/e/abc");
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(link.textContent).toMatch(/opens in a new tab/);
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(screen.queryAllByRole("button")).toEqual([]);
      expect(container.querySelector("form, input, iframe, progress")).toBeNull();
      expect(fake.calls).toEqual([]);
    });

  it("loads Luma's form only when asked, named for the event, with Luma itself still a tap away", () => {
    const { container } = renderWithQueries(<RsvpPanel event={luma} member />);
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.innerHTML).not.toContain("luma.com/embed");
    fireEvent.click(screen.getByRole("button", { name: "RSVP here" }));
    const frame = screen.getByTitle("RSVP to Supper club on Luma");
    expect(frame.getAttribute("src")).toBe("https://luma.com/embed/event/evt-Ab12/simple");
    expect(document.activeElement).toBe(frame);
    expect(screen.queryByRole("button", { name: "RSVP here" })).toBeNull();
    expect(screen.getByRole("link", { name: /^Open in Luma/ }).getAttribute("href")).toBe("https://luma.com/abc");
  });

  it("without Luma's id there is only the button", () => {
    renderWithQueries(<RsvpPanel event={{ ...luma, rsvp: { ...luma.rsvp!, lumaId: null } }} />);
    expect(screen.getByRole("link", { name: /^RSVP on Luma/ })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a cancelled or ended one offers no way in", () => {
    for (const over of [{ status: "CANCELLED" as const }, { endTime: future(-1) }]) {
      const { unmount } = renderWithQueries(<RsvpPanel event={{ ...luma, ...over }} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      unmount();
    }
  });

  it("the programme strip names the place, and still opens the event's own page", () => {
    renderWithQueries(<EventList events={[partiful, { ...partiful, uid: "gone", title: "Gone", status: "CANCELLED" }]} />);
    expect(screen.getAllByText("RSVP on Partiful")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Supper club" }).getAttribute("href")).toBe("/events/supper");
  });

  it("a form left open when it moved says where to go and asks for the event again", async () => {
    replies = [refused(409, "RSVP_ELSEWHERE", "RSVPs for this event are on Partiful.")];
    const { queryClient } = renderWithQueries(<RsvpPanel event={event} />);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    fill();
    send();
    expect(await screen.findByText("RSVPs for this event are on Partiful.", { selector: ".twc-notice p" })).toBeTruthy();
    expect(again).toHaveBeenCalledWith({ queryKey: ["cal"] });
  });

  it("a member's refused tap asks for the event again too", async () => {
    fake.results = [new Error("RSVPs for this event are on Partiful."), { status: null, plusOnes: 0, waitlisted: false }];
    const { queryClient } = renderWithQueries(<RsvpPanel event={event} member />, [[["rsvps", "event", "evt1"], { status: null, plusOnes: 0, waitlisted: false }]]);
    const again = vi.spyOn(queryClient, "invalidateQueries");
    fireEvent.click(screen.getByRole("button", { name: "Going" }));
    expect((await screen.findByRole("alert")).textContent).toBe("RSVPs for this event are on Partiful.");
    expect(again).toHaveBeenCalledWith({ queryKey: ["cal"] });
  });
});
```

In `event-route.test.tsx`:

```tsx
  it("says nothing about numbers it doesn't have when RSVPs are elsewhere", () => {
    loaderData = { event: detail({ capacity: null, spotsLeft: null, goingCount: 0, rsvp: { place: "partiful", url: "https://partiful.com/e/abc", lumaId: null } }), viewer: signedOut };
    renderWithQueries(<Page />);
    expect(screen.getByRole("link", { name: /^RSVP on Partiful/ })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\d+ going/);
    expect(within(screen.getByRole("complementary", { name: "Are you coming?" })).queryByRole("link", { name: "Log in" })).toBeNull();
  });
```

In `account-route.test.tsx`, inside the block with `withPlans` and `ev` (line 583 on):

```tsx
    it("an event whose RSVPs are elsewhere leads there, and takes no answer here", () => {
      withPlans([ev("e1", { title: "Supper Club", rsvp: { place: "luma", url: "https://luma.com/abc", lumaId: "evt-Ab12" } })], []);
      const link = screen.getByRole("link", { name: /^RSVP on Luma/ });
      expect(link.getAttribute("href")).toBe("https://luma.com/abc");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
      expect(screen.queryByRole("button", { name: /Save my seat|waitlist/ })).toBeNull();
    });
```

- [ ] **Step 2: Run them and see them fail**

Run: `fnm exec --using 22 npx vitest run src/features/cal/rsvp.test.tsx src/app/event-route.test.tsx src/app/account-route.test.tsx src/app/security-headers.test.ts`
Expected: FAIL (no link, no `frame-src`).

- [ ] **Step 3: The policy.** In `contentSecurityPolicy`, after `"font-src 'self'",`:

```ts
    // Luma's RSVP form on an event page, only after someone taps for it (rsvp.tsx).
    "frame-src https://luma.com",
```

and add ", and Luma's RSVP form in a frame" to the doc comment's list of exceptions.

- [ ] **Step 4: The shared link.** In `ui.tsx`, import `RSVP_PLACE_NAME, type OutsideRsvp` and add:

```tsx
/** The way to an event's RSVP on Partiful or Luma: always a new tab, and the other side isn't told which page it was. */
export function OutsideRsvpLink({ rsvp, title, label, className }: { rsvp: OutsideRsvp; title: string; label?: string; className?: string }) {
  return (
    <a href={rsvp.url} target="_blank" rel="noopener noreferrer" className={className}>
      {label ?? `RSVP on ${RSVP_PLACE_NAME[rsvp.place]}`}<span className="sr-only"> for {title} (opens in a new tab)</span>
    </a>
  );
}
```

- [ ] **Step 5: The panel.** In `rsvp.tsx`, import `OutsideRsvpLink` and `RSVP_PLACE_NAME, type OutsideRsvp`. In `RsvpPanel`, after the `closed ?` branch: `: event.rsvp ? <OutsideRsvpPanel key={event.rsvp.url} title={event.title} rsvp={event.rsvp} />`. Add:

```tsx
/** RSVPs are on Partiful or Luma: one way there. Luma's own form can open here, but nothing of it loads before the tap. */
function OutsideRsvpPanel({ title, rsvp }: { title: string; rsvp: OutsideRsvp }) {
  const [open, setOpen] = React.useState(false);
  const frame = React.useRef<HTMLIFrameElement>(null);
  React.useEffect(() => { if (open) frame.current?.focus(); }, [open]);
  const name = RSVP_PLACE_NAME[rsvp.place];
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">RSVPs for this event are on {name}.</p>
      {rsvp.lumaId && open && (
        <iframe
          ref={frame} title={`RSVP to ${title} on Luma`} src={`https://luma.com/embed/event/${rsvp.lumaId}/simple`}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          className="h-[480px] w-full border border-sb-ink bg-sb-paper"
        />
      )}
      <div className="flex flex-wrap gap-3">
        {rsvp.lumaId && !open && <button type="button" className="twc-btn" onClick={() => setOpen(true)}>RSVP here</button>}
        <OutsideRsvpLink rsvp={rsvp} title={title} label={rsvp.lumaId ? "Open in Luma" : undefined} className={cn("twc-btn", rsvp.lumaId && "twc-btn--outline")} />
      </div>
      {rsvp.lumaId && !open && <p className="text-sm">“RSVP here” loads Luma’s form on this page.</p>}
    </div>
  );
}
```

In `RsvpForm`, both `catch` blocks add `if (failure.code === "RSVP_ELSEWHERE") void invalidateCal(queryClient);` and in `MemberRsvp`, `fail` ends with `void invalidateCal(queryClient); // it may have changed: a full event, or one that moved its RSVPs`.

- [ ] **Step 6: The pages and cards.** `events_.$slug.tsx`: `{!event.rsvp && <AttendanceSummary event={event} />}`. `events-ui.tsx`, in `EventList`'s tags, with `const elsewhere = e.rsvp && e.status === "SCHEDULED" && !isEnded(e) ? e.rsvp : null;` (turn the map callback into a block), add `elsewhere ||` to the condition and `` {elsewhere && <span className="twc-chip twc-chip--ring">{`RSVP on ${RSVP_PLACE_NAME[elsewhere.place]}`}</span>} `` after the status; the strip still opens the event's page, whose one button leads there. `GatheringsList.tsx`, first branch in the answer row: `ev.rsvp ? <OutsideRsvpLink rsvp={ev.rsvp} title={ev.title} className={cn(secondaryButton, "shrink-0")} /> : going ? …`. `feed.tsx`, in `ComingUp` after the "You’re going" chip: `{e.rsvp && <p className="mt-1.5"><OutsideRsvpLink rsvp={e.rsvp} title={e.title} className={cn("air-link", ring)} /></p>}`.

- [ ] **Step 7: Run the tests**

Run: `fnm exec --using 22 npx vitest run src/features src/app && npm run typecheck && npm run lint`
Expected: PASS.

- [ ] **Step 8: Commit** `git add -A && git commit -m "Event pages and cards lead to the one RSVP place; Luma's form opens on a tap"`

---

### Task 4: Docs, a real look, and release

**Files:**
- Modify: `AGENTS.md`, `README.md`, `DESIGN.md`

- [ ] **Step 1: Docs.** `AGENTS.md`, end of the Cal bullet: "An event takes RSVPs in one place (`event_settings.rsvp_url`/`luma_id`, migration 0024): with a Partiful or Luma link (`outsideLink`: https on their hosts only, query and hash dropped, since a pasted invitation carries a guest key), `takenHere` refuses every RSVP and waitlist write, `toPublicEvent` leaves out our counts, places and names, and the admin's view keeps the real ones (the form saves the capacity back). A save that leaves `rsvp` out keeps it." In the security-headers bullet, after the map tiles: "and `frame-src https://luma.com`, for Luma's RSVP form after a tap (`OutsideRsvpPanel`; Luma's script is never used, Partiful is never framed)". `README.md` "Cal scheduling": one paragraph on the three places and where Luma's embed code is found (event page → Embed). `DESIGN.md`: one line on the RSVP panel's outside state (one ink button; with Luma's form, ink "RSVP here" and outline "Open in Luma").
- [ ] **Step 2: Everything.** Run: `npm run typecheck && npm run lint && fnm exec --using 22 npx vitest run && npm run build`. Expected: all pass.
- [ ] **Step 3: A real look,** on a local app with the fake Cal from part 1 (never the real one), at 1280px and 375px, as visitor, member and admin: Partiful event, Luma event with and without an id, members-only with a link, an ordinary event unchanged. Check: no request to luma.com before the tap (network log); after it the frame renders under the enforced CSP with no console refusals; no horizontal scroll; focus lands in the frame; `/account`, `/feed`, `/calendar`, `/events`, `/` show the right thing. Load a real public Luma event page in the frame but submit nothing. If the `sandbox` stops Luma's form from drawing, remove that attribute and say so in the report.
- [ ] **Step 4: One independent review** of the whole branch, fix findings test-first, commit.
- [ ] **Step 5: Release.** Push the verified branch to `main`; on the VPS confirm "deployed <sha>", `/healthz` and `/join` 200 on 172.18.0.1:8788, `user_version` 24, and no row with an `rsvp_url`.

## Not in this plan

Payment; reading guest lists from Partiful or Luma; moving or telling people who already answered here; part 3 (calendars). The site can't check that a Luma embed code belongs to the same event as the link: the admin sees the form on the event's page.
