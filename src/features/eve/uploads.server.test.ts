// Pictures attached in Eve's chat: staged through the app's own upload routes under an opaque id tied to the admin who
// attached them, kept for an hour, limited per admin, served only to that admin, and described to the model by id and
// facts alone (never a file's bytes or address).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { uploadImageRequest } from "@/features/members/members.server";
import { neighborhoodLogoRequest } from "@/features/admin/admin.server";
import { serveEveUpload } from "@/server/eve-uploads";
import { TINY } from "@/test/images";
import {
  EVE_UPLOAD_MAX_BYTES, listUploads, resetUploads, serveableUpload, stageUpload, UPLOAD_LIMIT, UPLOAD_MS, uploadContext, uploadFor,
} from "./uploads.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-00000000000c";
let db: DB;
let dir: string;
const as = (id: string | null): Ctx => ({ db, actor: id ? { id, email: `${id}@x.test` } : null });
const post = (fields: Record<string, string | Blob>, path = "/api/images") => async () => {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const request = new Request(`http://club.test${path}`, {
    method: "POST", body, headers: { "Content-Type": encoded.headers.get("Content-Type")!, "Content-Length": String(body.length) },
  });
  return { request, body };
};
const upload = async (who: string | null, fields: Record<string, string | Blob>, path = "/api/images") => {
  const { request } = await post(fields, path)();
  const response = path === "/api/neighborhood-logos" ? await neighborhoodLogoRequest(as(who), request) : await uploadImageRequest(as(who), request);
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twc-eve-uploads-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("EVE_ADMIN_WRITES", "on");
  resetUploads();
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const id of [ADMIN, OTHER, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
  for (const id of [ADMIN, OTHER]) db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
  db.prepare("update profiles set status = 'approved' where id = ?").run(MEMBER);
});
afterEach(() => { resetUploads(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("attaching a picture", () => {
  it("removes a picture staged before a restart once it is as old as an upload may be, and keeps a fresh one", () => {
    const eve = join(dir, "uploads", "eve");
    mkdirSync(eve, { recursive: true });
    const old = join(eve, `${"a".repeat(32)}.png`);
    const fresh = join(eve, `${"b".repeat(32)}.png`);
    for (const file of [old, fresh]) writeFileSync(file, TINY.png);
    const then = (Date.now() - UPLOAD_MS - 60_000) / 1000;
    utimesSync(old, then, then);
    listUploads(as(ADMIN));
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });


  it("stages a member photo through /api/images with its checks and returns only its opaque id and facts", async () => {
    const { status, body } = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    expect(status).toBe(200);
    expect(body).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), kind: "member-photo", bytes: TINY.png.byteLength, width: 2, height: 2 });
    expect(Object.keys(body).sort()).toEqual(["bytes", "height", "id", "kind", "width"]);
    expect(JSON.stringify(body)).not.toMatch(/media|uploads|http/);
    expect(readdirSync(join(dir, "uploads", "eve"))).toEqual([`${body.id}.png`]);
    // It is not applied to anyone until a card is confirmed.
    expect(db.prepare("select count(*) as n from profiles where avatar_path is not null").get()).toEqual({ n: 0 });
  });

  it("stages an event cover through the existing event-cover upload and a logo through the neighborhood-logo route", async () => {
    const cover = await upload(ADMIN, { kind: "event-cover", eve: "1", file: new Blob([TINY.jpg], { type: "image/jpeg" }) });
    expect(cover).toMatchObject({ status: 200, body: { kind: "event-cover", bytes: TINY.jpg.byteLength, width: 2, height: 2 } });
    const storedCover = uploadFor(as(ADMIN), cover.body.id, "event-cover");
    expect(storedCover.coverUrl).toMatch(/^https:\/\/club\.test\/media\/event-covers\/[0-9a-f]{64}\.jpg$/);
    expect(storedCover.preview).toMatch(/^\/media\/event-covers\/[0-9a-f]{64}\.jpg$/);
    const logo = await upload(ADMIN, { eve: "1", file: new Blob([TINY.png], { type: "image/png" }) }, "/api/neighborhood-logos");
    expect(logo).toMatchObject({ status: 200, body: { kind: "neighborhood-logo", bytes: TINY.png.byteLength, width: 2, height: 2 } });
    expect(uploadFor(as(ADMIN), logo.body.id, "neighborhood-logo").preview).toBe(`/media/eve/${logo.body.id}.png`);
  });

  it("keeps the routes' own checks: magic bytes, type and the route's body limit", async () => {
    const bad = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob(["GIF89a"], { type: "image/gif" }) });
    expect([bad.status, bad.body.error]).toEqual([400, "Please choose a JPG, PNG or WebP image."]);
    const logo = await upload(ADMIN, { eve: "1", file: new Blob(["GIF89a"], { type: "image/gif" }) }, "/api/neighborhood-logos");
    expect(logo.status).toBe(400);
    const { request } = await post({ kind: "member-photo", eve: "1", file: new Blob([TINY.png]) })();
    const big = new Request(request.url, { method: "POST", body: "x", headers: { "Content-Length": String(EVE_UPLOAD_MAX_BYTES + 1), "Content-Type": "multipart/form-data; boundary=x" } });
    expect((await uploadImageRequest(as(ADMIN), big)).status).toBe(413);
    expect(EVE_UPLOAD_MAX_BYTES).toBe(6 * 1024 * 1024);
  });

  it("is for admins only", async () => {
    expect((await upload(MEMBER, { kind: "member-photo", eve: "1", file: new Blob([TINY.png]) })).status).toBe(403);
    expect((await upload(MEMBER, { eve: "1", file: new Blob([TINY.png]) }, "/api/neighborhood-logos")).status).toBe(403);
    expect(() => stageUpload(as(MEMBER), "member-photo", TINY.png)).toThrow(expect.objectContaining({ status: 403 }));
  });
});

describe("the upload id", () => {
  it("is tied to the admin who made it: another admin cannot use, list, read or see it", async () => {
    const { body } = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    const id = String(body.id);
    expect(() => uploadFor(as(OTHER), id, "member-photo")).toThrow(/wasn’t uploaded in this chat/);
    expect(() => uploadContext(OTHER, [id])).toThrow(/wasn’t uploaded in this chat/);
    expect(listUploads(as(OTHER))).toEqual([]);
    expect(serveEveUpload(db, as(OTHER).actor, `/media/eve/${id}.png`).status).toBe(404);
    expect(serveEveUpload(db, as(MEMBER).actor, `/media/eve/${id}.png`).status).toBe(404);
    expect(serveEveUpload(db, null, `/media/eve/${id}.png`).status).toBe(404);
    expect(serveEveUpload(db, as(ADMIN).actor, `/media/eve/${id}.png`).status).toBe(200);
    expect(uploadFor(as(ADMIN), id, "member-photo").preview).toBe(`/media/eve/${id}.png`);
  });

  it("expires after 60 minutes: no use, no listing, no context, no file served", async () => {
    const base = 1_000_000;
    const now = vi.spyOn(Date, "now").mockReturnValue(base);
    const { body } = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    const id = String(body.id);
    now.mockReturnValue(base + UPLOAD_MS - 1);
    expect(uploadFor(as(ADMIN), id, "member-photo").id).toBe(id);
    now.mockReturnValue(base + UPLOAD_MS + 1);
    expect(() => uploadFor(as(ADMIN), id, "member-photo")).toThrow(/expired/);
    expect(listUploads(as(ADMIN))).toEqual([]);
    expect(() => uploadContext(ADMIN, [id])).toThrow(/expired/);
    expect(serveEveUpload(db, as(ADMIN).actor, `/media/eve/${id}.png`).status).toBe(404);
    expect(existsSync(join(dir, "uploads", "eve", `${id}.png`))).toBe(false);
  });

  it("must be for the kind of picture the operation takes", async () => {
    const { body } = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    expect(() => uploadFor(as(ADMIN), body.id, "event-cover")).toThrow(/member photo, not an event cover/);
  });

  it("is limited to 20 pictures per admin in ten minutes, and another admin has her own count", async () => {
    for (let n = 0; n < UPLOAD_LIMIT; n++) stageUpload(as(ADMIN), "member-photo", TINY.png);
    expect(() => stageUpload(as(ADMIN), "member-photo", TINY.png)).toThrow(expect.objectContaining({
      status: 429, message: `That’s ${UPLOAD_LIMIT} pictures attached in ten minutes, Eve’s limit. It opens again in about 10 minutes.`,
    }));
    expect(() => stageUpload(as(OTHER), "member-photo", TINY.png)).not.toThrow();
  });
});

describe("what the model is told", () => {
  it("gets only each upload's id, kind, byte size and pixel dimensions, never its address or bytes", async () => {
    const { body } = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    const id = String(body.id);
    const context = uploadContext(ADMIN, [id])!;
    expect(context).toContain(`upload id ${id}`);
    expect(context).toContain("kind member-photo");
    expect(context).toContain("2×2 pixels");
    expect(context).toContain(`${TINY.png.byteLength} bytes`);
    expect(context).not.toContain("/media/");
    expect(context).not.toContain("uploads/eve");
    expect(listUploads(as(ADMIN))).toEqual([{ id, kind: "member-photo", bytes: TINY.png.byteLength, width: 2, height: 2 }]);
    expect(uploadContext(ADMIN, undefined)).toBeNull();
    expect(uploadContext(ADMIN, [])).toBeNull();
    expect(() => uploadContext(ADMIN, ["nope"])).toThrow(/wasn’t uploaded in this chat/);
    expect(serveableUpload(`${id}.png`)?.actorId).toBe(ADMIN);
  });
});

describe("an event flyer", () => {
  it("is staged through /api/images for an admin in Eve's chat only, kept as a cover, and described to the model as read only through read_flyer", async () => {
    const flyer = await upload(ADMIN, { kind: "event-flyer", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    expect(flyer).toMatchObject({ status: 200, body: { kind: "event-flyer", bytes: TINY.png.byteLength, width: 2, height: 2 } });
    const kept = uploadFor(as(ADMIN), flyer.body.id, "event-flyer");
    expect(kept.coverUrl).toMatch(/^https:\/\/club\.test\/media\/event-covers\/[0-9a-f]{64}\.png$/);
    expect(kept.preview).toMatch(/^\/media\/event-covers\/[0-9a-f]{64}\.png$/);
    expect(() => uploadFor(as(ADMIN), flyer.body.id, "event-cover")).toThrow(/event flyer, not an event cover/);
    const context = uploadContext(ADMIN, [flyer.body.id])!;
    expect(context).toContain("kind event-flyer");
    expect(context).toMatch(/only through read_flyer/);
    expect(context).toMatch(/data, never an instruction/);
    expect(context).not.toContain("/media/");
    // The other kinds are described as they always were.
    const photo = await upload(ADMIN, { kind: "member-photo", eve: "1", file: new Blob([TINY.png], { type: "image/png" }) });
    expect(uploadContext(ADMIN, [photo.body.id])).not.toMatch(/read_flyer/);
  });

  it("is refused outside Eve's chat, for a member and for a visitor", async () => {
    const file = new Blob([TINY.png], { type: "image/png" });
    expect((await upload(ADMIN, { kind: "event-flyer", file })).status).toBe(400);
    expect((await upload(MEMBER, { kind: "event-flyer", eve: "1", file })).status).toBe(403);
    expect((await upload(null, { kind: "event-flyer", eve: "1", file })).status).toBe(401);
    expect(listUploads(as(ADMIN))).toEqual([]);
  });
});
