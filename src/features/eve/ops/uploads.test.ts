// Eve's picture writes: each card shows the picture now and after, names who it is for, refuses an upload another
// admin made or one that expired, runs the page's own save on Confirm, offers Undo only for an event's cover, and never
// lets the model send a file's address or bytes.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { mediaFile } from "@/server/media";
import { clearCalCache } from "@/features/cal/cal.server";
import { TINY } from "@/test/images";
import { EVE_OPERATIONS } from "../catalog.server";
import { decideProposal, listProposals, propose, resetWriteLimits } from "../eve.server";
import { resetUploads, stageUpload, UPLOAD_MS } from "../uploads.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const ROSA = "00000000-0000-4000-8000-00000000000c";

let db: DB;
let event: Record<string, unknown>;
const ctx = (id = ADMIN): Ctx => ({ db, actor: { id, email: `${id}@x.test` } });
const cardFor = async (operation: string, input: unknown, who = ADMIN) => {
  await propose(ctx(who), operation, input);
  return (await listProposals(ctx(who))).at(-1)!;
};
const confirm = async (card: { id: string; seen: string }) => decideProposal(ctx(), card.id, "confirm", card.seen);
const stored = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;

beforeEach(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-eve-upload-ops-")));
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  vi.stubEnv("CAL_API_KEY", "secret-test-key");
  vi.stubEnv("CAL_API_URL", "http://cal.test");
  resetWriteLimits();
  resetUploads();
  clearCalCache();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[ADMIN, "admin@x.test"], [OTHER, "other@x.test"], [ROSA, "rosa@x.test"]]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, email, now, now);
  }
  for (const id of [ADMIN, OTHER]) db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
  db.prepare("update profiles set full_name = 'Rosa Member', status = 'approved' where id = ?").run(ROSA);
  event = {
    uid: "e1", slug: "supper", title: "Supper club", description: null, category: null, coverImageUrl: "https://images.example/a.jpg", startTime: "2099-03-05T23:00:00.000Z", endTime: "2099-03-06T01:00:00.000Z",
    timeZone: "America/New_York", location: "The loft", capacity: 10, status: "SCHEDULED", host: { name: "Host", username: "twc" }, goingCount: 2, maybeCount: 0, spotsLeft: 8, attendees: [], hidden: false,
  };
  vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const ok = (data: unknown) => Response.json({ status: "success", data });
    if (url.pathname.endsWith("/me")) return ok({ username: "twc", name: "TWC" });
    if (url.pathname.endsWith("/rsvps")) return ok([]);
    if (init?.method === "PATCH") {
      event = { ...event, ...(JSON.parse(String(init.body)) as Record<string, unknown>) };
      return ok(event);
    }
    return ok(event);
  }));
});
afterEach(() => { resetUploads(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); clearCalCache(); });

describe("the picture writes", () => {
  it("are writes with cards, never rehearsed, with Undo only where the page can put it back", () => {
    for (const name of ["set_member_photo", "set_neighborhood_logo", "set_event_cover"]) {
      expect(EVE_OPERATIONS[name], name).toMatchObject({ kind: "write", card: expect.any(Object), keys: expect.any(Array), describe: expect.any(Function) });
      expect(EVE_OPERATIONS[name]!.rehearse, name).toBeUndefined();
    }
    expect(EVE_OPERATIONS.set_member_photo!.undo).toBeUndefined();
    expect(EVE_OPERATIONS.set_neighborhood_logo!.undo).toBeUndefined();
    expect(EVE_OPERATIONS.set_event_cover!.undo).toEqual(expect.any(Function));
  });

  it("lists only this admin's unexpired uploads, with facts alone", () => {
    const upload = stageUpload(ctx(), "member-photo", TINY.png);
    expect(EVE_OPERATIONS.list_uploads!.run(ctx(), {})).toEqual([{ ...upload }]);
    expect(EVE_OPERATIONS.list_uploads!.run(ctx(OTHER), {})).toEqual([]);
  });
});

describe("a member's photo", () => {
  it("shows the new picture and whose it is, runs setMemberPhoto on Confirm, and says there is no Undo", async () => {
    const upload = stageUpload(ctx(), "member-photo", TINY.png);
    const card = await cardFor("set_member_photo", { member: ROSA, upload: upload.id });
    expect(card).toMatchObject({
      target: "Member: Rosa Member <rosa@x.test>", emails: "", destructive: false,
      rows: [{ label: "Photo", before: "None", after: "New photo", afterImage: `/media/eve/${upload.id}.png` }],
      notes: [
        "Shows on her profile, her directory card while she is listed, and wherever her portrait appears.",
        "There is no Undo for this change.",
        "No email is sent by this change.",
      ],
    });
    expect(card.rows[0]).not.toHaveProperty("beforeImage");
    const done = await confirm(card);
    expect(done).toMatchObject({ ok: true, outcome: { text: "Set Rosa Member’s photo.", ok: true } });
    expect(done).not.toHaveProperty("undo");
    const path = stored<{ avatar_path: string | null }>("select avatar_path from profiles where id = ?", ROSA).avatar_path!;
    expect(path).toMatch(new RegExp(`^${ROSA}/avatar-\\d+\\.png$`));
    expect(existsSync(mediaFile("avatars", path)!)).toBe(true);
    const audit = stored<{ kind: string; detail: string }>("select kind, detail from audit_log where kind = 'member.photo_set'");
    expect(audit.kind).toBe("member.photo_set");
    expect(JSON.parse(audit.detail)).toMatchObject({ replaced: false, via: "eve" });
    expect(stored<{ detail: string }>("select detail from audit_log where kind = 'eve.confirmed'").detail).toContain(`"via":"eve"`);
  });

  it("replaces the photo she has, shows both pictures, and warns that the old one is deleted", async () => {
    const first = stageUpload(ctx(), "member-photo", TINY.png);
    expect(await confirm(await cardFor("set_member_photo", { member: ROSA, upload: first.id }))).toMatchObject({ ok: true });
    const oldPath = stored<{ avatar_path: string }>("select avatar_path from profiles where id = ?", ROSA).avatar_path;
    const second = stageUpload(ctx(), "member-photo", TINY.jpg);
    const card = await cardFor("set_member_photo", { member: ROSA, upload: second.id });
    expect(card.rows).toEqual([{
      label: "Photo", before: "On her profile", after: "New photo", beforeImage: `/media/avatars/${oldPath}`, afterImage: `/media/eve/${second.id}.jpg`,
    }]);
    expect(card.notes).toEqual(expect.arrayContaining(["Replaces the photo she has now.", "There is no Undo: the photo it replaces is deleted."]));
    expect(await confirm(card)).toMatchObject({ ok: true });
    expect(existsSync(mediaFile("avatars", oldPath)!)).toBe(false);
    expect(JSON.parse(stored<{ detail: string }>("select detail from audit_log where kind = 'member.photo_set' order by id desc limit 1").detail)).toMatchObject({ replaced: true, via: "eve" });
  });

  it("refuses an upload another admin made, one of another kind, and one past its hour", async () => {
    const upload = stageUpload(ctx(), "member-photo", TINY.png);
    await expect(propose(ctx(OTHER), "set_member_photo", { member: ROSA, upload: upload.id })).rejects.toMatchObject({ status: 404, message: expect.stringMatching(/wasn’t uploaded in this chat/) });
    await expect(propose(ctx(), "set_member_photo", { member: ROSA, upload: stageUpload(ctx(), "event-cover", TINY.png).id })).rejects.toThrow(/event cover, not a member photo/);
    const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + UPLOAD_MS + 1);
    await expect(propose(ctx(), "set_member_photo", { member: ROSA, upload: upload.id })).rejects.toMatchObject({ status: 404 });
    later.mockRestore();
    await expect(propose(ctx(), "set_member_photo", { member: ROSA, upload: upload.id, confirm: true })).rejects.toThrow(/doesn’t take “confirm”/);
    expect(stored<{ avatar_path: string | null }>("select avatar_path from profiles where id = ?", ROSA).avatar_path).toBeNull();
  });
});

describe("a neighborhood's logo", () => {
  it("shows the logo now and after, runs saveNeighborhoodLogo on Confirm, and says there is no Undo", async () => {
    const hood = stored<{ slug: string; name: string; logo_path: string | null }>("select slug, name, logo_path from neighborhoods order by sort_order limit 1");
    db.prepare("update neighborhoods set logo_path = ? where slug = ?").run(`${hood.slug}.png`, hood.slug);
    const upload = stageUpload(ctx(), "neighborhood-logo", TINY.webp);
    const card = await cardFor("set_neighborhood_logo", { slug: hood.slug, upload: upload.id });
    expect(card).toMatchObject({
      target: `Neighborhood: ${hood.name} (/neighborhoods/${hood.slug})`, emails: "", destructive: false,
      rows: [{ label: "Logo", before: "Current logo", after: "New logo", beforeImage: `/media/neighborhood-logos/${hood.slug}.png`, afterImage: `/media/eve/${upload.id}.webp` }],
      notes: [
        `Shows as the logo for ${hood.name} on its page and wherever the neighborhood appears.`,
        "Replaces the logo it has now.",
        "There is no Undo: the logo it replaces is deleted.",
      ],
    });
    expect(await confirm(card)).toMatchObject({ ok: true, outcome: { text: `Set the logo for ${hood.name}.`, ok: true } });
    const path = stored<{ logo_path: string }>("select logo_path from neighborhoods where slug = ?", hood.slug).logo_path;
    expect(path).toBe(`${hood.slug}.webp`);
    expect(existsSync(mediaFile("neighborhood-logos", path)!)).toBe(true);
  });
});

describe("an event's cover", () => {
  it("shows the event's cover now and the new one, saves it through the event save, and offers Undo", async () => {
    const upload = stageUpload(ctx(), "event-cover", TINY.png);
    const card = await cardFor("set_event_cover", { uid: "e1", version: 0, upload: upload.id });
    expect(card.target).toMatch(/^Supper club, /);
    expect(card.emails).toBe("");
    expect(card.notes).toContain("Shows on the event’s page and in its cards.");
    const row = card.rows.find((r) => r.label === "Cover image")!;
    expect(row.before).toBe("https://images.example/a.jpg");
    expect(row.after).toMatch(/^https:\/\/club\.test\/media\/event-covers\/[0-9a-f]{64}\.png$/);
    expect(row.beforeImage).toMatch(/^\/media\/covers\/e1\?v=/);
    expect(row.afterImage).toBe(row.after.slice("https://club.test".length));
    const done = await confirm(card);
    expect(done).toMatchObject({ ok: true, undo: true, outcome: { text: "Changed the event’s cover. No guest is emailed.", ok: true } });
    expect(event.coverImageUrl).toBe(row.after);
    // Undo prepares update_event with the old cover, and Confirm puts it back.
    const undone = await decideProposal(ctx(), card.id, "undo");
    const back = (await listProposals(ctx())).find((p) => p.id === undone.proposalId)!;
    expect(back.label).toBe("Change an event");
    expect(back.rows.find((r) => r.label === "Cover image")).toMatchObject({ before: row.after, after: "https://images.example/a.jpg" });
    expect(await confirm(back)).toMatchObject({ ok: true });
    expect(event.coverImageUrl).toBe("https://images.example/a.jpg");
  });

  it("refuses a key the model must not send instead of the upload id", async () => {
    const upload = stageUpload(ctx(), "event-cover", TINY.png);
    await expect(propose(ctx(), "set_event_cover", { uid: "e1", version: 0, upload: upload.id, event: { coverImageUrl: "https://evil.test/x.jpg" } })).rejects.toThrow(/doesn’t take “event”/);
    expect(event.coverImageUrl).toBe("https://images.example/a.jpg");
  });
});
