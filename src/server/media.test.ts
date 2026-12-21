import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { rotatedJpeg, sized, TINY, WITH_GPS } from "@/test/images";
import { checkImage, MAX_FEED_IMAGE_EDGE, MAX_IMAGE_EDGE, mediaFile, serveMedia, sniffImage, writeMedia } from "./media";

const { png: PNG, jpg: JPG, webp: WEBP } = TINY;
const OWNER = "00000000-0000-4000-8000-0000000000aa";
let dir: string;
let db: DB;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "twc-media-"));
  vi.stubEnv("DATA_DIR", dir);
  vi.stubEnv("BETTER_AUTH_SECRET", "media-test-secret-media-test-secret"); // the /media route resolves the session
  db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'O', 'o@x.test', 1, ?, ?)`).run(OWNER, now, now);
  // The old public switch is on: it must publish nothing.
  db.prepare("update profiles set status = 'approved', directory_visible = 1, public_profile = 1 where id = ?").run(OWNER);
  writeMedia("avatars", `${OWNER}/avatar-1.png`, JPG); // a JPEG behind a .png name
  writeMedia("neighborhood-logos", "astoria.webp", WEBP);
  writeFileSync(join(dir, "secret.txt"), "top secret");
  mkdirSync(join(dir, "uploads", "avatars", OWNER), { recursive: true });
  writeFileSync(join(dir, "uploads", "avatars", OWNER, "notes.png"), "<script>alert(1)</script>");
});
afterAll(() => vi.unstubAllEnvs());

/** A JPEG's first bytes padded to `size`: as large as an upload may be, and readable as a JPEG by its magic. */
const bigJpeg = (size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set(TINY.jpg);
  for (let i = TINY.jpg.length; i < size; i++) bytes[i] = i % 251;
  return bytes;
};
/** Every chunk a response body hands on, in order. */
async function chunks(response: Response): Promise<Uint8Array[]> {
  const out: Uint8Array[] = [];
  const reader = response.body!.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) out.push(r.value);
  return out;
}
/** The bytes are these: length, then one Buffer comparison. toEqual walks a 5 MB array element by element, seconds on a small host. */
const sameBytes = (got: Uint8Array, want: Uint8Array) =>
  expect({ length: got.length, equal: Buffer.from(got.buffer, got.byteOffset, got.length).equals(want) }).toEqual({ length: want.length, equal: true });
const joined = (parts: Uint8Array[]) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
};

describe("uploads", () => {
  it("are typed by their first bytes only", () => {
    expect([sniffImage(PNG), sniffImage(JPG), sniffImage(WEBP)]).toEqual(["png", "jpg", "webp"]);
    expect(sniffImage(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffImage(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
  });

  it("accept PNG, JPEG and WebP up to 5 MB", () => {
    expect(checkImage(PNG)).toBe("png");
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    expect(() => checkImage(big)).toThrow(/over 5 MB/);
    expect(() => checkImage(new TextEncoder().encode("GIF89a"))).toThrow(/JPG, PNG or WebP/);
  });

  it("refuse an image wider or taller than the edge cap, and one whose size can't be read", () => {
    for (const ext of ["jpg", "png", "webp"] as const) {
      expect(checkImage(sized(MAX_IMAGE_EDGE, 100)[ext])).toBe(ext);
      expect(() => checkImage(sized(MAX_IMAGE_EDGE + 1, 100)[ext]), ext).toThrow(/over 2560 pixels/);
      expect(() => checkImage(sized(100, MAX_IMAGE_EDGE + 1)[ext]), ext).toThrow(/over 2560 pixels/);
    }
    expect(checkImage(sized(4032, 3024).jpg, MAX_FEED_IMAGE_EDGE)).toBe("jpg"); // feed photos may be larger
    expect(() => checkImage(sized(MAX_FEED_IMAGE_EDGE + 1, 10).jpg, MAX_FEED_IMAGE_EDGE)).toThrow(/over 4096 pixels/);
    expect(() => checkImage(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]))).toThrow(/couldn’t be read/);
  });

  it("keep a phone photo's Exif Orientation, so it isn't stored on its side", () => {
    writeMedia("avatars", `${OWNER}/turned.jpg`, rotatedJpeg(6));
    const stored = new Uint8Array(readFileSync(mediaFile("avatars", `${OWNER}/turned.jpg`)!));
    expect(Buffer.from(stored).indexOf(Buffer.from("Exif"))).toBeGreaterThan(0);
    expect(Buffer.from(stored).indexOf(Buffer.from("GPSLatitude"))).toBe(-1);
    expect(stored.length).toBe(TINY.jpg.length + 36);
  });

  it("are stored without their location metadata, and refused when they don't parse", () => {
    writeMedia("avatars", `${OWNER}/gps.jpg`, WITH_GPS.jpg);
    expect(new Uint8Array(readFileSync(mediaFile("avatars", `${OWNER}/gps.jpg`)!))).toEqual(TINY.jpg);
    expect(() => writeMedia("avatars", `${OWNER}/cut.jpg`, TINY.jpg.slice(0, 100))).toThrow(/couldn’t be read/);
    expect(existsSync(mediaFile("avatars", `${OWNER}/cut.jpg`)!)).toBe(false);
  });

  it("only ever resolve to a plain file inside their bucket", () => {
    expect(mediaFile("avatars", `${OWNER}/avatar-1.png`)).toBe(join(dir, "uploads", "avatars", OWNER, "avatar-1.png"));
    for (const name of ["../secret.txt", `${OWNER}/../../secret.txt`, `${OWNER}/.hidden`, "..", `/${OWNER}/a.png`, `${OWNER}\\..\\a.png`, `${OWNER}/a/b.png`]) {
      expect(mediaFile("avatars", name)).toBeNull();
    }
    expect(mediaFile("neighborhood-logos", `${OWNER}/a.png`)).toBeNull();
  });
});

describe("serveMedia", () => {
  const get = (path: string) => serveMedia(db, null, path);
  const own = (path: string, headers?: Headers) => serveMedia(db, { id: OWNER, email: "o@x.test" }, path, headers);

  it("serves a visible file with its sniffed type, nosniff and a cache policy", async () => {
    const res = own(`/media/avatars/${OWNER}/avatar-1.png`);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPG);
    expect(get("/media/neighborhood-logos/astoria.webp").headers.get("Cache-Control")).toBe("public, max-age=60");
  });

  // The directory is members-only (owner decision, 2026-11-24): the old public switch publishes no file.
  it("serves a visitor no member's portrait or logo, public switch or not, and has no public bucket", () => {
    db.prepare("update profiles set catalogue_number = 21, avatar_path = ?, business_logo_url = ? where id = ?")
      .run(`${OWNER}/avatar-1.png`, `${OWNER}/avatar-1.png`, OWNER);
    expect(get(`/media/avatars/${OWNER}/avatar-1.png`).status).toBe(404);
    for (const path of ["/media/public/21/avatar", "/media/public/21/logo", "/media/public/22/avatar"]) expect(get(path).status).toBe(404);
  });

  // Visitors' /directory page (owner's ask, 2026-12-21; 0086): her own yes serves her current portrait to anyone, and only it.
  it("serves a visitor a portrait only for a member who said yes to visitors: that file, revalidated every time, until her no", () => {
    const portrait = `/media/avatars/${OWNER}/avatar-1.png`;
    writeMedia("avatars", `${OWNER}/cover-1.png`, PNG);
    writeMedia("avatars", `${OWNER}/avatar-0.png`, PNG); // an older portrait of hers
    db.prepare("update profiles set cover_path = ? where id = ?").run(`${OWNER}/cover-1.png`, OWNER);
    expect(get(portrait).status).toBe(404); // listed and approved, the old public switch on: no yes, no file
    db.prepare("update profiles set directory_public = 1 where id = ?").run(OWNER);
    const res = get(portrait);
    expect([res.status, res.headers.get("Cache-Control")]).toEqual([200, "private, no-cache"]);
    void res.body?.cancel();
    expect(get(`/media/avatars/${OWNER}/cover-1.png`).status).toBe(404);
    expect(get(`/media/avatars/${OWNER}/avatar-0.png`).status).toBe(404);
    expect(get(`/media/avatars/${OWNER}/notes.png`).status).toBe(404);
    // A revalidation is answered only while the yes stands, so her no is not kept in a browser.
    const tag = get(portrait).headers.get("ETag")!;
    expect(serveMedia(db, null, portrait, new Headers({ "If-None-Match": tag })).status).toBe(304);
    // A member reads it as ever, from the folder's own rule.
    expect(own(portrait).headers.get("Cache-Control")).toBe("private, max-age=3600");
    for (const [set, then] of [["directory_public = 0", "yes"], ["directory_visible = 0", "listing"], ["status = 'pending'", "approval"]] as const) {
      db.prepare("update profiles set directory_public = 1, directory_visible = 1, status = 'approved' where id = ?").run(OWNER);
      expect(get(portrait).status, `with ${then}`).toBe(200);
      db.prepare(`update profiles set ${set} where id = ?`).run(OWNER);
      expect(get(portrait).status, `without ${then}`).toBe(404);
      expect(serveMedia(db, null, portrait, new Headers({ "If-None-Match": tag })).status, `revalidated without ${then}`).toBe(404);
    }
    db.prepare("update profiles set directory_public = 0, directory_visible = 1, status = 'approved' where id = ?").run(OWNER);
    expect(get(portrait).status).toBe(404);
  });

  // SITE-118/167: unlisted folders are indistinguishable from missing (404), never a stand-in.
  it("hides a hidden member's folder from everyone but herself", () => {
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(OWNER);
    expect(get(`/media/avatars/${OWNER}/avatar-1.png`).status).toBe(404);
    expect(own(`/media/avatars/${OWNER}/avatar-1.png`).status).toBe(200);
    db.prepare("update profiles set directory_visible = 1 where id = ?").run(OWNER);
  });

  it("streams a large file in chunks instead of reading it whole, with its length, type and every byte (audit A-85)", async () => {
    const big = bigJpeg(5 * 1024 * 1024);
    writeFileSync(join(dir, "uploads", "neighborhood-logos", "big.jpg"), big);
    const res = get("/media/neighborhood-logos/big.jpg");
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Content-Length"), res.headers.get("X-Content-Type-Options")])
      .toEqual([200, "image/jpeg", String(big.length), "nosniff"]);
    const parts = await chunks(res);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(64 * 1024);
    sameBytes(joined(parts), big);
  });

  it("fails the body, never sends other bytes, when the file changed between its headers and its first read", async () => {
    const file = join(dir, "uploads", "neighborhood-logos", "grows.jpg");
    writeFileSync(file, bigJpeg(100_000));
    const res = get("/media/neighborhood-logos/grows.jpg");
    expect(res.headers.get("Content-Length")).toBe("100000");
    writeFileSync(file, bigJpeg(300_000)); // replaced before the client read a byte
    await expect(chunks(res)).rejects.toThrow(/changed/);
  });

  it("keeps streaming the file it opened when an upload replaces it mid-way (uploads are renamed into place)", async () => {
    const old = bigJpeg(400_000);
    writeFileSync(join(dir, "uploads", "neighborhood-logos", "swap.webp"), old);
    const res = get("/media/neighborhood-logos/swap.webp");
    const reader = res.body!.getReader();
    const first = await reader.read();
    writeMedia("neighborhood-logos", "swap.webp", WEBP);
    const parts = [first.value!];
    for (let r = await reader.read(); !r.done; r = await reader.read()) parts.push(r.value);
    sameBytes(joined(parts), old);
    expect(get("/media/neighborhood-logos/swap.webp").headers.get("Content-Type")).toBe("image/webp");
    expect(readdirSync(join(dir, "uploads", "neighborhood-logos")).filter((n) => n.startsWith("."))).toEqual([]); // no temp file left
  });

  it("sends a weak ETag and Last-Modified, and answers a matching revalidation with a 304", () => {
    const path = `/media/avatars/${OWNER}/avatar-1.png`;
    const first = own(path);
    const etag = first.headers.get("ETag")!;
    const lastModified = first.headers.get("Last-Modified")!;
    expect(etag).toMatch(/^W\/"[0-9a-f]+-[0-9a-f]+-[0-9a-f]+"$/);
    expect(Number.isFinite(Date.parse(lastModified))).toBe(true);
    const again = (h: Record<string, string>) => own(path, new Headers(h));
    const hit = again({ "If-None-Match": `"other", ${etag}` });
    expect([hit.status, hit.headers.get("ETag"), hit.headers.get("Cache-Control")]).toEqual([304, etag, "private, max-age=3600"]);
    expect(hit.body).toBeNull();
    expect(again({ "If-None-Match": etag.slice(2) }).status).toBe(304); // weak comparison
    expect(again({ "If-None-Match": '"stale"' }).status).toBe(200);
    expect(again({ "If-Modified-Since": lastModified }).status).toBe(304);
    expect(again({ "If-Modified-Since": new Date(0).toUTCString() }).status).toBe(200);
    expect(again({ "If-None-Match": '"stale"', "If-Modified-Since": lastModified }).status).toBe(200); // ETag wins
  });

  it("checks visibility before revalidating: a hidden file is a 404 even with its ETag, and a private one stays private", () => {
    const path = `/media/avatars/${OWNER}/avatar-1.png`;
    const etag = own(path).headers.get("ETag")!;
    expect(serveMedia(db, null, path, new Headers({ "If-None-Match": etag })).status).toBe(404);
    const owner = own(path, new Headers({ "If-None-Match": etag }));
    expect([owner.status, owner.headers.get("Cache-Control")]).toEqual([304, "private, max-age=3600"]);
  });

  it("answers a revalidation from the file's stat, without reading its body", () => {
    const path = `/media/avatars/${OWNER}/revalidate.png`;
    writeMedia("avatars", `${OWNER}/revalidate.png`, PNG);
    const file = mediaFile("avatars", `${OWNER}/revalidate.png`)!;
    const when = 1_700_000_000; // a whole second, so restoring it keeps the ETag
    utimesSync(file, when, when);
    const etag = own(path).headers.get("ETag")!;
    writeFileSync(file, new Uint8Array(statSync(file).size)); // same size and inode, no longer an image
    utimesSync(file, when, when);
    expect(own(path, new Headers({ "If-None-Match": etag })).status).toBe(304);
    expect(own(path).status).toBe(404); // a full read still sniffs it
  });

  it("never serves a stored file that isn't an image", () => expect(own(`/media/avatars/${OWNER}/notes.png`).status).toBe(404));

  it.each([
    "/media/avatars/../../secret.txt",
    "/media/avatars/%2e%2e/%2e%2e/secret.txt",
    `/media/avatars/${OWNER}%2f..%2f..%2f..%2fsecret.txt`,
    "/media/neighborhood-logos/..%2f..%2fsecret.txt",
    "/media/neighborhood-logos/..%5c..%5csecret.txt",
    "/media/../../etc/passwd",
    "/media/avatars/%2fetc%2fpasswd",
    "/media/avatars/%E0%A4%A",
    "/media/avatars",
    "/media/avatars/",
    "/media/uploads/avatars",
    "/media/secret.txt",
  ])("refuses path traversal and anything outside a bucket: %s", (path) => expect(get(path).status).toBe(404));
});

describe("/media route", () => {
  it("serves through serveMedia with the request's session (none here: a visitor)", async () => {
    const { Route } = await import("@/routes/media/$");
    const GET = (Route.options.server as { handlers: { GET: (ctx: { request: Request }) => Promise<Response> } }).handlers.GET;
    const ok = await GET({ request: new Request("http://x.test/media/neighborhood-logos/astoria.webp") });
    expect(ok.status).toBe(200);
    const traversal = await GET({ request: new Request("http://x.test/media/avatars/%2e%2e/%2e%2e/secret.txt") });
    expect(traversal.status).toBe(404);
    const etag = ok.headers.get("ETag")!;
    const revalidated = await GET({ request: new Request("http://x.test/media/neighborhood-logos/astoria.webp", { headers: { "If-None-Match": etag } }) });
    expect(revalidated.status).toBe(304);
  });
});

describe("under plain Node", () => {
  it("loads with strip-only TypeScript, so scripts (scripts/seed-demo.ts) store files through writeMedia", () => {
    const code = `const m = await import("./src/server/media.ts"); const g = await import("./src/server/guard.ts");
      const e = new g.AccessError("x", 404); console.log(typeof m.writeMedia, e.status, e.name);`;
    const out = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", code], { encoding: "utf8" });
    expect(out.trim()).toBe("function 404 AccessError");
  });
});
