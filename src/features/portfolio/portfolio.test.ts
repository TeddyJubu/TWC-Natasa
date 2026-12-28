// A member's portfolio (0081): whose photos they are, what a photo must come with, how many, who sees them on her page
// (and opens the files), and that a removed one's file goes.
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Ctx } from "@/server/context.server";
import { openDb, type DB } from "@/server/db";
import { mediaFile, serveMedia } from "@/server/media";
import { uploadImageRequest } from "@/features/members/members.server";
import { TINY } from "@/test/images";
import { lexiconProfile } from "@/features/lexicon/lexicon.server";
import { PORTFOLIO_MAX } from "./portfolio";
import { addPortfolioPhoto, memberPortfolio, ownPortfolio, removePortfolioPhoto } from "./portfolio.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [ROSA, LENA, GUEST, PENDING] = [1, 2, 3, 4].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const slug = (who: string) => `m-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(who) as { n: number }).n}`;
const set = (who: string, sql: string) => db.prepare(`update profiles set ${sql} where id = ?`).run(who);

beforeEach(() => {
  vi.stubEnv("DATA_DIR", mkdtempSync(join(tmpdir(), "twc-portfolio-")));
  db = openDb(":memory:");
  for (const who of [ROSA, LENA, GUEST, PENDING]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, '2026-01-01', '2026-01-01')`).run(who, `${who}@x.test`);
    if (who !== PENDING) set(who, "status = 'approved', directory_visible = 1, neighborhood = 'Astoria', tier = 'member'");
  }
  set(GUEST, "tier = 'guest'");
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("portfolio", () => {
  it("keeps her photos in her own folder with what each shows, in the order she added them", () => {
    addPortfolioPhoto(as(ROSA), "  A white kitchen  ", TINY.png);
    const own = addPortfolioPhoto(as(ROSA), "A kitchen island", TINY.jpg);
    expect(own.open).toBe(true);
    expect(own.photos.map((p) => p.alt)).toEqual(["A white kitchen", "A kitchen island"]);
    for (const p of own.photos) expect(p.url).toMatch(new RegExp(`^/media/avatars/${ROSA}/portfolio-[\\w-]+\\.(png|jpg)$`));
    expect(ownPortfolio(as(LENA)).photos).toEqual([]);
  });

  it("keeps one of a photo sent again after a lost answer, and another when the photo or its words changed", () => {
    const again = (alt: string, bytes: Uint8Array) => addPortfolioPhoto(as(ROSA), alt, bytes, "c".repeat(32)).photos.length;
    expect([again("A room", TINY.png), again("A room", TINY.png), again("A hall", TINY.png)]).toEqual([1, 1, 2]);
    expect(readdirSync(join(process.env.DATA_DIR!, "uploads", "avatars", ROSA))).toHaveLength(2);
  });

  it("needs words for what a photo shows and a real image, and leaves no file when it refuses", () => {
    expect(() => addPortfolioPhoto(as(ROSA), " ", TINY.png)).toThrow(/what the photo shows/);
    expect(() => addPortfolioPhoto(as(ROSA), undefined, TINY.png)).toThrow(/Invalid/);
    expect(() => addPortfolioPhoto(as(ROSA), "two\nlines", TINY.png)).toThrow(/Invalid/);
    expect(() => addPortfolioPhoto(as(ROSA), "x".repeat(161), TINY.png)).toThrow(/160 characters/);
    expect(() => addPortfolioPhoto(as(ROSA), "A page", new TextEncoder().encode("<html>"))).toThrow();
    for (let i = 0; i < PORTFOLIO_MAX; i++) addPortfolioPhoto(as(ROSA), `Room ${i}`, TINY.png);
    expect(() => addPortfolioPhoto(as(ROSA), "One more", TINY.png)).toThrow(/Remove one/);
    expect(readdirSync(join(process.env.DATA_DIR!, "uploads", "avatars", ROSA))).toHaveLength(PORTFOLIO_MAX);
  });

  it("is an approved member's with the full profile: no visitor, no applicant, no Guest", () => {
    expect(() => addPortfolioPhoto(as(null), "A room", TINY.png)).toThrow(/sign in/i);
    expect(() => addPortfolioPhoto(as(PENDING), "A room", TINY.png)).toThrow(/Members only/);
    expect(() => addPortfolioPhoto(as(GUEST), "A room", TINY.png)).toThrow(/comes with Member/);
    expect(ownPortfolio(as(GUEST)).open).toBe(false);
  });

  it("removes only her own, and the file with it", () => {
    const { photos: [photo] } = addPortfolioPhoto(as(ROSA), "A room", TINY.png);
    const file = mediaFile("avatars", photo!.url.replace("/media/avatars/", ""))!;
    expect(existsSync(file)).toBe(true);
    expect(() => removePortfolioPhoto(as(LENA), { id: photo!.id })).toThrow(/couldn’t find/);
    expect(existsSync(file)).toBe(true);
    expect(removePortfolioPhoto(as(ROSA), { id: photo!.id }).photos).toEqual([]);
    expect(existsSync(file)).toBe(false);
    expect(() => removePortfolioPhoto(as(ROSA), { id: "1" })).toThrow(/Invalid/);
  });

  it("shows on her page to members who read the directory, only while she is listed, and the files follow", () => {
    const { photos: [photo] } = addPortfolioPhoto(as(ROSA), "A room", TINY.png);
    const opens = (who: string | null) => serveMedia(db, as(who).actor, photo!.url).status;
    expect(memberPortfolio(as(LENA), slug(ROSA))).toEqual({ own: false, photos: [photo] });
    expect(lexiconProfile(as(LENA), slug(ROSA))!.photos).toEqual([photo]); // her page brings them in its one read
    expect(memberPortfolio(as(ROSA), slug(ROSA))).toEqual({ own: true, photos: [photo] });
    expect([opens(LENA), opens(ROSA), opens(null), opens(PENDING)]).toEqual([200, 200, 404, 404]);
    for (const who of [null, PENDING]) expect(memberPortfolio(as(who), slug(ROSA))).toBeNull();
    expect(memberPortfolio(as(GUEST), slug(ROSA))).toEqual({ own: false, photos: [photo] }); // the guest tier reads her own constellation
    set(GUEST, "neighborhood = 'Greenpoint'");
    expect(memberPortfolio(as(GUEST), slug(ROSA))).toBeNull();
    expect(memberPortfolio(as(ROSA), slug(LENA))).toBeNull(); // no photos, no tab
    set(ROSA, "directory_visible = 0");
    expect(memberPortfolio(as(LENA), slug(ROSA))).toBeNull();
    expect(memberPortfolio(as(ROSA), slug(ROSA))?.photos).toHaveLength(1);
    expect(opens(LENA)).toBe(404);
    set(ROSA, "directory_visible = 1, tier = 'guest'"); // a Guest's page is its cover only
    expect(memberPortfolio(as(LENA), slug(ROSA))).toBeNull();
  });

  it("goes through POST /api/images with its words", async () => {
    const form = new FormData();
    form.set("kind", "portfolio");
    form.set("alt", "A room");
    form.set("file", new File([TINY.png], "room.png", { type: "image/png" }));
    const body = new Response(form);
    const bytes = new Uint8Array(await body.arrayBuffer());
    const request = new Request("http://app.test/api/images", { method: "POST", body: bytes, headers: { "content-type": body.headers.get("content-type")!, "content-length": String(bytes.length) } });
    const answer = await uploadImageRequest(as(ROSA), request);
    expect(answer.status).toBe(200);
    expect(((await answer.json()) as { photos: { alt: string }[] }).photos.map((p) => p.alt)).toEqual(["A room"]);
  });
});
