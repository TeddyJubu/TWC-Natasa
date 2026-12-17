// An admin sets or removes a member's portrait (/admin/photos), on her account or on an imported record she has not
// claimed yet, or an approved application without an account, where it waits until she signs up and says it is her
// (migrations 0074 and 0080, answerWaitingPhoto).
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tx } from "@/server/db";
import { mediaFile, serveMedia } from "@/server/media";
import { purgeUnverified, UNVERIFIED_DAYS } from "@/server/purge-unverified";
import { beforeAccountDelete } from "@/server/account-delete";
import { settleWaitingPhotos, waitingFolder, waitingPhoto } from "@/features/members/claim-photo";
import { answerWaitingPhoto, PHOTO_CHANGED } from "@/features/members/waiting-photo.server";
import { ownProfile, uploadImage, uploadImageRequest } from "@/features/members/members.server";
import { world } from "@/features/members/lifecycle/world";
import { TINY } from "@/test/images";
import { adminApplications, adminImportedMembers, adminMembers } from "./admin.server";
import { NO_PHOTO, NOT_APPROVED, removeMemberPhoto, setMemberPhoto, SIGNED_UP_SINCE } from "./member-photo.server";
import { removeApplication } from "./remove-application.server";
import { removeImportedMember } from "./remove-import.server";

const EMAIL = "nell@lifecycle.test";
const OLD = `m-${EMAIL}`;
let w: ReturnType<typeof world>;
let dir: string;
let member: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twc-member-photo-"));
  vi.stubEnv("DATA_DIR", dir);
  w = world();
  member = w.signUp("mia@lifecycle.test");
});
afterAll(() => vi.unstubAllEnvs());

const as = (id: string | null) => ({ db: w.db, actor: id ? { id, email: "x@lifecycle.test" } : null });
const own = (id: string) => (w.db.prepare("select avatar_path as path from profiles where id = ?").get(id) as { path: string | null }).path;
const waiting = (id = OLD) => (w.db.prepare("select photo_path as path from legacy_members where legacy_id = ?").get(id) as { path: string | null } | undefined)?.path;
const log = () => w.db.prepare("select kind, subject_type, subject_id, detail from audit_log order by id").all().map((r) => ({ ...r }));
const stored = (path: string) => existsSync(mediaFile("avatars", path)!);
const sees = (who: string | null, path: string) => serveMedia(w.db, as(who).actor, `/media/avatars/${path}`).status === 200;
/** "Is this you?", about the photo /account shows her. */
const says = (id: string, mine: boolean) => answerWaitingPhoto(as(id), { path: waitingPhoto(w.db, id), mine });
const folders = () => { try { return readdirSync(join(dir, "uploads", "avatars")); } catch { return []; } };
const upload = async (who: string | null, fields: { member?: string; imported?: string; application?: string }) => {
  const form = new FormData();
  form.set("kind", "member-photo");
  for (const [k, v] of Object.entries(fields)) form.set(k, v);
  form.set("file", new Blob([TINY.png], { type: "image/png" }), "her.png");
  const encoded = new Response(form);
  const body = new Uint8Array(await encoded.arrayBuffer());
  const headers = { "Content-Type": encoded.headers.get("Content-Type")!, "Content-Length": String(body.length) };
  return uploadImageRequest(as(who), new Request("http://localhost/api/images", { method: "POST", body, headers }));
};

describe("a member's portrait, set by an admin", () => {
  it("is stored as her own, through the same upload as hers, with one log row and no word of who or what in it", async () => {
    const res = await upload(w.admin().actor!.id, { member });
    expect([res.status, await res.json()]).toEqual([200, { saved: true }]);
    expect(own(member)).toMatch(new RegExp(`^${member}/avatar-\\d+\\.png$`));
    expect(stored(own(member)!)).toBe(true);
    expect(log()).toEqual([{ kind: "member.photo_set", subject_type: "member", subject_id: member, detail: JSON.stringify({ replaced: false }) }]);
    expect(adminMembers(w.admin()).find((m) => m.id === member)?.avatar_path).toBe(own(member));
  });

  it("replaces the one she has and deletes its file; she can then replace it herself", () => {
    vi.spyOn(Date, "now").mockReturnValueOnce(1000);
    uploadImage(as(member), "avatar", TINY.png);
    const hers = own(member)!;
    setMemberPhoto(w.admin(), { member }, TINY.jpg);
    const set = own(member)!;
    expect([set === hers, stored(hers), stored(set)]).toEqual([false, false, true]);
    expect(log().at(-1)).toMatchObject({ kind: "member.photo_set", detail: JSON.stringify({ replaced: true }) });
    uploadImage(as(member), "avatar", TINY.webp);
    expect([own(member)!.endsWith(".webp"), stored(set)]).toEqual([true, false]);
  });

  it("changes nothing else about her, so who can see her stays as it was", () => {
    const rest = () => { const { avatar_path: _photo, updated_at: _at, ...row } = w.db.prepare("select * from profiles where id = ?").get(member) as Record<string, unknown>; return row; };
    const before = rest();
    expect(before).toMatchObject({ status: "pending", directory_visible: 0 });
    setMemberPhoto(w.admin(), { member }, TINY.png);
    expect(rest()).toEqual(before);
    // The rule that already decides: herself and admins, and other members only once she is approved and listed.
    const other = w.signUp("ola@lifecycle.test");
    w.decideMember(other, "approved");
    w.decideMember(member, "approved");
    expect([sees(null, own(member)!), sees(other, own(member)!), sees(member, own(member)!)]).toEqual([false, false, true]);
    w.db.prepare("update profiles set directory_visible = 1 where id = ?").run(member);
    expect([sees(null, own(member)!), sees(other, own(member)!)]).toEqual([false, true]);
  });

  it("is taken away on confirmation, file and all; with none to take, or no confirmation, it is refused", () => {
    expect(() => removeMemberPhoto(w.admin(), { member, confirm: true })).toThrow(expect.objectContaining({ message: NO_PHOTO, status: 409 }));
    setMemberPhoto(w.admin(), { member }, TINY.png);
    const path = own(member)!;
    expect(() => removeMemberPhoto(w.admin(), { member })).toThrow(expect.objectContaining({ status: 400 }));
    expect(own(member)).toBe(path);
    removeMemberPhoto(w.admin(), { member, confirm: true });
    expect([own(member), stored(path)]).toEqual([null, false]);
    expect(log().at(-1)).toEqual({ kind: "member.photo_removed", subject_type: "member", subject_id: member, detail: "{}" });
  });

  it("keeps an unconfirmed account it was put on out of the 30-day purge", () => {
    const quiet = w.signUp("quiet@lifecycle.test", { verified: false });
    setMemberPhoto(w.admin(), { member: quiet }, TINY.png);
    expect(purgeUnverified(w.db, Date.now() + (UNVERIFIED_DAYS + 1) * 86_400_000)).toBe(0);
    expect(own(quiet)).not.toBeNull();
  });
});

describe("who may", () => {
  it("no one but an admin: a visitor is 401, a member 403, even for herself, and nothing is stored or logged", async () => {
    w.importMember(EMAIL);
    w.decideMember(member, "approved");
    const target = w.signUp("ola@lifecycle.test");
    for (const of of [{ member: target }, { member }, { imported: OLD }]) {
      for (const [who, status] of [[null, 401], [member, 403]] as const) {
        expect((await upload(who, of)).status).toBe(status);
        expect(() => setMemberPhoto(as(who), of, TINY.png)).toThrow(expect.objectContaining({ status }));
        expect(() => removeMemberPhoto(as(who), { ...of, confirm: true })).toThrow(expect.objectContaining({ status }));
      }
    }
    expect([own(target), own(member), waiting(), folders()]).toEqual([null, null, null, []]);
    expect(log().filter((r) => String(r.kind).includes("photo"))).toEqual([]);
  });

  it("an admin whose sign-in hasn't passed its second step is refused too", () => {
    const { actor } = w.admin();
    expect(() => setMemberPhoto({ db: w.db, actor: { ...actor!, unprovenAdmin: "second-factor" } }, { member }, TINY.png)).toThrow(expect.objectContaining({ status: 403 }));
    expect(own(member)).toBeNull();
  });

  it("names exactly one person who is there: both, neither or a stranger is refused, and a file that is no picture", async () => {
    const admin = w.admin().actor!.id;
    expect((await upload(admin, {})).status).toBe(400);
    expect((await upload(admin, { member, imported: OLD })).status).toBe(400);
    expect((await upload(admin, { member: "nobody" })).status).toBe(404);
    expect((await upload(admin, { imported: "m-nobody" })).status).toBe(404);
    expect(() => setMemberPhoto(w.admin(), { member }, new TextEncoder().encode("GIF89a"))).toThrow(/JPG, PNG or WebP/);
    expect([own(member), folders(), log()]).toEqual([null, [], []]);
  });
});

describe("a photo for an imported member who hasn't signed up", () => {
  beforeEach(() => { w.importMember(EMAIL); });

  it("waits on her record, seen by admins only, then by her too, and is hers once she says it is her", async () => {
    expect((await upload(w.admin().actor!.id, { imported: OLD })).status).toBe(200);
    const path = waiting()!;
    expect(path).toMatch(new RegExp(`^${waitingFolder(OLD)}/avatar-\\d+\\.png$`));
    expect(adminImportedMembers(w.admin())[0]).toMatchObject({ id: OLD, avatar_path: path });
    expect([sees(w.admin().actor!.id, path), sees(member, path), sees(null, path)]).toEqual([true, false, false]);
    expect(log()).toEqual([{ kind: "import.photo_set", subject_type: "legacy_member", subject_id: OLD, detail: JSON.stringify({ replaced: false }) }]);

    const nell = w.signUp(EMAIL);
    settleWaitingPhotos(w.db, nell); // a sign-in gives her nothing unasked
    expect([own(nell), ownProfile(as(nell))!.waitingPhoto, sees(nell, path), sees(member, path)]).toEqual([null, path, true, false]);
    says(nell, true);
    expect(own(nell)).toMatch(new RegExp(`^${nell}/avatar-\\d+\\.png$`));
    expect([stored(own(nell)!), waiting(), folders()]).toEqual([true, null, [nell]]);
    expect((w.db.prepare("select directory_visible as d from profiles where id = ?").get(nell) as { d: number }).d).toBe(0);
    expect(ownProfile(as(nell))!.waitingPhoto).toBeUndefined();
    expect(log().at(-1)).toEqual({ kind: "member.photo_confirmed", subject_type: "member", subject_id: nell, detail: "{}" });
    expect(() => answerWaitingPhoto(as(nell), { path, mine: true })).toThrow(expect.objectContaining({ message: PHOTO_CHANGED, status: 409 }));
  });

  it("is never given to an account that hasn't confirmed the address, or to anyone else", () => {
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    const typed = w.signUp(EMAIL, { verified: false });
    const path = waiting()!;
    for (const id of [typed, member]) {
      expect([waitingPhoto(w.db, id), sees(id, path)]).toEqual([null, false]);
      for (const mine of [true, false]) expect(() => answerWaitingPhoto(as(id), { path, mine })).toThrow(expect.objectContaining({ status: 409 }));
    }
    expect(() => answerWaitingPhoto(as(null), { path, mine: true })).toThrow(expect.objectContaining({ status: 401 }));
    expect([own(typed), own(member), waiting(), stored(path)]).toEqual([null, null, path, true]);
    w.verify(typed);
    says(typed, true);
    expect([own(typed) !== null, waiting()]).toEqual([true, null]);
  });

  it("never replaces a portrait she has already put up, and a file that has gone missing is never asked about", () => {
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    const nell = w.signUp(EMAIL);
    uploadImage(as(nell), "avatar", TINY.webp);
    const hers = own(nell);
    expect(waitingPhoto(w.db, nell)).toBeNull(); // nothing left to ask
    settleWaitingPhotos(w.db, nell);
    expect([own(nell), waiting(), folders()]).toEqual([hers, null, [nell]]);

    w.importMember("lost@lifecycle.test");
    w.db.prepare("update legacy_members set photo_path = 'waiting-gone/avatar-1.png' where email = 'lost@lifecycle.test'").run();
    const lost = w.signUp("lost@lifecycle.test");
    expect([waitingPhoto(w.db, lost), own(lost)]).toEqual([null, null]);
  });

  it("is refused once an account has her address: the photo goes on the account", () => {
    w.signUp(EMAIL, { verified: false });
    expect(() => setMemberPhoto(w.admin(), { imported: OLD }, TINY.png)).toThrow(expect.objectContaining({ message: SIGNED_UP_SINCE, status: 409 }));
    expect([waiting(), folders()]).toEqual([null, []]);
  });

  it("stays in sight and removable until she answers: her account made, then confirmed", () => {
    for (const verified of [false, true]) {
      const email = `${verified}@lifecycle.test`;
      const record = `m-${email}`;
      w.importMember(email);
      setMemberPhoto(w.admin(), { imported: record }, TINY.png);
      const path = waiting(record)!;
      const id = w.signUp(email, { verified });
      expect(adminMembers(w.admin()).find((m) => m.id === id)).toMatchObject({ avatar_path: null, waiting_photos: [{ imported: record, path }] });
      expect(adminMembers(w.admin()).filter((m) => m.id !== id).every((m) => !m.waiting_photos.length)).toBe(true);
      expect(sees(w.admin().actor!.id, path)).toBe(true);
      expect(() => removeMemberPhoto(as(id), { imported: record, confirm: true })).toThrow(expect.objectContaining({ status: 403 }));
      removeMemberPhoto(w.admin(), { imported: record, confirm: true });
      expect([waiting(record), stored(path)]).toEqual([null, false]);
      expect(adminMembers(w.admin()).find((m) => m.id === id)?.waiting_photos).toEqual([]);
      w.verify(id);
      expect([waitingPhoto(w.db, id), own(id)]).toEqual([null, null]);
      expect(() => removeMemberPhoto(w.admin(), { imported: record, confirm: true })).toThrow(expect.objectContaining({ message: NO_PHOTO, status: 409 }));
    }
  });

  it("no file goes when the change it belongs to is rolled back: replaced, removed, or removed with her record", () => {
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    setMemberPhoto(w.admin(), { member }, TINY.png);
    const [hers, waits] = [own(member)!, waiting()!];
    for (const change of [
      () => setMemberPhoto(w.admin(), { member }, TINY.jpg), () => removeMemberPhoto(w.admin(), { member, confirm: true }),
      () => setMemberPhoto(w.admin(), { imported: OLD }, TINY.jpg), () => removeMemberPhoto(w.admin(), { imported: OLD, confirm: true }),
      () => removeImportedMember(w.admin(), { id: OLD, confirm: true }), () => beforeAccountDelete(w.db, { id: member, email: EMAIL }),
    ]) {
      tx(w.db, () => { change(); return null; }, "rollback");
      expect([own(member), waiting(), stored(hers), stored(waits)]).toEqual([hers, waits, true, true]);
    }
  });

  it("is replaced, and removed, with its file", () => {
    vi.spyOn(Date, "now").mockReturnValueOnce(1000);
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    const first = waiting()!;
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.jpg);
    expect([stored(first), stored(waiting()!)]).toEqual([false, true]);
    removeMemberPhoto(w.admin(), { imported: OLD, confirm: true });
    expect([waiting(), folders()]).toEqual([null, []]);
    expect(log().map((r) => r.kind)).toEqual(["import.photo_set", "import.photo_set", "import.photo_removed"]);
  });

  it("goes with her record, and with an account deleted before she signed in again", () => {
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    removeImportedMember(w.admin(), { id: OLD, confirm: true });
    expect(folders()).toEqual([]);

    w.importMember(EMAIL);
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.png);
    const nell = w.signUp(EMAIL); // confirmed, not signed in: the photo still waits
    expect(waiting()).not.toBeNull();
    beforeAccountDelete(w.db, { id: nell, email: EMAIL });
    expect([waiting(), folders()]).toEqual([undefined, []]);
  });
});

describe("a photo for an approved applicant who hasn't signed up", () => {
  const listed = () => adminApplications(w.admin()).filter((a) => a.awaits_account).map((a) => a.id);
  const waits = (id: string) => (w.db.prepare("select photo_path as path from applications where id = ?").get(id) as { path: string | null } | undefined)?.path;
  let app: string;
  beforeEach(() => { app = w.apply(EMAIL); w.decide(app, "approved"); });

  it("waits on her application, and her new account is asked: yes makes it her portrait", async () => {
    expect(listed()).toEqual([app]);
    expect((await upload(w.admin().actor!.id, { application: app })).status).toBe(200);
    const path = waits(app)!;
    expect(path).toMatch(new RegExp(`^${waitingFolder(app)}/avatar-\\d+\\.png$`));
    expect([sees(w.admin().actor!.id, path), sees(member, path), sees(null, path)]).toEqual([true, false, false]);
    expect(log().at(-1)).toEqual({ kind: "application.photo_set", subject_type: "application", subject_id: app, detail: JSON.stringify({ replaced: false }) });
    const nell = w.signUp(EMAIL);
    expect([listed(), adminMembers(w.admin()).find((m) => m.id === nell)?.waiting_photos]).toEqual([[], [{ application: app, path }]]);
    expect([ownProfile(as(nell))!.waitingPhoto, sees(nell, path)]).toEqual([path, true]);
    expect(serveMedia(w.db, as(nell).actor, `/media/avatars/${path}`).headers.get("Cache-Control")).toBe("private, no-store");
    says(nell, true);
    expect([stored(own(nell)!), waits(app), folders()]).toEqual([true, null, [nell]]);
    expect((w.db.prepare("select directory_visible as d from profiles where id = ?").get(nell) as { d: number }).d).toBe(0);
  });

  it("no deletes it, puts nothing on her profile, is logged, and asks about the next one that waits", () => {
    w.importMember(EMAIL);
    setMemberPhoto(w.admin(), { application: app }, TINY.png);
    setMemberPhoto(w.admin(), { imported: OLD }, TINY.jpg);
    const nell = w.signUp(EMAIL);
    const [first, second] = [waiting()!, waits(app)!];
    expect(waitingPhoto(w.db, nell)).toBe(first);
    says(nell, false);
    expect([own(nell), stored(first), waitingPhoto(w.db, nell)]).toEqual([null, false, second]);
    expect(log().at(-1)).toEqual({ kind: "member.photo_refused", subject_type: "member", subject_id: nell, detail: "{}" });
    expect(() => answerWaitingPhoto(as(nell), { path: first, mine: true })).toThrow(expect.objectContaining({ status: 409 }));
    for (const mine of [undefined, "yes"]) expect(() => answerWaitingPhoto(as(nell), { path: second, mine })).toThrow(expect.objectContaining({ status: 400 }));
    says(nell, false);
    expect([own(nell), waitingPhoto(w.db, nell), folders()]).toEqual([null, null, []]);
  });

  it("is for an approved one only, once per address, and never where an account or an imported record is the place for it", () => {
    const pending = w.apply("pia@lifecycle.test");
    expect(() => setMemberPhoto(w.admin(), { application: pending }, TINY.png)).toThrow(expect.objectContaining({ message: NOT_APPROVED, status: 409 }));
    expect(() => setMemberPhoto(w.admin(), { application: "nobody" }, TINY.png)).toThrow(expect.objectContaining({ status: 404 }));
    w.db.prepare("insert into applications (id, email, full_name, status, created_at) values ('again', 'Nell@Lifecycle.test', 'Nell', 'approved', '2000-01-01T00:00:00.000Z')").run();
    expect(listed()).toEqual([app]);
    setMemberPhoto(w.admin(), { application: "again" }, TINY.png); // the one her photo waits on is the one shown
    expect(listed()).toEqual(["again"]);
    w.importMember(EMAIL);
    expect(listed()).toEqual(["again"]); // still in sight, to take away
    removeMemberPhoto(w.admin(), { application: "again", confirm: true });
    expect([listed(), folders(), log().at(-1)?.kind]).toEqual([[], [], "application.photo_removed"]);
    w.signUp(EMAIL, { verified: false });
    expect(() => setMemberPhoto(w.admin(), { application: app }, TINY.png)).toThrow(expect.objectContaining({ message: SIGNED_UP_SINCE, status: 409 }));
  });

  it("goes with the application, with the imported record it came with, and with her account", () => {
    setMemberPhoto(w.admin(), { application: app }, TINY.png);
    tx(w.db, () => { removeApplication(w.admin(), { id: app, confirm: true }); return null; }, "rollback");
    expect(stored(waits(app)!)).toBe(true);
    removeApplication(w.admin(), { id: app, confirm: true });
    expect(folders()).toEqual([]);

    w.importMember("old@lifecycle.test");
    w.db.prepare("insert into applications (id, email, full_name, status, legacy_id) values ('came', 'old@lifecycle.test', 'Old', 'approved', 'app-m-old@lifecycle.test')").run();
    setMemberPhoto(w.admin(), { application: "came" }, TINY.png);
    removeImportedMember(w.admin(), { id: "m-old@lifecycle.test", confirm: true });
    expect([waits("came"), folders()]).toEqual([undefined, []]);

    const next = w.apply(EMAIL);
    w.decide(next, "approved");
    setMemberPhoto(w.admin(), { application: next }, TINY.png);
    const nell = w.signUp(EMAIL);
    beforeAccountDelete(w.db, { id: nell, email: EMAIL });
    expect([waits(next), folders()]).toEqual([undefined, []]);
  });

  it("a declined account is asked nothing", () => {
    setMemberPhoto(w.admin(), { application: app }, TINY.png);
    const nell = w.signUp(EMAIL);
    w.decideMember(nell, "declined");
    expect([waitingPhoto(w.db, nell), waits(app) !== null]).toEqual([null, true]);
  });
});
