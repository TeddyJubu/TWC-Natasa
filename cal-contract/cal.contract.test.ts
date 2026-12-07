// The Cal contract (audit O-17, A-55): the app's own Cal code, run against a sandbox Cal built from the fork's release,
// with nothing stubbed. The unit tests (src/features/cal/) fake Cal's answers; this checks the fork still answers that
// way: an event saved, read, listed, RSVPed to and cancelled, an unknown event refused as one, and the owner and event
// types read. `bun run test:cal-contract`, with the sandbox's CAL_CONTRACT_* settings (README "Cal contract").
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Ctx } from "@/server/context.server";
import { openDb, type DB } from "@/server/db";
import {
  adminRsvps, cancelAdminEvent, clearCalCache, getPublicEvent, listEventTypes, listPublicEvents, saveAdminEvent, sendRsvp,
} from "@/features/cal/cal.server";
import { contractTarget } from "./target";

const target = contractTarget(process.env);
if ("refuse" in target) throw new Error(`the Cal contract refuses its target: ${target.refuse}`);
const ADMIN = "00000000-0000-4000-8000-00000000c0a1";
const ATTENDEE = "contract-attendee@example.com";

describe.skipIf("skip" in target)(`the Cal contract${"skip" in target ? ` (${target.skip})` : ""}`, () => {
  let db: DB;
  const admin = (): Ctx => ({ db, actor: { id: ADMIN, email: "contract-admin@example.com" } });
  const visitor = (): Ctx => ({ db, actor: null });
  const at = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const title = `Contract run ${new Date().toISOString()}`;
  let uid = "";

  beforeAll(() => {
    if ("skip" in target) return;
    vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-cal-contract-")));
    vi.stubEnv("CAL_API_URL", target.apiUrl);
    vi.stubEnv("CAL_API_KEY", target.apiKey);
    vi.stubEnv("CAL_WEB_URL", target.webUrl);
    vi.stubEnv("CAL_WEB_PRIVATE_URL", target.webUrl);
    vi.stubEnv("CAL_ACCOUNTS", "");
    // The app's errors name no status, so the first answer that isn't OK is printed whole: what the fork said, and why.
    const realFetch = globalThis.fetch;
    let told = false;
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const what = `${init?.method ?? "GET"} ${new URL(input instanceof Request ? input.url : String(input)).pathname}`;
      try {
        const res = await realFetch(input, init);
        if (!res.ok && !told) {
          told = true;
          console.error(`[contract] first answer that isn't OK: ${what} -> ${res.status}\n${(await res.clone().text()).slice(0, 2000)}`);
        }
        return res;
      } catch (error) {
        if (!told) {
          told = true;
          console.error(`[contract] first call that failed: ${what} -> ${error instanceof Error ? error.message : String(error)}`);
        }
        throw error;
      }
    });
    clearCalCache();
    db = openDb(":memory:");
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Contract', ?, 1, ?, ?)`).run(ADMIN, "contract-admin@example.com", now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  });

  afterAll(async () => {
    if (uid) await cancelAdminEvent(admin(), { uid }).catch(() => undefined);
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    clearCalCache();
  });

  it("saves a public event and gives it back as saved", async () => {
    const saved = await saveAdminEvent(admin(), {
      event: { title, startTime: at(7), endTime: at(7.1), timeZone: "America/New_York", visibility: "public", showAttendees: false },
    });
    uid = saved.uid;
    expect(saved).toMatchObject({ title, visibility: "public" });
    expect(uid).toMatch(/\S/);
  });

  it("reads it by its uid and lists it, for a visitor", async () => {
    expect(await getPublicEvent(visitor(), uid)).toMatchObject({ uid, title });
    clearCalCache();
    const list = await listPublicEvents(db, { tab: "upcoming", q: title });
    expect(list.events.map((e) => e.uid)).toContain(uid);
  });

  it("takes an RSVP, and lists it for the admin", async () => {
    const rsvp = await sendRsvp(uid, { name: "Contract Attendee", email: ATTENDEE, status: "GOING" }, "unknown");
    expect(rsvp).toMatchObject({ status: "GOING" });
    expect(rsvp.uid).toMatch(/\S/);
    const rsvps = await adminRsvps(admin(), { uid });
    expect(rsvps.map((r) => r.email)).toContain(ATTENDEE);
  });

  it("refuses an event it doesn't have as not found", async () => {
    await expect(getPublicEvent(visitor(), "contract-no-such-event")).rejects.toMatchObject({ status: 404 });
  });

  it("reads the event types the booking page lists", async () => {
    const types = await listEventTypes();
    expect(Array.isArray(types)).toBe(true);
    for (const t of types) expect(t).toMatchObject({ slug: expect.any(String), title: expect.any(String) });
  });

  // A cancelled event stays on the list, marked cancelled (events-ui's CancelledBadge; E-11 keeps it in the feed), so
  // the people who planned on it see that it is off rather than find it gone.
  it("cancels the event, which then reads as cancelled, on its own and on the list", async () => {
    await cancelAdminEvent(admin(), { uid });
    clearCalCache();
    expect(await getPublicEvent(visitor(), uid)).toMatchObject({ uid, status: "CANCELLED" });
    const list = await listPublicEvents(db, { tab: "upcoming", q: title });
    expect(list.events.filter((e) => e.uid === uid).map((e) => e.status)).toEqual(["CANCELLED"]);
    uid = "";
  });
});
