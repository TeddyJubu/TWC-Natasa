// The visitors' /directory page's members (preview.server.ts; owner's ask, 2026-12-21: six at random, from members who
// have consented, new on every visit). The consent each draws on, the cap, the randomness, what leaves and what never
// does. The access rules around it (her switch, the portrait's route, her no) are in src/server/policy.test.ts and
// src/server/media.test.ts.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { erasePerson } from "@/server/erase-person";
import { PREVIEW_SIZE, directoryPreview, draw, eligible } from "./preview.server";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let db: DB;
let dir: string;
const ctx = () => ({ db, actor: null });
const names = () => directoryPreview(ctx()).members.map((m) => m.name).sort();

/** One account, as a member: `yes` is her own switch for visitors. */
function member(n: number, name: string, opts: { status?: string; listed?: boolean; yes?: boolean; avatar?: boolean } = {}) {
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id(n), name, `m${n}@x.test`, now, now);
  db.prepare(`update profiles set status = ?, directory_visible = ?, full_name = ?, neighborhood = 'Astoria', role_title = 'Potter',
    business = 'Clay Co', bio = 'A private bio', avatar_path = ? where id = ?`)
    .run(opts.status ?? "approved", opts.listed === false ? 0 : 1, name, opts.avatar === false ? null : `${id(n)}/avatar-1.webp`, id(n));
  // A separate write, so a yes on a row that isn't approved or listed can exist (a script's: the trigger only answers a change of status or listing).
  if (opts.yes) db.prepare("update profiles set directory_public = 1 where id = ?").run(id(n));
}

beforeAll(() => {
  db = openDb(":memory:");
  dir = mkdtempSync(join(tmpdir(), "twc-preview-"));
  mkdirSync(join(dir, "roster"));
});
beforeEach(() => { vi.stubEnv("DATA_DIR", dir); vi.stubEnv("SITE_PIN", ""); });
afterEach(() => vi.unstubAllEnvs());

/** roster.json as the home page reads it: `consent` is who agreed to be named to a visitor. */
const writeRoster = (consent: unknown, entries: object[]) => writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({ consent, leads: { NB: "Lead Example" }, members: entries }));
const entry = (name: string, email: string, extra: object = {}) => ({ name, hood: "Greenpoint", constellation: "NB", file: `${name.split(" ")[0].toLowerCase()}.webp`, email, ...extra });

describe("whom the page may draw: only a member's own yes", () => {
  it("is nobody while nobody has said yes, however many are approved and listed (never read from the directory switch)", () => {
    for (let n = 1; n <= 8; n++) member(n, `Listed ${n} Example`);
    member(9, "Hidden Example", { listed: false });
    expect(directoryPreview(ctx())).toEqual({ members: [] });
    expect(eligible(db)).toEqual([]);
  });

  it("draws a member who said yes, with her name as her card spells it and her current portrait, and no one else", () => {
    member(20, "Yes Example", { yes: true });
    member(21, "No Example");
    member(22, "Pending Example", { status: "pending", yes: true }); // a yes on a row that isn't approved (a script's) counts for nothing
    member(23, "Unlisted Example", { listed: false, yes: true });
    member(24, "Declined Example", { status: "declined", yes: true });
    expect(directoryPreview(ctx())).toEqual({ members: [{ name: "Yes Example", photo: `/media/avatars/${id(20)}/avatar-1.webp` }] });
  });

  it("is a name alone for a member with no portrait, never a stand-in", () => {
    member(25, "Plain Example", { yes: true, avatar: false });
    const plain = directoryPreview(ctx()).members.find((m) => m.name === "Plain Example");
    expect(plain).toEqual({ name: "Plain Example" });
    expect(Object.keys(plain!)).toEqual(["name"]);
  });

  it("lets her go the moment she says no", () => {
    db.prepare("update profiles set directory_public = 0 where id = ?").run(id(25));
    expect(names()).toEqual(["Yes Example"]);
    db.prepare("update profiles set directory_public = 0 where id = ?").run(id(20));
    expect(directoryPreview(ctx())).toEqual({ members: [] });
  });

  it("is gone with her account: her own deletion and an admin's removal both erase it, and her yes with it", () => {
    member(27, "Erased Example", { yes: true });
    expect(names()).toContain("Erased Example");
    erasePerson(db, { userId: id(27), email: "m27@x.test" });
    expect(names()).not.toContain("Erased Example");
    expect(db.prepare("select count(*) as n from profiles where id = ?").get(id(27))).toEqual({ n: 0 });
  });

  it("hands on a name and a portrait, nothing else: no id, address, neighborhood, work, bio or page", () => {
    member(26, "Whole Example", { yes: true });
    const out = directoryPreview(ctx());
    expect(out).toEqual({ members: [{ name: "Whole Example", photo: `/media/avatars/${id(26)}/avatar-1.webp` }] });
    // Her account's id is in her portrait's address, as it is for every member's picture, and nowhere else.
    const wire = JSON.stringify(out).replace(`/media/avatars/${id(26)}/avatar-1.webp`, "");
    for (const secret of ["m26@x.test", id(26), "Astoria", "Potter", "Clay Co", "A private bio", "/members/"]) expect(wire).not.toContain(secret);
  });
});

describe("the home page's consent: the founder and leads the roster file names, by name alone", () => {
  beforeAll(() => {
    db.prepare("update profiles set directory_visible = 0, directory_public = 0").run();
    member(30, "Fay Example", { avatar: false });   // the founder, keyed to her account
    member(31, "Lead Example", { avatar: false });  // NB's lead
    member(32, "Ann Example", { avatar: false });   // a member in the file, never named to visitors
    member(33, "Gone Example", { avatar: false, listed: false }); // agreed once, since unlisted
  });
  const file = () => writeRoster(["Fay Example", "Lead Example", "Gone Example"], [
    entry("Fay Example", "m30@x.test", { founder: true }), entry("Lead Example", "m31@x.test"), entry("Ann Example", "m32@x.test"), entry("Gone Example", "m33@x.test"),
  ]);

  it("names the founder and the lead who agreed, with no photo, and not a member the file merely lists", () => {
    file();
    expect(names()).toEqual(["Fay Example", "Lead Example"]);
    expect(directoryPreview(ctx()).members.every((m) => !("photo" in m))).toBe(true);
  });

  it("names nobody without consent, whatever the file's other fields say", () => {
    for (const consent of [undefined, [], "Fay Example", ["Somebody Else"]]) {
      writeRoster(consent, [entry("Fay Example", "m30@x.test", { founder: true }), entry("Lead Example", "m31@x.test")]);
      expect(names()).toEqual([]);
    }
  });

  it("follows her account: unlisted or not approved, she is off the page though the file still names her", () => {
    file();
    db.prepare("update profiles set directory_visible = 0 where id = ?").run(id(31));
    expect(names()).toEqual(["Fay Example"]);
    db.prepare("update profiles set status = 'declined' where id = ?").run(id(30));
    expect(names()).toEqual([]);
    db.prepare("update profiles set status = 'approved', directory_visible = 1 where id = ?").run(id(30));
    db.prepare("update profiles set directory_visible = 1 where id = ?").run(id(31));
  });

  it("draws a member who is in both once, with her own portrait", () => {
    file();
    db.prepare("update profiles set directory_public = 1, avatar_path = ? where id = ?").run(`${id(30)}/avatar-2.webp`, id(30));
    const fay = directoryPreview(ctx()).members.filter((m) => m.name === "Fay Example");
    expect(fay).toEqual([{ name: "Fay Example", photo: `/media/avatars/${id(30)}/avatar-2.webp` }]);
    db.prepare("update profiles set directory_public = 0 where id = ?").run(id(30));
  });

  it("is the same with the preview's PIN on: the gate shuts the page, the draw never widens to the roster's preview entries", () => {
    file();
    vi.stubEnv("SITE_PIN", "1234");
    // An entry with no email shows on the home page during the preview; it is nobody's yes here.
    writeRoster(["Fay Example"], [entry("Fay Example", "m30@x.test", { founder: true }), { name: "Unkeyed Example", hood: "Greenpoint", constellation: "NB", file: "unkeyed.webp" }]);
    expect(names()).toEqual(["Fay Example"]);
  });
});

describe("the draw: up to six, none twice, new each time", () => {
  beforeAll(() => {
    writeRoster([], []);
    db.prepare("update profiles set directory_visible = 0, directory_public = 0").run();
    for (let n = 40; n < 52; n++) member(n, `Drawn ${n} Example`, { yes: true });
  });

  it("is six of the twelve, each once", () => {
    const out = directoryPreview(ctx()).members;
    expect(PREVIEW_SIZE).toBe(6);
    expect(out).toHaveLength(6);
    expect(new Set(out.map((m) => m.name)).size).toBe(6);
  });

  it("is fewer when fewer said yes, and none at all when nobody did", () => {
    db.prepare("update profiles set directory_public = 0 where id not in (?, ?, ?)").run(id(40), id(41), id(42));
    expect(names()).toEqual(["Drawn 40 Example", "Drawn 41 Example", "Drawn 42 Example"]);
    db.prepare("update profiles set directory_public = 0").run();
    expect(directoryPreview(ctx())).toEqual({ members: [] });
    db.prepare("update profiles set directory_public = 1 where full_name like 'Drawn %'").run();
    expect(directoryPreview(ctx()).members).toHaveLength(6);
  });

  it("takes the order from the chance it is given, and different chances draw different members", () => {
    const first = directoryPreview(ctx(), () => 0).members.map((m) => m.name);
    const last = directoryPreview(ctx(), (n) => n - 1).members.map((m) => m.name);
    expect(first).toHaveLength(6);
    expect(last).toHaveLength(6);
    expect(first).not.toEqual(last);
    expect(directoryPreview(ctx(), () => 0).members.map((m) => m.name)).toEqual(first);
  });

  it("is a different set across visits with real chance, and never the same member twice in one", () => {
    const seen = new Set<string>();
    const sets = new Set<string>();
    for (let visit = 0; visit < 30; visit++) {
      const out = directoryPreview(ctx()).members.map((m) => m.name);
      expect(new Set(out).size).toBe(out.length);
      for (const name of out) seen.add(name);
      sets.add([...out].sort().join("|"));
    }
    expect(sets.size).toBeGreaterThan(1);
    expect(seen.size).toBeGreaterThan(6); // over the visits, others than the first six come up
  });

  it("draw() leaves its pool alone and takes at most what is there", () => {
    const pool = [1, 2, 3];
    expect(draw(pool, 6, () => 0)).toEqual([1, 2, 3]);
    expect(draw(pool, 2, (n) => n - 1)).toEqual([3, 2]);
    expect(draw([], 6, () => 0)).toEqual([]);
    expect(pool).toEqual([1, 2, 3]);
  });
});
