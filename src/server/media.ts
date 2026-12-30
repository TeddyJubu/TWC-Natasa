// Uploaded images under `${DATA_DIR}/uploads/<bucket>/…` and the visibility rules of the old storage policies.
// Buckets: `avatars/<owner id>/<kind>-<ts>.<ext>` (portraits, business logos, cover images and portfolio photos, private; `avatars/waiting-<hash>/…` is a
// portrait waiting for someone without an account, features/members/claim-photo.ts),
// `feed/<author id>/<post id>-<n>.<ext>` (newsfeed photos, members only) and `neighborhood-logos/<slug>.<ext>` (public brand assets).
import { randomBytes } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open, type FileHandle } from "node:fs/promises";
import { basename, dirname, join, resolve, sep } from "node:path";
import { dataDir, type DB } from "./db.ts";
import { AccessError, isAdmin, isMember, type Actor } from "./guard.ts";
import { imageSize, stripMetadata } from "./image-meta.ts";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export type Bucket = "avatars" | "feed" | "neighborhood-logos";
const TYPES = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" } as const;
export type ImageExt = keyof typeof TYPES;
export const imageType = (ext: ImageExt) => TYPES[ext];

const uploadsDir = () => join(dataDir(), "uploads");

/** The image type from the file's first bytes (never its name or claimed type), or null. */
export function sniffImage(bytes: Uint8Array): ImageExt | null {
  const at = (i: number, ...b: number[]) => b.every((v, j) => bytes[i + j] === v);
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "png";
  if (at(0, 0xff, 0xd8, 0xff)) return "jpg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "webp"; // RIFF....WEBP
  return null;
}

/**
 * The longest side an upload may have. The app shrinks every photo in the browser first (`resizeImage`: portraits to
 * 1600px, logos to 512px, feed photos to 2048px), so these only stop a direct upload or a browser that couldn't.
 */
export const MAX_IMAGE_EDGE = 2560;
export const MAX_FEED_IMAGE_EDGE = 4096;

/** Validates an upload: a real PNG, JPEG or WebP of at most 5 MB and `maxEdge` pixels a side. Returns its extension. */
export function checkImage(bytes: Uint8Array, maxEdge = MAX_IMAGE_EDGE): ImageExt {
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new AccessError("That image is over 5 MB. Please choose a smaller one.", 400);
  const ext = sniffImage(bytes);
  if (!ext) throw new AccessError("Please choose a JPG, PNG or WebP image.", 400);
  const size = imageSize(bytes);
  if (!size) throw new AccessError("That image couldn’t be read. Please choose another JPG, PNG or WebP.", 400);
  if (Math.max(size.width, size.height) > maxEdge) {
    throw new AccessError(`That image is over ${maxEdge} pixels on its longest side. Please choose a smaller one.`, 400);
  }
  return ext;
}

// One path segment: starts with a letter or digit (so never `.` or `..`), then letters, digits, `.`, `_`, `-`.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** The absolute file for a bucket-relative name, or null when the name isn't a plain path inside the bucket. */
export function mediaFile(bucket: Bucket, name: string): string | null {
  const parts = name.split("/");
  if (parts.length !== (bucket === "neighborhood-logos" ? 1 : 2) || !parts.every((p) => SEGMENT.test(p))) return null;
  const root = resolve(uploadsDir(), bucket);
  const file = resolve(root, ...parts);
  return file.startsWith(root + sep) ? file : null;
}

/**
 * Stores an upload without its Exif/XMP/text metadata (location included); throws (400) if it doesn't parse. The file is
 * written beside its place under a dot name (never servable, `SEGMENT`) and renamed over it, so a reader already
 * streaming the old one keeps reading the old one whole, and a new reader gets the new one whole.
 */
export function writeMedia(bucket: Bucket, name: string, bytes: Uint8Array): void {
  const file = mediaFile(bucket, name);
  if (!file) throw new AccessError("Invalid file name.", 400);
  const clean = stripMetadata(bytes);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmp, clean);
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/** Copies a stored file to another name in its bucket; false when it isn't there (or either name is no plain path). */
export function copyMedia(bucket: Bucket, from: string, to: string): boolean {
  const [source, target] = [mediaFile(bucket, from), mediaFile(bucket, to)];
  if (!source || !target) return false;
  mkdirSync(dirname(target), { recursive: true });
  try {
    copyFileSync(source, target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/** Whether a stored file is there. */
export function hasMedia(bucket: Bucket, name: string): boolean {
  const file = mediaFile(bucket, name);
  return !!file && existsSync(file);
}

/** Deletes a stored file; a missing one is fine. */
export function removeMedia(bucket: Bucket, name: string): void {
  const file = mediaFile(bucket, name);
  if (file) rmSync(file, { force: true });
}

/** A folder moved aside: `restore` puts it back, `drop` deletes it. */
export type FolderAside = { restore(): void; drop(): void };

/**
 * Moves a member's folder in an avatars or feed bucket aside (a rename, so nothing is lost until `drop`), under a name
 * no media path can reach (it starts with a dot); a missing one is fine.
 */
export function setMediaFolderAside(bucket: "avatars" | "feed", folder: string): FolderAside {
  const none: FolderAside = { restore() {}, drop() {} };
  if (!SEGMENT.test(folder)) return none;
  const root = resolve(uploadsDir(), bucket);
  const dir = resolve(root, folder);
  if (!dir.startsWith(root + sep)) return none;
  const aside = join(root, `.removing-${folder}-${randomBytes(4).toString("hex")}`);
  try {
    renameSync(dir, aside);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return none;
    throw error;
  }
  return { restore: () => renameSync(aside, dir), drop: () => rmSync(aside, { recursive: true, force: true }) };
}

/** The folders set aside in a bucket, with the folder each was: `setMediaFolderAside`'s names. */
export function foldersSetAside(bucket: "avatars" | "feed"): { path: string; folder: string }[] {
  const root = resolve(uploadsDir(), bucket);
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names.flatMap((name) => {
    const m = /^\.removing-(.+)-[0-9a-f]{8}$/.exec(name);
    return m && SEGMENT.test(m[1]) ? [{ path: join(root, name), folder: m[1] }] : [];
  });
}

/** Deletes a member's whole folder in an avatars or feed bucket (account deletion); a missing one is fine. */
export function removeMediaFolder(bucket: "avatars" | "feed", folder: string): void {
  if (!SEGMENT.test(folder)) return;
  const root = resolve(uploadsDir(), bucket);
  const dir = resolve(root, folder);
  if (dir.startsWith(root + sep)) rmSync(dir, { recursive: true, force: true });
}

/**
 * The old "Avatar read" policy without its public branch (the directory is members-only, owner decision 2026-11-24):
 * the owner, admins, and approved members while the owner is approved and listed. Hiding from the directory hides
 * every file in her folder. A portrait waiting for someone (`waiting-<hash>`, 0074 and 0080) is for admins, and for her
 * once the record or application it waits on is linked to her account, when her account page asks whether it is her.
 */
export function canSeeAvatarFolder(db: DB, actor: Actor, ownerId: string): boolean {
  if (actor?.id === ownerId || isAdmin(db, actor)) return true;
  if (ownerId.startsWith("waiting-")) {
    return !!actor && !!db.prepare(`select 1 from legacy_members where user_id = :id and instr(photo_path, :folder) = 1
      union all select 1 from applications where user_id = :id and instr(photo_path, :folder) = 1`).get({ id: actor.id, folder: `${ownerId}/` });
  }
  return isMember(db, actor?.id)
    && !!db.prepare("select 1 from profiles where id = ? and status = 'approved' and directory_visible = 1").get(ownerId);
}

/**
 * The one file a visitor may read in the avatars bucket (owner's ask, 2026-12-21): the current portrait of a member who
 * is approved, listed and has said yes to visitors (`directory_public`, 0086), the picture beside her name on the
 * public /directory page. Only that file, never the rest of her folder (cover, logo, portfolio); no yes, no file.
 */
export function canSeePublicPortrait(db: DB, name: string): boolean {
  return !!db.prepare(`select 1 from profiles where avatar_path = ? and status = 'approved' and directory_visible = 1 and directory_public = 1`).get(name);
}

const insider = (db: DB, actor: Actor) => isMember(db, actor?.id) || isAdmin(db, actor);

/** An article's cover is named `<author>/article-…` (articles.server.ts); one no article names any more is no one's. */
const isArticleCover = (name: string) => /^[^/]+\/article-/.test(name);

/** The audience of what a feed file belongs to (migration 0096), or null when nothing shows it to this reader. */
function feedFileAudience(db: DB, actor: Actor, name: string): "area" | "members" | "public" | null {
  if (isArticleCover(name)) {
    const row = db.prepare("select author_id, status, audience from articles where cover = ?").get(name) as { author_id: string; status: string; audience: "area" | "members" | "public" } | undefined;
    if (!row) return null;
    // A draft's is its author's and the admins'; "members" here is only ever one of them.
    if (row.status !== "published") return row.author_id === actor?.id || isAdmin(db, actor) ? "members" : null;
    return row.audience;
  }
  // A post's photo is `<author>/<post id>-<n>.<ext>` (feed.server.ts).
  const id = /^[^/]+\/(.+)-\d+\.[a-z]+$/.exec(name)?.[1];
  const row = id === undefined ? undefined : db.prepare("select audience, photos from feed_posts where id = ?").get(id) as { audience: "area" | "members" | "public"; photos: string } | undefined;
  // A file no post names keeps the narrowest rule.
  return row && (JSON.parse(row.photos) as { name: string }[]).some((p) => p.name === name) ? row.audience : "area";
}

/**
 * Newsfeed photos and articles' covers, while their author is still in (the feed hides her posts otherwise): anyone, for
 * one its writer made public; else approved members and admins its audience reaches (`reads`, the feed's own rule).
 * A deleted post's files are deleted with it.
 */
function canSeeFeedFile(db: DB, actor: Actor, name: string, reads: (authorId: string, audience: "area" | "members") => boolean): boolean {
  const author = name.split("/")[0];
  if (!isMember(db, author) && !isAdmin(db, author)) return false;
  const audience = feedFileAudience(db, actor, name);
  return audience !== null && (audience === "public" || (insider(db, actor) && reads(author, audience)));
}

export const notFound = () => new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });

/**
 * Serves `/media/<bucket>/<name>`. Anything not visible to this actor is a 404 (as if it didn't exist), so the route can't be used to probe for files. `pathname` is the raw URL
 * path, not yet decoded. A visible file carries a weak ETag and Last-Modified, and a matching If-None-Match (or, without
 * one, If-Modified-Since) gets a 304; visibility is checked first, so a hidden file is still a 404. Only files anyone may
 * see are `public`; the rest are `private` (the browser's own cache, never a shared one). `readsPosts` is the feed's
 * audience rule (`postReach`, reach.ts), handed in by the route because scripts load this file under plain Node.
 */
export function serveMedia(db: DB, actor: Actor, pathname: string, requestHeaders?: Headers, readsPosts: (authorId: string, audience: "area" | "members") => boolean = () => true): Response {
  let segments: string[];
  try {
    segments = pathname.replace(/^\/media\//, "").split("/").map(decodeURIComponent);
  } catch {
    return notFound();
  }
  const [bucket, ...rest] = segments;
  if (bucket !== "avatars" && bucket !== "feed" && bucket !== "neighborhood-logos") return notFound();
  let file = mediaFile(bucket, rest.join("/"));
  // Her portrait alone, for anyone, while she has said yes to visitors; revalidated every time, so her no is immediate.
  let visitorPortrait = false;
  if (file && bucket === "avatars" && !canSeeAvatarFolder(db, actor, rest[0])) {
    visitorPortrait = canSeePublicPortrait(db, rest.join("/"));
    if (!visitorPortrait) file = null;
  }
  // A post's photo and an article's cover (SYE-61) go where the post or the article does.
  if (file && bucket === "feed" && !canSeeFeedFile(db, actor, rest.join("/"), readsPosts)) file = null;
  const cover = bucket === "feed" && isArticleCover(rest.join("/"));
  // A public post's photo, read by someone who is no member.
  const visitorPhoto = !!file && bucket === "feed" && !insider(db, actor);
  // Only neighborhood logos are for anyone; every member file is private.
  const open = bucket === "neighborhood-logos";
  if (!file) return notFound();
  const waits = bucket === "avatars" && rest[0].startsWith("waiting-");
  let stat: { size: number; mtimeMs: number; ino: number };
  try {
    stat = statSync(file);
  } catch {
    return notFound();
  }
  const mtime = Math.floor(stat.mtimeMs);
  const cache = {
    // A cover goes dark the moment its article is unpublished, and a photo waiting for someone the moment she says it
    // isn't her: no browser keeps one.
    // A portrait or a post's photo a visitor may see goes dark with her no: the browser asks again each time (the ETag keeps that cheap).
    "Cache-Control": open ? "public, max-age=60" : cover || waits ? "private, no-store" : visitorPortrait || visitorPhoto ? "private, no-cache" : "private, max-age=3600",
    ETag: `W/"${stat.size.toString(16)}-${mtime.toString(16)}-${stat.ino.toString(16)}"`,
    "Last-Modified": new Date(mtime).toUTCString(),
  };
  // A revalidation is answered from the stat alone: the 304 has no body, and visibility was checked above.
  if (requestHeaders && notModified(requestHeaders, cache.ETag, mtime)) return new Response(null, { status: 304, headers: cache });
  return imageResponse(file, stat, cache) ?? notFound();
}

/** How much of a file one read hands on. */
const CHUNK = 64 * 1024;

/**
 * A stored image as a response, or null when its first bytes are no PNG, JPEG or WebP (or it can't be opened). Only
 * those first bytes are read here (the file is opened and closed again for them); the rest streams in chunks as the
 * client takes them, so a 5 MB file never holds the event loop (audit A-85: a whole-file synchronous read did, for
 * every request in flight). The stream opens the file again on its first read, so a response never read holds no file
 * open. `stat` is what the headers (length, ETag, Last-Modified) were made from: if the file the stream opens is not
 * that one any more (replaced, or changed), the body fails instead of sending other bytes under those headers, so no
 * cache keeps it. Uploads are renamed into place (`writeMedia`), so a file once opened never changes under the stream.
 */
export function imageResponse(file: string, stat: { size: number; mtimeMs: number; ino: number }, headers: Record<string, string>): Response | null {
  const { size } = stat;
  const head = new Uint8Array(12);
  try {
    const fd = openSync(file, "r");
    try {
      readSync(fd, head, 0, head.length, 0);
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
  const ext = sniffImage(head);
  if (!ext) return null;
  let handle: FileHandle | undefined;
  let sent = 0;
  const done = async () => { await handle?.close().catch(() => undefined); handle = undefined; };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (!handle) {
          handle = await open(file, "r");
          const now = await handle.stat();
          if (now.ino !== stat.ino || now.size !== size || now.mtimeMs !== stat.mtimeMs) throw new Error("the file changed after its headers were sent");
        }
        const chunk = new Uint8Array(Math.min(CHUNK, size - sent));
        const { bytesRead } = chunk.length ? await handle.read(chunk, 0, chunk.length, sent) : { bytesRead: 0 };
        if (bytesRead === 0) {
          await done();
          if (sent < size) controller.error(new Error("file shorter than its length"));
          else controller.close();
          return;
        }
        sent += bytesRead;
        controller.enqueue(chunk.subarray(0, bytesRead));
      } catch (error) {
        await done();
        controller.error(error);
      }
    },
    cancel: done,
  }, { highWaterMark: 0 });
  return new Response(body, {
    headers: { "Content-Type": TYPES[ext], "Content-Length": String(size), "X-Content-Type-Options": "nosniff", ...headers },
  });
}

/** RFC 9110 13.2.2: If-None-Match (weak comparison) wins; If-Modified-Since only counts without it. */
export function notModified(headers: Headers, etag: string, mtimeMs: number): boolean {
  const ifNoneMatch = headers.get("if-none-match");
  if (ifNoneMatch !== null) {
    const bare = etag.replace(/^W\//, "");
    return ifNoneMatch.split(",").some((tag) => { const t = tag.trim(); return t === "*" || t.replace(/^W\//, "") === bare; });
  }
  const since = Date.parse(headers.get("if-modified-since") ?? "");
  return Number.isFinite(since) && Math.floor(mtimeMs / 1000) * 1000 <= since;
}

/** The URL a stored file is served at. */
export const mediaUrl = (bucket: Bucket, name: string | null | undefined) => (name ? `/media/${bucket}/${name}` : undefined);
