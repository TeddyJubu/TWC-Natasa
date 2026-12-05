import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NEIGHBORHOOD_SEED } from "@/features/neighborhoods/queries";
import { migrate, openDb, tx } from "./db";

const one = <T,>(db: ReturnType<typeof openDb>, sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;

describe("database", () => {
  it("keeps only an https RSVP link and a plain Luma id, and no id without a link (0024)", () => {
    const db = openDb(":memory:");
    const put = (url: string | null, luma: string | null) =>
      db.prepare("insert into event_settings (event_uid, rsvp_url, luma_id) values ('e', ?, ?) on conflict (event_uid) do update set rsvp_url = excluded.rsvp_url, luma_id = excluded.luma_id").run(url, luma);
    for (const [url, luma] of [[null, null], ["https://partiful.com/e/a", null], ["https://luma.com/a", "evt-Ab1"]] as const) expect(() => put(url, luma)).not.toThrow();
    for (const [url, luma] of [["javascript:alert(1)", null], ["http://luma.com/a", null], [null, "evt-Ab1"], ["https://luma.com/a", "evt-"], ["https://luma.com/a", "evt-a/b"]] as const) {
      expect(() => put(url, luma), `${url} ${luma}`).toThrow(/CHECK/);
    }
  });

  it("migrates a fresh database to the newest user_version, with foreign keys on", () => {
    const db = openDb(":memory:");
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(28);
    expect(one<{ foreign_keys: number }>(db, "pragma foreign_keys").foreign_keys).toBe(1);
    expect(one<{ busy_timeout?: number; timeout?: number }>(db, "pragma busy_timeout")).toEqual({ timeout: 5000 });
  });

  it("opens a file database in WAL mode", () => {
    const db = openDb(join(mkdtempSync(join(tmpdir(), "twc-db-")), "twc.db"));
    expect(one<{ journal_mode: string }>(db, "pragma journal_mode").journal_mode).toBe("wal");
  });

  it("seeds the same seven neighborhoods and colors as the bundled fallback", () => {
    const db = openDb(":memory:");
    const rows = db.prepare("select slug, name, color, active from neighborhoods order by sort_order").all();
    expect(rows).toEqual(NEIGHBORHOOD_SEED.map(({ slug, name, color }) => ({ slug, name, color, active: 1 })));
  });

  it("applies only migrations newer than user_version, and rolls back a failing one", () => {
    const db = openDb(":memory:");
    const dir = mkdtempSync(join(tmpdir(), "twc-mig-"));
    writeFileSync(join(dir, "0001_init.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0002_inbox.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0003_member_links.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0004_legacy_import.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0005_custom_forms.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0006_admin_notes.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0007_admin_actions.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0008_spotlight_answers.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0009_logged_actions.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0010_forms_state.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0011_form_copy.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0012_card_color.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0013_feed.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0014_feed_indexes.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0015_form_schedule.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0016_events_wording.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0017_contact_wording.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0018_north_brooklyn_neighborhoods.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0019_application_draft.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0020_eve.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0021_event_waitlist.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0022_event_spot_alerts.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0023_event_settings.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0024_event_rsvp_place.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0025_calendar_feeds.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0026_event_version.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0027_application_review_guard.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0028_application_closed_as.sql"), "this would fail if it ran again");
    writeFileSync(join(dir, "0029_bad.sql"), "create table half (id integer); select * from missing_table;");
    expect(() => migrate(db, dir)).toThrow(/0029_bad\.sql/);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(28);
    expect(one(db, "select name from sqlite_master where name = 'half'")).toBeUndefined();
    expect(() => migrate(db, dir)).toThrow(/0029/);
  });

  it("0018 adds the North Brooklyn neighborhoods after any others, and leaves a row an admin already made", () => {
    const db = openDb(":memory:");
    const sql = readFileSync(new URL("../../db/migrations/0018_north_brooklyn_neighborhoods.sql", import.meta.url), "utf8");
    db.exec("delete from neighborhoods where slug in ('greenpoint', 'williamsburg', 'bushwick')");
    db.exec("insert into neighborhoods (slug, name, color, sort_order) values ('bayside', 'Bayside', '#123456', 40), ('wburg', 'Williamsburg', '#654321', 41)");
    db.exec(sql);
    expect(db.prepare("select slug, color from neighborhoods where sort_order >= 40 order by sort_order").all().map((r) => ({ ...r }))).toEqual([
      { slug: "bayside", color: "#123456" }, { slug: "wburg", color: "#654321" }, { slug: "greenpoint", color: "#737a4e" }, { slug: "bushwick", color: "#b85a45" },
    ]);
  });

  it("0014: a profile's feed loves and replies are found by index, not a scan, when she is deleted or counted", () => {
    const db = openDb(":memory:");
    const plan = (sql: string) => (db.prepare(`explain query plan ${sql}`).all("x") as { detail: string }[]).map((r) => r.detail).join("; ");
    expect(plan("select count(*) from feed_loves where member_id = ?")).toMatch(/USING (COVERING )?INDEX feed_loves_member/);
    expect(plan("select count(*) from feed_replies where author_id = ?")).toMatch(/USING (COVERING )?INDEX feed_replies_author/);
  });

  it("0011: wording rows belong to one of the four public forms, one per default text, plain and bounded", () => {
    const db = openDb(":memory:");
    const add = (form: string, original: string, value: string) => () => db.prepare("insert into form_copy (form, original, value) values (?, ?, ?)").run(form, original, value);
    add("contact", "Send message", "Send it")();
    expect(add("contact", "Send message", "Again")).toThrow(/UNIQUE|constraint/);
    expect(add("spotlight", "Send message", "x")).toThrow(/CHECK/);
    expect(add("contact", "", "x")).toThrow(/CHECK/);
    expect(add("contact", "x".repeat(401), "x")).toThrow(/CHECK/);
    expect(add("contact", "Message", "")).toThrow(/CHECK/);
    expect(add("contact", "Message", "x".repeat(2001))).toThrow(/CHECK/);
  });

  it("0010: seeds application and review open; only those kinds; message ≤ 1,000", () => {
    const db = openDb(":memory:");
    const rows = db.prepare("select kind, open, message from forms_state order by kind").all();
    expect(rows).toEqual([
      { kind: "application", open: 1, message: "" },
      { kind: "review", open: 1, message: "" },
    ]);
    expect(() => db.prepare("insert into forms_state (kind) values ('spotlight')").run()).toThrow(/CHECK/);
    expect(() => db.prepare("update forms_state set message = ? where kind = 'application'").run("x".repeat(1001))).toThrow(/CHECK/);
  });

  it("0009: a logged action needs exactly one subject, a known kind and a calendar date shape", () => {
    const db = openDb(":memory:");
    const uid = "00000000-0000-4000-8000-0000000000aa";
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'A', 'a@x.test', 1, ?, ?)`).run(uid, now, now);
    const appId = (db.prepare("insert into applications (email, full_name, neighborhood, answers) values ('x@x.test', 'X', '', '{}') returning id").get() as { id: string }).id;
    const ok = () => db.prepare("insert into logged_actions (application_id, kind, action_date, note) values (?, 'call', '2026-11-09', '')").run(appId);
    ok();
    expect(() => db.prepare("insert into logged_actions (kind, action_date) values ('call', '2026-11-09')").run()).toThrow(/CHECK/);
    expect(() => db.prepare("insert into logged_actions (application_id, member_id, kind, action_date) values (?, ?, 'call', '2026-11-09')").run(appId, uid)).toThrow(/CHECK/);
    expect(() => db.prepare("insert into logged_actions (application_id, kind, action_date) values (?, 'tea', '2026-11-09')").run(appId)).toThrow(/CHECK/);
    expect(() => db.prepare("insert into logged_actions (application_id, kind, action_date) values (?, 'call', '9 Nov 2026')").run(appId)).toThrow(/CHECK/);
  });

  it("enforces foreign keys and CHECK constraints", () => {
    const db = openDb(":memory:");
    expect(() => db.prepare("insert into profiles (id) values ('nobody')").run()).toThrow(/FOREIGN KEY/);
    expect(() => db.prepare("insert into neighborhoods (slug, name, color) values ('Bad Slug', 'X', '#000000')").run()).toThrow(/CHECK/);
    expect(() => db.prepare("insert into neighborhoods (slug, name, color) values ('ok', 'X', 'red')").run()).toThrow(/CHECK/);
  });

  it("0008: a Spotlight answer needs a link or an old record id, a name and an object of answers", () => {
    const db = openDb(":memory:");
    const add = (legacy: string | null, name: string, answers: string) =>
      db.prepare("insert into spotlight_answers (legacy_id, full_name, answers) values (?, ?, ?)").run(legacy, name, answers);
    expect(() => add(null, "Bea", "{}")).toThrow(/CHECK/);
    expect(() => add("old-1", "", "{}")).toThrow(/CHECK/);
    expect(() => add("old-1", "Bea", "[]")).toThrow(/CHECK/);
    add("old-1", "Bea", "{}");
    expect(() => add("old-1", "Bea", "{}")).toThrow(/UNIQUE/);
    expect(() => db.prepare("insert into spotlight_answers (link_id, full_name, answers) values ('nope', 'Bea', '{}')").run()).toThrow(/FOREIGN KEY/);
  });

  it("tx commits, or rolls back on error", () => {
    const db = openDb(":memory:");
    tx(db, () => db.prepare("update catalogue_seq set last = 20").run());
    expect(() => tx(db, () => { db.prepare("update catalogue_seq set last = 99").run(); throw new Error("no"); })).toThrow("no");
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(20);
  });

  it("tx joins a transaction it opened itself", () => {
    const db = openDb(":memory:");
    expect(() => tx(db, () => {
      tx(db, () => db.prepare("update catalogue_seq set last = 30").run());
      throw new Error("outer");
    })).toThrow("outer");
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).not.toBe(30);
    tx(db, () => tx(db, () => db.prepare("update catalogue_seq set last = 31").run()));
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(31);
  });

  it("tx refuses a transaction it did not open, runs nothing, and works again once that one ends", () => {
    const db = openDb(":memory:");
    let called = false;
    const write = () => { called = true; return db.prepare("update catalogue_seq set last = 40").run(); };
    db.exec("begin");
    expect(() => tx(db, write)).toThrow(/did not open/);
    expect(called).toBe(false);
    expect(db.isTransaction).toBe(true); // the other transaction is left as it was
    db.exec("rollback");
    tx(db, write);
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(40);
  });

  it("tx refuses a callback that returns a promise and keeps none of its writes", async () => {
    const db = openDb(":memory:");
    const before = one<{ last: number }>(db, "select last from catalogue_seq").last;
    const later = async () => { db.prepare("update catalogue_seq set last = 60").run(); await Promise.resolve(); };
    // @ts-expect-error an async callback does not typecheck
    expect(() => tx(db, later)).toThrow(/synchronous/);
    expect(db.isTransaction).toBe(false);
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(before);
    // @ts-expect-error nor does one inside another transaction
    expect(() => tx(db, () => tx(db, later))).toThrow(/synchronous/);
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(before);
  });

  it("a refused callback that fails after its await doesn't become an unhandled rejection", async () => {
    const db = openDb(":memory:");
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const failsLater = (async () => { await Promise.resolve(); throw new Error("after the await"); }) as unknown as () => void;
      expect(() => tx(db, failsLater)).toThrow(/synchronous/);
      await new Promise((done) => setTimeout(done, 20));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("tx can run everything and keep nothing, for a dry run, but never inside another transaction", () => {
    const db = openDb(":memory:");
    const before = one<{ last: number }>(db, "select last from catalogue_seq").last;
    expect(tx(db, () => (db.prepare("update catalogue_seq set last = 50").run(), "report"), "rollback")).toBe("report");
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(before);
    expect(db.isTransaction).toBe(false);
    expect(() => tx(db, () => tx(db, () => 1, "rollback"))).toThrow(/dry run/);
  });
});
