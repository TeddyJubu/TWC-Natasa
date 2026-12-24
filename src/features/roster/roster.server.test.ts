import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import { roster, serveRosterPhoto } from "./roster.server";

const MEMBER = "11111111-1111-4111-8111-111111111111";
const PENDING = "22222222-2222-4222-8222-222222222222";
// The accounts the file's entries are keyed to (owner's answer to question 29): Ann and Fay are approved and listed.
const ANN = "33333333-3333-4333-8333-333333333333";
const FAY = "44444444-4444-4444-8444-444444444444";
let db: DB;
let dir: string;
/** roster.json, with who has agreed to be named publicly. */
const writeRoster = (consent?: unknown) => writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({
  consent,
  leads: { NB: "Fay Example", WQ: "A Lead" },
  members: [
    { name: "Ann Example", hood: "Greenpoint", constellation: "NB", file: "ann.webp", role: "Florist", business: "Stems", email: "Ann@x.test" },
    { name: "Fay Example", hood: "Williamsburg", constellation: "NB", file: "fay.webp", founder: true, email: "fay@x.test" },
    { name: "Bad Name", hood: "Greenpoint", constellation: "NB", file: "../secret.webp", email: "ann@x.test" },
  ],
}));

beforeAll(() => {
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const [id, email] of [[MEMBER, "m@x.test"], [PENDING, "p@x.test"], [ANN, "ann@x.test"], [FAY, "fay@x.test"]])
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, ?, ?)`).run(id, email, now, now);
  // In North Brooklyn, as Ann and Fay are: a free member reads her own constellation.
  db.prepare("update profiles set status = 'approved', neighborhood = 'Greenpoint' where id = ?").run(MEMBER);
  for (const id of [ANN, FAY]) db.prepare("update profiles set status = 'approved', directory_visible = 1, neighborhood = 'Greenpoint' where id = ?").run(id);
  db.prepare("update profiles set founding = 0").run(); // the badge of 2026 (0085) would follow today's date
  dir = mkdtempSync(join(tmpdir(), "twc-roster-"));
  mkdirSync(join(dir, "roster"));
  writeRoster();
  writeFileSync(join(dir, "roster", "ann.webp"), "RIFF0000WEBP");
  writeFileSync(join(dir, "roster", "fay.webp"), "RIFF0000WEBP");
  writeFileSync(join(dir, "roster", "loose.webp"), "RIFF0000WEBP"); // on disk but not in roster.json
});
beforeEach(() => { vi.stubEnv("DATA_DIR", dir); writeRoster(); });
afterEach(() => vi.unstubAllEnvs());

const actor = (id: string) => ({ id, email: "x@x.test" });
const FOUNDER = { name: "Fay Example", hood: "Williamsburg", constellation: "NB", photo: "/media/roster/fay.webp", founder: true };
const PHOTO = "/media/roster/ann.webp";
/** Her page's address: her account's name ("N") and catalogue number. */
const page = (id: string) => `n-${(db.prepare("select catalogue_number as n from profiles where id = ?").get(id) as { n: number }).n}`;

describe("the roster (real members) lives on the server: for members, and past the preview's PIN", () => {
  it("reads roster.json from DATA_DIR: photo URLs under /media/roster, leads, and no file name that leaves the folder", () => {
    vi.stubEnv("SITE_PIN", "1234");
    expect(roster({ db, actor: actor(MEMBER) })).toEqual({
      leads: { NB: "Fay Example", WQ: "" }, // A Lead has no entry keyed to a listed member, so her seat is only known to be taken
      members: [{ name: "Ann Example", hood: "Greenpoint", constellation: "NB", photo: PHOTO, role: "Florist", business: "Stems", profile: page(ANN) }, { ...FOUNDER, profile: page(FAY) }],
    });
  });

  // Owner's decisions, 2026-12-19 and 2026-12-01: past the PIN a visitor gets the members; the founder and the leads still need their consent.
  const ANN_CARD = { name: "Ann Example", hood: "Greenpoint", constellation: "NB", photo: PHOTO, role: "Florist", business: "Stems" };
  it("shows the members and their photos to anyone past the PIN, with no page address; the founder and leads stay unnamed", () => {
    vi.stubEnv("SITE_PIN", "1234");
    for (const who of [null, actor(PENDING)]) {
      expect(roster({ db, actor: who })).toEqual({ leads: { NB: "", WQ: "" }, members: [ANN_CARD] });
      expect(serveRosterPhoto(db, who, PHOTO).status).toBe(200);
      expect(serveRosterPhoto(db, who, FOUNDER.photo).status).toBe(404);
    }
  });

  it("with the PIN lifted names nobody to a visitor or a pending account without consent: a lead's seat is only known to be taken", () => {
    vi.stubEnv("SITE_PIN", "");
    for (const consent of [undefined, [], "Fay Example", ["Somebody Else"]]) {
      writeRoster(consent);
      for (const who of [null, actor(PENDING)]) {
        expect(roster({ db, actor: who })).toEqual({ leads: { NB: "", WQ: "" }, members: [] });
        expect(serveRosterPhoto(db, who, PHOTO).status).toBe(404);
        expect(serveRosterPhoto(db, who, FOUNDER.photo).status).toBe(404);
      }
    }
  });

  it.each(["1234", ""])("names those who agreed, and nothing else of theirs; consent publishes no member who leads nothing (SITE_PIN %j)", (pin) => {
    vi.stubEnv("SITE_PIN", pin);
    writeRoster(["Fay Example", "Ann Example"]);
    expect(roster({ db, actor: null })).toEqual({
      leads: { NB: "Fay Example", WQ: "" },
      members: [{ name: "Fay Example", hood: "", constellation: "NB", photo: "", founder: true }, ...(pin ? [ANN_CARD] : [])],
    });
    expect(serveRosterPhoto(db, null, FOUNDER.photo).status).toBe(404);
  });

  it("serves a member the photos, privately cached and asked for again each time, so an unlisted member's photo stops at once", () => {
    const res = serveRosterPhoto(db, actor(MEMBER), PHOTO);
    expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([200, "image/webp", "private, no-cache"]);
  });

  it("types a photo by its bytes, never its name, with nosniff, as /media does: a named file that is no image is a 404", async () => {
    vi.stubEnv("SITE_PIN", "1234");
    const res = serveRosterPhoto(db, actor(MEMBER), PHOTO);
    expect([res.headers.get("Content-Type"), res.headers.get("X-Content-Type-Options"), res.headers.get("Content-Length")]).toEqual(["image/webp", "nosniff", "12"]);
    expect(await res.text()).toBe("RIFF0000WEBP");
    writeFileSync(join(dir, "roster", "ann.webp"), "<script>alert(1)</script>");
    try {
      expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404);
      // A revalidation of it is a 404 too, even with the validator its own bytes would match (a copy cached earlier).
      const html = statSync(join(dir, "roster", "ann.webp"));
      const own = `W/"${html.size.toString(16)}-${Math.floor(html.mtimeMs).toString(16)}"`;
      const stale = serveRosterPhoto(db, actor(MEMBER), PHOTO, new Headers({ "If-None-Match": own }));
      expect(stale.status).toBe(404);
      writeFileSync(join(dir, "roster", "ann.webp"), new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
      expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).headers.get("Content-Type")).toBe("image/png");
    } finally {
      writeFileSync(join(dir, "roster", "ann.webp"), "RIFF0000WEBP");
    }
  });

  it("with the PIN lifted, approved members still see it", () => {
    vi.stubEnv("SITE_PIN", "");
    expect(roster({ db, actor: actor(MEMBER) }).members).toHaveLength(2);
    expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(200);
  });

  it("serves only files roster.json names: no other file, no path out of the folder", () => {
    vi.stubEnv("SITE_PIN", "1234");
    for (const p of ["/media/roster/loose.webp", "/media/roster/roster.json", "/media/roster/../../x.webp", "/media/roster/", "/media/roster/%2e%2e/x.webp"])
      expect(serveRosterPhoto(db, actor(MEMBER), p).status).toBe(404);
  });

  it("a server without a roster has none: open seats, no error", () => {
    vi.stubEnv("SITE_PIN", "1234");
    vi.stubEnv("DATA_DIR", join(dir, "nowhere"));
    expect(roster({ db, actor: actor(MEMBER) })).toEqual({ members: [], leads: {} });
    expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404);
  });
});

// Audit A-30, the owner's answer to question 29: an entry follows the member it names, her status and her directory switch.
describe("an entry follows her account: approved and listed, or not shown", () => {
  const set = (id: string, status: string, listed: 0 | 1) =>
    db.prepare("update profiles set status = ?, directory_visible = ? where id = ?").run(status, listed, id);
  afterEach(() => set(ANN, "approved", 1));

  it.each([["declined", 1], ["pending", 1], ["approved", 0]] as const)("leaves out a member who is %s (listed %s), with her photo", (status, listed) => {
    set(ANN, status, listed);
    expect(roster({ db, actor: actor(MEMBER) }).members.map((m) => m.name)).toEqual(["Fay Example"]);
    expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404);
  });

  it("leaves out a deleted account and an entry with no account named, and never sends the email it is keyed by", () => {
    writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({
      leads: { NB: "Fay Example", WQ: "Gone Lead" },
      members: [
        { name: "Fay Example", hood: "Williamsburg", constellation: "NB", file: "fay.webp", founder: true, email: "fay@x.test" },
        { name: "Gone Lead", hood: "Astoria", constellation: "WQ", file: "ann.webp", email: "gone@x.test" },
        { name: "No Key", hood: "Astoria", constellation: "WQ", file: "ann.webp" },
      ],
    }));
    const seen = roster({ db, actor: actor(MEMBER) });
    expect(seen).toEqual({ leads: { NB: "Fay Example", WQ: "" }, members: [{ ...FOUNDER, profile: page(FAY) }] });
    expect(JSON.stringify(seen)).not.toContain("@");
    expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404); // only the unshown entries name it
  });

  // "View profile" on a band's card: only an address this reader can open.
  it("sends a page's address only to a reader who can open it: a free member only those of her own constellation", () => {
    const pagesFor = (id: string) => Object.fromEntries(roster({ db, actor: actor(id) }).members.map((m) => [m.name, m.profile]));
    expect(pagesFor(MEMBER)).toEqual({ "Ann Example": page(ANN), "Fay Example": page(FAY) });
    const tier = (t: string) => db.prepare("update profiles set tier = ? where id in (?, ?)").run(t, MEMBER, ANN);
    tier("guest");
    try {
      expect(pagesFor(MEMBER)).toEqual({ "Ann Example": page(ANN), "Fay Example": page(FAY) });
      db.prepare("update profiles set neighborhood = 'Astoria' where id = ?").run(MEMBER);
      expect(pagesFor(MEMBER)).toEqual({ "Fay Example": undefined }); // the founder, named everywhere, her page not hers to open
    } finally {
      db.prepare("update profiles set neighborhood = 'Greenpoint' where id = ?").run(MEMBER);
      tier("member");
    }
  });

  it("never sends a page's address to a visitor or a pending account, nor one typed into the file", () => {
    writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({
      consent: ["Fay Example"], leads: { NB: "Fay Example" },
      members: [{ name: "Fay Example", hood: "Williamsburg", constellation: "NB", file: "fay.webp", founder: true, email: "fay@x.test", profile: "typed-99", line: "Her line" }],
    }));
    for (const who of [null, actor(PENDING)])
      expect(roster({ db, actor: who }).members).toEqual([{ name: "Fay Example", hood: "", constellation: "NB", photo: "", founder: true }]);
    expect(roster({ db, actor: actor(MEMBER) }).members).toEqual([{ ...FOUNDER, line: "Her line", profile: page(FAY) }]);
  });

  it("a lead who switched her listing off is a taken seat, even to a visitor she agreed to be named to", () => {
    writeRoster(["Fay Example"]);
    set(FAY, "approved", 0);
    try {
      expect(roster({ db, actor: actor(MEMBER) }).leads.NB).toBe("");
      expect(roster({ db, actor: null })).toEqual({ leads: { NB: "", WQ: "" }, members: [] });
    } finally {
      set(FAY, "approved", 1);
    }
  });

  it("a listed namesake never names a lead who switched off", () => {
    writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({
      leads: { NB: "Fay Example" },
      members: [
        { name: "Fay Example", hood: "Williamsburg", constellation: "NB", file: "fay.webp", founder: true, email: "fay@x.test" },
        { name: "Fay Example", hood: "Greenpoint", constellation: "NB", file: "ann.webp", email: "ann@x.test" },
      ],
    }));
    set(FAY, "approved", 0);
    try {
      expect(roster({ db, actor: actor(MEMBER) }).leads.NB).toBe("");
    } finally {
      set(FAY, "approved", 1);
    }
  });

  // Owner's decision, 2026-12-19: the preview shows everyone who hasn't opted out, entries never keyed to an account included.
  describe("an entry never keyed to an account, during the preview", () => {
    const file = (extra: object = {}) => writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({
      leads: { WQ: "Zoë Nokey" },
      members: [
        { name: "Zoë Nokey", hood: "Astoria", constellation: "WQ", file: "ann.webp", industry: "Design", phone: "555", founding: true, ...extra },
        { name: "Gone Member", hood: "Astoria", constellation: "WQ", file: "fay.webp", email: "gone@x.test" },
      ],
    }));
    const names = (who: ReturnType<typeof actor> | null) => roster({ db, actor: who }).members.map((m) => m.name);
    const rename = (name: string) => db.prepare("update profiles set full_name = ? where id = ?").run(name, PENDING);
    const lives = (hood: string) => db.prepare("update profiles set neighborhood = ? where id = ?").run(hood, MEMBER);
    afterEach(() => { rename(""); lives("Greenpoint"); });

    it("shows, field by field, names no lead, and goes when the PIN is lifted; a deleted account's entry stays off", () => {
      file();
      vi.stubEnv("SITE_PIN", "1234");
      lives("Astoria"); // Western Queens, as Zoë does
      for (const who of [null, actor(MEMBER)])
        expect(roster({ db, actor: who })).toEqual({ leads: { WQ: "" }, members: [{ name: "Zoë Nokey", hood: "Astoria", constellation: "WQ", photo: PHOTO, industry: "Design", founding: true }] });
      expect(serveRosterPhoto(db, null, PHOTO).status).toBe(200);
      vi.stubEnv("SITE_PIN", "");
      expect([names(null), names(actor(MEMBER)), serveRosterPhoto(db, actor(MEMBER), PHOTO).status]).toEqual([[], [], 404]);
    });

    it("is off while an account in her name isn't approved and listed, and when its key is blank", () => {
      vi.stubEnv("SITE_PIN", "1234");
      file();
      rename("Zoe M. Nokey");
      expect([names(null), serveRosterPhoto(db, null, PHOTO).status]).toEqual([[], 404]);
      // The name she signed up with counts too, whatever her profile says since.
      const signUp = (name: string) => db.prepare(`update "user" set name = ? where id = ?`).run(name, PENDING);
      signUp("Zoë Nokey");
      rename("Z. Married");
      expect([names(null), serveRosterPhoto(db, null, PHOTO).status]).toEqual([[], 404]);
      set(PENDING, "approved", 1);
      expect(names(null)).toEqual(["Zoë Nokey"]);
      signUp("N");
      set(PENDING, "pending", 0);
      rename("");
      file({ email: "" });
      expect(names(null)).toEqual([]);
    });
  });

  it("sends the founding badge from the flag on her account, whatever the file says; the file's own counts only for an entry with no account", () => {
    vi.stubEnv("SITE_PIN", "1234");
    const entry = { hood: "Greenpoint", constellation: "NB", file: "ann.webp" };
    writeFileSync(join(dir, "roster", "roster.json"), JSON.stringify({ members: [
      { ...entry, name: "Ann Example", email: "ann@x.test", founding: true }, { ...entry, name: "Zoë Nokey", founding: true }, { ...entry, name: "Yes Nokey", founding: "yes" }, { ...entry, name: "Plain Nokey" },
    ] }));
    expect(roster({ db, actor: null }).members.map((m) => m.founding)).toEqual([undefined, true, undefined, undefined]);
    writeRoster();
    expect(roster({ db, actor: null }).members[0].founding).toBeUndefined();
    db.prepare("update profiles set founding = 1 where id = ?").run(ANN);
    try {
      expect(roster({ db, actor: null }).members[0].founding).toBe(true);
    } finally {
      db.prepare("update profiles set founding = 0 where id = ?").run(ANN);
    }
  });

  // Owner's request, 2026-12-24: a free member sees who is in her own constellation; paid members see all.
  it("gives a Guest the entries of her own constellation, the founder and the leads' names; every paid plan gets them all", () => {
    const names = (id: string) => roster({ db, actor: actor(id) }).members.map((m) => m.name);
    const put = (hood: string | null, tier: string) => db.prepare("update profiles set neighborhood = ?, tier = ? where id = ?").run(hood, tier, MEMBER);
    try {
      for (const hood of ["Astoria", null]) {
        put(hood, "guest");
        expect(roster({ db, actor: actor(MEMBER) })).toEqual({ leads: { NB: "Fay Example", WQ: "" }, members: [FOUNDER] }); // no page address: she can't open it
        expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404);
        expect(serveRosterPhoto(db, actor(MEMBER), FOUNDER.photo).status).toBe(200);
      }
      for (const tier of ["member", "business", "nonprofit"]) {
        put("Astoria", tier);
        expect(names(MEMBER)).toEqual(["Ann Example", "Fay Example"]);
        expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(200);
      }
    } finally {
      put("Greenpoint", "member");
    }
  });

  it("goes by where a keyed member's account is now, not by the file", () => {
    const names = () => roster({ db, actor: actor(MEMBER) }).members.map((m) => m.name);
    const move = (id: string, hood: string) => db.prepare("update profiles set neighborhood = ? where id = ?").run(hood, id);
    const tier = (t: string) => db.prepare("update profiles set tier = ? where id = ?").run(t, MEMBER);
    tier("guest"); // the tier that reads one constellation
    try {
      move(ANN, "Astoria");
      expect(names()).toEqual(["Fay Example"]);
      expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(404);
      move(MEMBER, "Astoria");
      expect(names()).toEqual(["Ann Example", "Fay Example"]);
      expect(serveRosterPhoto(db, actor(MEMBER), PHOTO).status).toBe(200);
    } finally {
      tier("member");
      for (const id of [ANN, MEMBER]) move(id, "Greenpoint");
    }
  });

  it("an unlisted member's photo is not given back from a revalidation either", () => {
    const first = serveRosterPhoto(db, actor(MEMBER), PHOTO);
    set(ANN, "approved", 0);
    expect(serveRosterPhoto(db, actor(MEMBER), PHOTO, new Headers({ "If-None-Match": first.headers.get("ETag")! })).status).toBe(404);
  });
});
