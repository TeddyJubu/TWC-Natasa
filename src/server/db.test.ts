import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NEIGHBORHOOD_SEED } from "@/features/neighborhoods/queries";
import { afterCommit, MIGRATIONS_DIR, migrate, openDb, tx } from "./db";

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
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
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
    for (const name of readdirSync(MIGRATIONS_DIR)) copyFileSync(join(MIGRATIONS_DIR, name), join(dir, name));
    writeFileSync(join(dir, "0090_bad.sql"), "create table half (id integer); select * from missing_table;");
    expect(() => migrate(db, dir)).toThrow(/migration 0090_bad\.sql failed: no such table: missing_table/);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
    expect(one(db, "select name from sqlite_master where name = 'half'")).toBeUndefined();
    expect(() => migrate(db, dir)).toThrow(/migration 0090_bad\.sql failed/);
  });

  it("0057 gives a ticketed event's price label its cents when the label is exactly an amount, and leaves any other text a label", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo56 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 56) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo56, name));
    migrate(db, upTo56);
    const labels: [string, string | null, string | null, number][] = [
      ["a", "$30", "$45", 0], ["b", "$12.50", "$1000", 1], ["c", "$15, Zelle", "$30.5", 1], ["d", "$1000.01", "$", 0], ["e", "$1.2.3", null, 0], ["f", "30", "$0", 0],
    ];
    for (const [uid, member, guest, door] of labels) {
      db.prepare("insert into event_settings (event_uid, access, member_price, guest_price, pay_at_door) values (?, 'ticketed', ?, ?, ?)").run(uid, member, guest, door);
    }
    db.exec("insert into event_settings (event_uid, access) values ('g', 'members')");
    migrate(db);
    expect(db.prepare("select event_uid, member_price, guest_price, member_cents, guest_cents, sell_online, pay_at_door from event_settings order by event_uid").all().map((r) => ({ ...r }))).toEqual([
      { event_uid: "a", member_price: "$30", guest_price: "$45", member_cents: 3000, guest_cents: 4500, sell_online: 0, pay_at_door: 0 },
      { event_uid: "b", member_price: "$12.50", guest_price: "$1000", member_cents: 1250, guest_cents: 100000, sell_online: 0, pay_at_door: 1 },
      { event_uid: "c", member_price: "$15, Zelle", guest_price: "$30.5", member_cents: null, guest_cents: null, sell_online: 0, pay_at_door: 1 },
      { event_uid: "d", member_price: "$1000.01", guest_price: "$", member_cents: null, guest_cents: null, sell_online: 0, pay_at_door: 0 },
      { event_uid: "e", member_price: "$1.2.3", guest_price: null, member_cents: null, guest_cents: null, sell_online: 0, pay_at_door: 0 },
      { event_uid: "f", member_price: "30", guest_price: "$0", member_cents: null, guest_cents: 0, sell_online: 0, pay_at_door: 0 },
      { event_uid: "g", member_price: null, guest_price: null, member_cents: null, guest_cents: null, sell_online: 0, pay_at_door: 0 },
    ]);
  });

  it("0057 keeps the release before it working after a rollback: its event edits clear or recompute the amounts", () => {
    const db = openDb(":memory:");
    // The event_settings writer of the release before 0057, which knows nothing of the cents or online sales.
    const legacy = (uid: string, access: string | null, member: string | null, guest: string | null, door = 0) => db.prepare(
      `insert into event_settings (event_uid, access, member_price, guest_price, pay_at_door) values (?, ?, ?, ?, ?)
       on conflict (event_uid) do update set access = excluded.access, member_price = excluded.member_price, guest_price = excluded.guest_price,
         pay_at_door = excluded.pay_at_door, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
    ).run(uid, access, member, guest, door);
    const row = (uid: string) => ({ ...db.prepare("select member_cents, guest_cents, sell_online from event_settings where event_uid = ?").get(uid) });
    db.exec("insert into event_settings (event_uid, access, member_price, guest_price, member_cents, guest_cents, sell_online) values ('a', 'ticketed', '$30', '$45', 3000, 4500, 1)");
    legacy("a", "ticketed", "$60", "$45");
    expect(row("a")).toEqual({ member_cents: 6000, guest_cents: 4500, sell_online: 1 });
    legacy("a", "ticketed", "$60", "$45", 1);
    expect(row("a")).toEqual({ member_cents: 6000, guest_cents: 4500, sell_online: 0 });
    // A price the site couldn't charge (text, or under Stripe's $0.50) takes online sales off, as this release's check would.
    for (const [member, guest] of [["$60", "$45, Zelle"], ["$0.40", "$45"], ["$60", null]] as const) {
      db.exec("update event_settings set member_price = '$30', member_cents = 3000, guest_price = '$45', guest_cents = 4500, pay_at_door = 0, sell_online = 1 where event_uid = 'a'");
      legacy("a", "ticketed", member, guest);
      expect(row("a").sell_online, `${member} ${guest}`).toBe(guest === null ? 1 : 0);
    }
    // An amount as the editor reads one, with or without its dollar sign, keeps online sales.
    for (const [member, cents] of [["60", 6000], ["60.00", 6000], ["$ 12.50", 1250], [" 7.05 ", 705], ["1000", 100000]] as const) {
      db.exec("update event_settings set member_price = '$30', member_cents = 3000, guest_price = '$45', guest_cents = 4500, pay_at_door = 0, sell_online = 1 where event_uid = 'a'");
      legacy("a", "ticketed", member, "$45");
      expect(row("a"), member).toEqual({ member_cents: cents, guest_cents: 4500, sell_online: 1 });
    }
    for (const member of ["10000", "60.5", "6.0.0", "60.000", "."]) {
      db.exec("update event_settings set member_price = '$30', member_cents = 3000, guest_price = '$45', guest_cents = 4500, pay_at_door = 0, sell_online = 1 where event_uid = 'a'");
      legacy("a", "ticketed", member, "$45");
      expect(row("a"), member).toEqual({ member_cents: null, guest_cents: 4500, sell_online: 0 });
    }
    legacy("a", "ticketed", "$60", "$45, Zelle");
    expect(row("a")).toEqual({ member_cents: 6000, guest_cents: null, sell_online: 0 });
    legacy("a", "ticketed", "Free for members", null, 0);
    expect(row("a")).toEqual({ member_cents: null, guest_cents: null, sell_online: 0 });
    db.exec("update event_settings set member_price = '$12.50', member_cents = 1250, sell_online = 1 where event_uid = 'a'");
    legacy("a", "guests", null, null);
    expect(row("a")).toEqual({ member_cents: null, guest_cents: null, sell_online: 0 });
    // This release's own writes keep the cents it sends.
    db.exec("update event_settings set access = 'ticketed', member_price = '$30', member_cents = 3000, sell_online = 1 where event_uid = 'a'");
    expect(row("a")).toEqual({ member_cents: 3000, guest_cents: null, sell_online: 1 });
  });

  it("0040 rebuilds the outbox for newsletter rows, keeping every row, its topic and the three indexes", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo39 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 39) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo39, name));
    migrate(db, upTo39);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(39);
    expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('newsletter', 'a@x.test', 's', 'b', 1, 1, 1)").run()).toThrow(/CHECK/);
    const insert = db.prepare(`insert into outbox (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic)
      values (?, 'email', ?, ?, 'A line.', ?, ?, 10, ?, ?, 1, 2, ?)`);
    insert.run(7, "ana@x.test", "Moved", "pending", 1, null, "send-failed", "event:e1");
    insert.run(9, "bo@x.test", "Hi", "sending", 2, 5, null, null);
    insert.run(12, "cy@x.test", "Bye", "capped", 0, null, "recipient-cap", null);
    const before = db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }));
    const upTo40 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 40) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo40, name));
    migrate(db, upTo40);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(40);
    expect(db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }))).toEqual(before);
    expect((db.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'outbox' order by name").all() as { name: string }[]).map((r) => r.name))
      .toEqual(["outbox_due", "outbox_recipient", "outbox_topic"]);
    db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('newsletter', 'a@x.test', 'newsletter', '{}', 'queued', 1, 1, 1)").run();
    // A release from before 0040 reads only `pending` and `sending`: a newsletter row can never be either, so after a
    // rollback it is never taken for a mail; and a mail is never `queued`.
    for (const [kind, status] of [["newsletter", "pending"], ["newsletter", "sending"], ["email", "queued"], ["email", "posting"]]) {
      expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, claimed_at, created_at, updated_at) values (?, 'a@x.test', 's', 'b', ?, 1, 1, 1, 1)").run(kind, status)).toThrow(/CHECK/);
    }
    expect(db.prepare("select count(*) as n from outbox where status = 'pending' and kind = 'newsletter'").get()).toEqual({ n: 0 });
    expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('sms', 'a@x.test', 's', 'b', 1, 1, 1)").run()).toThrow(/CHECK/);
    expect(db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', 'd@x.test', 's', 'b', 1, 1, 1) returning id").get()).toEqual({ id: 14 });
  });

  it("0076 rebuilds the inbox for event requests, keeping every row, its order and the index, and touching no other table", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo75 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 75) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo75, name));
    migrate(db, upTo75);
    const insert = db.prepare("insert into inbox_messages (id, kind, name, email, topic, business, collaboration_type, message, status, created_at) values (?, ?, 'Ana', 'ana@x.test', ?, ?, ?, ?, ?, '2026-12-01T10:00:00.000Z')");
    insert.run("b", "contact", "Press", null, null, "Line one\nLine two", "archived");
    insert.run("a", "partnership", null, "Ruiz Bakery", "host", "A room.", "new");
    insert.run("c", "partnership", null, null, "other", "Hi", "new");
    db.exec("delete from inbox_messages where id = 'a'");
    const rows = () => db.prepare("select rowid, id, kind, name, email, topic, business, collaboration_type, message, status, created_at from inbox_messages order by rowid").all().map((r) => ({ ...r }));
    const before = rows();
    const schema = (inbox: boolean) => db.prepare(`select type, name, tbl_name${inbox ? "" : ", sql"} from sqlite_master where (tbl_name = 'inbox_messages') = ? order by type, name`).all(inbox ? 1 : 0);
    const [inboxHad, othersHad] = [schema(true), schema(false)];
    // Up to 0076 only: a later migration's own tables are not this one's doing.
    const upTo76 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 76) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo76, name));
    migrate(db, upTo76);
    expect(before).toHaveLength(2);
    expect(rows()).toEqual(before);
    expect(schema(true)).toEqual(inboxHad); // its table, indexes and triggers, by name
    expect(inboxHad).toContainEqual(expect.objectContaining({ type: "index", name: "inbox_messages_status_created" }));
    expect(schema(false)).toEqual(othersHad); // so no other table's foreign key was rewritten to follow the old one
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    const event = (values: string) => () => db.exec(`insert into inbox_messages (kind, name, email, topic, business, constellation, event_type, place, guests, message) values ${values}`);
    event("('event_proposal', 'A', 'a@x.test', null, null, 'North Brooklyn', 'Panel', null, null, 'An idea')")();
    event("('event_host', 'A', 'a@x.test', null, 'Café', 'North Brooklyn', 'Panel', 'Greenpoint', '20', '')")();
    for (const refused of [
      "('event_proposal', 'A', 'a@x.test', null, null, 'North Brooklyn', 'Panel', null, null, '')",
      "('event_proposal', 'A', 'a@x.test', null, 'Café', 'North Brooklyn', 'Panel', null, null, 'An idea')",
      "('event_proposal', 'A', 'a@x.test', null, null, null, 'Panel', null, null, 'An idea')",
      "('event_host', 'A', 'a@x.test', null, null, 'North Brooklyn', 'Panel', null, null, '')",
      "('event_host', 'A', 'a@x.test', 'Press', 'Café', 'North Brooklyn', 'Panel', null, null, '')",
      "('contact', 'A', 'a@x.test', 'Press', null, 'North Brooklyn', null, null, null, 'Hi')",
      "('contact', 'A', 'a@x.test', 'Press', null, null, null, null, null, '')",
    ]) expect(event(refused), refused).toThrow(/CHECK/);
  });

  it("0042 gives every existing profile tier member, no flags, no Currently line and no card picks", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo41 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 41) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo41, name));
    migrate(db, upTo41);
    db.exec(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'Ana', 'ana@x.test', 1, '2026-01-01', '2026-01-01')`);
    migrate(db);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
    expect({ ...one<Record<string, unknown>>(db, "select tier, founding, ambassador, currently, card_prompts from profiles where id = 'u1'") })
      .toEqual({ tier: "member", founding: 0, ambassador: 0, currently: "", card_prompts: "[]" });
    expect(() => db.exec("update profiles set tier = 'gold' where id = 'u1'")).toThrow(/CHECK/);
    expect(() => db.exec(`update profiles set card_prompts = '["a","b","c","d"]' where id = 'u1'`)).toThrow(/CHECK/);
    expect(() => db.exec("insert into lexicon_tabs (user_id, tab, visibility) values ('u1', 'story', 'public')")).toThrow(/CHECK/);
    // 0060: Articles and socials has a visibility of its own; an unknown tab is still refused.
    db.exec("insert into lexicon_tabs (user_id, tab, visibility) values ('u1', 'articles', 'hidden')");
    expect(() => db.exec("insert into lexicon_tabs (user_id, tab, visibility) values ('u1', 'market', 'hidden')")).toThrow(/CHECK/);
    db.exec("delete from lexicon_tabs where user_id = 'u1'");
    db.exec(`insert into lexicon_answers (user_id, prompt, value) values ('u1', 'book', '{"kind":"title","title":"X"}')`);
    db.exec("insert into lexicon_keys (user_id, prompt, key, shown) values ('u1', 'book', 'title:x', 'X')");
    db.exec(`delete from "user" where id = 'u1'`);
    expect(one(db, "select count(*) as n from lexicon_keys")).toEqual({ n: 0 });
  });

  it("0047 gives every profile a members-only Guestbook, keeps one note per writer, and a note goes with either account", () => {
    const db = openDb(":memory:");
    for (const [id, email] of [["u1", "ana@x.test"], ["u2", "bo@x.test"]]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, '2026-01-01', '2026-01-01')`).run(id, email);
    }
    expect(one(db, "select guestbook_visibility as v from profiles where id = 'u1'")).toEqual({ v: "members" });
    expect(() => db.exec("update profiles set guestbook_visibility = 'public' where id = 'u1'")).toThrow(/CHECK/);
    expect(() => db.exec("insert into guestbook_notes (owner_id, writer_id, body) values ('u1', 'u1', 'me')")).toThrow(/CHECK/);
    expect(() => db.exec("insert into guestbook_notes (owner_id, writer_id, body) values ('u1', 'u2', '  ')")).toThrow(/CHECK/);
    expect(() => db.exec(`insert into guestbook_notes (owner_id, writer_id, body) values ('u1', 'u2', '${"x".repeat(281)}')`)).toThrow(/CHECK/);
    db.exec("insert into guestbook_notes (owner_id, writer_id, body) values ('u1', 'u2', 'Hello')");
    expect(one(db, "select status from guestbook_notes")).toEqual({ status: "pending" });
    expect(() => db.exec("insert into guestbook_notes (owner_id, writer_id, body) values ('u1', 'u2', 'Again')")).toThrow(/UNIQUE/);
    expect(() => db.exec("update guestbook_notes set status = 'shown'")).toThrow(/CHECK/);
    db.exec(`delete from "user" where id = 'u2'`);
    expect(one(db, "select count(*) as n from guestbook_notes")).toEqual({ n: 0 });
  });

  it("0060 lets Articles and socials keep a narrowed My business for a member with a social link, and keeps every tab row", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const before60 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) < 60) copyFileSync(join(MIGRATIONS_DIR, name), join(before60, name));
    migrate(db, before60);
    for (const id of ["a", "b", "c", "d"]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, '2026-01-01', '2026-01-01')`).run(id, `${id}@x.test`);
    const tab = db.prepare("insert into lexicon_tabs (user_id, tab, visibility) values (?, ?, ?)");
    const link = db.prepare(`insert into lexicon_answers (user_id, prompt, value) values (?, ?, '{"kind":"link","url":"https://example.com/x"}')`);
    tab.run("a", "business", "hidden"); link.run("a", "instagram");          // narrowed, with a link: carried over
    tab.run("b", "business", "constellation"); link.run("b", "linkedin");    // the same, constellation only
    tab.run("c", "business", "hidden"); tab.run("c", "story", "hidden");     // narrowed, no link: the tab keeps its default
    tab.run("d", "business", "everyone"); link.run("d", "instagram");        // not narrowed: nothing to carry
    migrate(db);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
    expect(db.prepare("select user_id, tab, visibility from lexicon_tabs order by user_id, tab").all().map((r) => ({ ...r }))).toEqual([
      { user_id: "a", tab: "articles", visibility: "hidden" }, { user_id: "a", tab: "business", visibility: "hidden" },
      { user_id: "b", tab: "articles", visibility: "constellation" }, { user_id: "b", tab: "business", visibility: "constellation" },
      { user_id: "c", tab: "business", visibility: "hidden" }, { user_id: "c", tab: "story", visibility: "hidden" },
      { user_id: "d", tab: "business", visibility: "everyone" },
    ]);
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    db.exec(`delete from "user" where id = 'a'`);
    expect(one(db, "select count(*) as n from lexicon_tabs where user_id = 'a'")).toEqual({ n: 0 });
  });

  it("0041 rebuilds the outbox for a Beehiiv deletion, keeping every row of a populated 0040 database, its topic and the three indexes", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo40 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 40) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo40, name));
    migrate(db, upTo40);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(40);
    expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('unsubscribe', 'a@x.test', 's', '{}', 'erase_queued', 1, 1, 1)").run()).toThrow(/CHECK/);
    const insert = db.prepare(`insert into outbox (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic)
      values (?, ?, ?, ?, ?, ?, ?, 10, ?, ?, 1, 2, ?)`);
    insert.run(7, "email", "ana@x.test", "Moved", "A line.", "pending", 1, null, "send-failed", "event:e1");
    insert.run(9, "email", "bo@x.test", "Hi", "A line.", "sending", 2, 5, null, null);
    insert.run(10, "newsletter", "cy@x.test", "newsletter", "{}", "queued", 0, null, null, null);
    insert.run(11, "newsletter", "di@x.test", "newsletter", "{}", "posting", 1, 5, null, null);
    insert.run(12, "email", "ed@x.test", "Bye", "A line.", "capped", 0, null, "recipient-cap", null);
    insert.run(13, "newsletter", "fe@x.test", "newsletter", "{}", "failed", 6, null, "send-failed", null);
    const before = db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }));
    migrate(db);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
    expect(db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }))).toEqual(before.map((r) => ({ ...r, headers: null, look: null, from_addr: null }))); // 0068, 0072 and 0083 add the headers, look and from_addr columns, empty on each row
    expect((db.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'outbox' order by name").all() as { name: string }[]).map((r) => r.name))
      .toEqual(["outbox_due", "outbox_recipient", "outbox_topic"]);
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('unsubscribe', 'a@x.test', 'unsubscribe', '{}', 'erase_queued', 1, 1, 1)").run();
    db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, claimed_at, created_at, updated_at) values ('unsubscribe', 'b@x.test', 'unsubscribe', '{}', 'erasing', 1, 1, 1, 1)").run();
    // A release from before 0041 claims only `pending` and `queued`: a deletion is never either, and no other kind takes its statuses.
    for (const [kind, status] of [["unsubscribe", "pending"], ["unsubscribe", "queued"], ["unsubscribe", "posting"], ["email", "erase_queued"], ["newsletter", "erasing"]]) {
      expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, claimed_at, created_at, updated_at) values (?, 'a@x.test', 's', 'b', ?, 1, 1, 1, 1)").run(kind, status)).toThrow(/CHECK/);
    }
    expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, next_at, created_at, updated_at) values ('unsubscribe', 'a@x.test', 's', 'b', 'erasing', 1, 1, 1)").run()).toThrow(/CHECK/);
    expect(db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', 'd@x.test', 's', 'b', 1, 1, 1) returning id").get()).toEqual({ id: 16 });
  });

  it("0078 rebuilds the outbox for a suppressed recipient, keeping every row, its columns, the three indexes and the weekly trigger", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo77 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 77) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo77, name));
    migrate(db, upTo77);
    expect(() => db.prepare("insert into outbox (kind, recipient, subject, body, status, last_error, next_at, created_at, updated_at) values ('email', 'a@x.test', 's', 'b', 'failed', 'suppressed', 1, 1, 1)").run()).toThrow(/CHECK/);
    const insert = db.prepare(`insert into outbox (id, kind, recipient, subject, body, status, attempts, next_at, claimed_at, last_error, created_at, updated_at, topic, headers, look)
      values (?, ?, ?, 'S', 'A line.', ?, ?, 10, ?, ?, 1, 2, ?, ?, ?)`);
    insert.run(7, "email", "ana@x.test", "pending", 4, null, "send-failed", "welcome:a1", '{"References":"<a@x.test>"}', '{"kind":"welcome"}');
    insert.run(9, "email", "bo@x.test", "sending", 2, 5, null, "weekly:2026-50", null, null);
    insert.run(10, "newsletter", "cy@x.test", "queued", 0, null, null, null, null, null);
    insert.run(11, "unsubscribe", "di@x.test", "erase_queued", 0, null, null, null, null, null);
    const before = db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }));
    migrate(db);
    expect(one<{ user_version: number }>(db, "pragma user_version").user_version).toBe(89);
    expect(db.prepare("select * from outbox order by id").all().map((r) => ({ ...r }))).toEqual(before.map((r) => ({ ...r, from_addr: null })));
    expect((db.prepare("select name from sqlite_master where type = 'index' and tbl_name = 'outbox' order by name").all() as { name: string }[]).map((r) => r.name))
      .toEqual(["outbox_due", "outbox_recipient", "outbox_topic"]);
    expect(one(db, "select name from sqlite_master where type = 'trigger' and name = 'weekly_email_unapproved'")).toEqual({ name: "weekly_email_unapproved" });
    expect(db.prepare("pragma foreign_key_check").all()).toEqual([]);
    db.prepare("update outbox set status = 'failed', claimed_at = null, last_error = 'suppressed' where id = 9").run();
    expect(() => db.prepare("update outbox set last_error = 'bounced' where id = 9").run()).toThrow(/CHECK/);
    expect(db.prepare("insert into outbox (kind, recipient, subject, body, next_at, created_at, updated_at) values ('email', 'e@x.test', 's', 'b', 1, 1, 1) returning id").get()).toEqual({ id: 12 });
  });

  it("0074 keeps every imported record, with no photo, and takes only a waiting folder's path", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo73 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 73) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo73, name));
    migrate(db, upTo73);
    db.prepare("insert into legacy_members (legacy_id, email, full_name) values ('L1', 'old@x.test', 'Olga')").run();
    migrate(db);
    expect({ ...one<Record<string, unknown>>(db, "select legacy_id, full_name, photo_path from legacy_members") }).toEqual({ legacy_id: "L1", full_name: "Olga", photo_path: null });
    const set = (path: string) => db.prepare("update legacy_members set photo_path = ?").run(path);
    expect(() => set("some-account/avatar-1.png")).toThrow(/CHECK/);
    expect(set("waiting-ab12/avatar-1.png").changes).toBe(1);
  });

  it("0080 keeps every application, with no photo, and takes only a waiting folder's path", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("pragma foreign_keys = on");
    const upTo79 = mkdtempSync(join(tmpdir(), "twc-mig-"));
    for (const name of readdirSync(MIGRATIONS_DIR)) if (Number(name.slice(0, 4)) <= 79) copyFileSync(join(MIGRATIONS_DIR, name), join(upTo79, name));
    migrate(db, upTo79);
    db.prepare("insert into applications (id, email, full_name, status) values ('a1', 'nia@x.test', 'Nia', 'approved')").run();
    migrate(db);
    expect({ ...one<Record<string, unknown>>(db, "select id, full_name, status, photo_path from applications") }).toEqual({ id: "a1", full_name: "Nia", status: "approved", photo_path: null });
    const set = (path: string) => db.prepare("update applications set photo_path = ?").run(path);
    expect(() => set("some-account/avatar-1.png")).toThrow(/CHECK/);
    expect(set("waiting-ab12/avatar-1.png").changes).toBe(1);
  });

  it("0081 takes a portfolio photo in her folder with words for it, and it goes with her account", () => {
    const db = openDb(":memory:");
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'X', 'x@x.test', 1, '2026-01-01', '2026-01-01')`).run();
    const add = (path: string, alt: string) => db.prepare("insert into portfolio_photos (user_id, path, alt) values ('u1', ?, ?)").run(path, alt);
    expect(() => add("u1/avatar-1.png", "A room")).toThrow(/CHECK/);
    for (const alt of ["", "  ", "x".repeat(161)]) expect(() => add("u1/portfolio-1.png", alt)).toThrow(/CHECK/);
    add("u1/portfolio-1.png", "A room");
    expect(() => add("u1/portfolio-1.png", "Twice")).toThrow(/UNIQUE/);
    db.exec(`delete from "user" where id = 'u1'`);
    expect(one<{ n: number }>(db, "select count(*) as n from portfolio_photos").n).toBe(0);
  });

  it("0082 takes a cover image in her own folder only, and none to begin with", () => {
    const db = openDb(":memory:");
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values ('u1', 'X', 'x@x.test', 1, '2026-01-01', '2026-01-01')`).run();
    const cover = () => one<{ cover_path: string | null }>(db, "select cover_path from profiles where id = 'u1'").cover_path;
    const set = (path: string | null) => db.prepare("update profiles set cover_path = ? where id = 'u1'").run(path);
    expect(cover()).toBeNull();
    for (const path of ["u2/cover-1.png", "u1x/cover-1.png", "cover-1.png", ""]) expect(() => set(path)).toThrow(/CHECK/);
    set("u1/cover-1.png");
    expect(cover()).toBe("u1/cover-1.png");
    expect(set(null).changes).toBe(1);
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

  it("afterCommit waits for the outermost commit, and a rollback, an error or a dry run forgets it", () => {
    const db = openDb(":memory:");
    const ran: string[] = [];
    const step = (name: string) => () => { ran.push(`${name}${db.isTransaction ? " inside" : ""}`); };
    afterCommit(db, step("alone"));
    tx(db, () => { tx(db, () => afterCommit(db, step("nested"))); afterCommit(db, step("outer")); expect(ran).toEqual(["alone"]); });
    expect(ran).toEqual(["alone", "nested", "outer"]);
    tx(db, () => afterCommit(db, step("dry run")), "rollback");
    expect(() => tx(db, () => { afterCommit(db, step("failed")); throw new Error("no"); })).toThrow("no");
    tx(db, () => undefined); // nothing left over for the next one
    expect(ran).toHaveLength(3);
  });

  it("afterCommit: a step that fails is a log line, the change stands and the other steps run", () => {
    const db = openDb(":memory:");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const ran = vi.fn();
    try {
      tx(db, () => { db.prepare("update catalogue_seq set last = 60").run(); afterCommit(db, () => { throw new Error("a path, not to be logged"); }); afterCommit(db, ran); });
      expect(logged.mock.calls).toEqual([["[db] a step after a commit failed:", "Error"]]);
    } finally {
      logged.mockRestore();
    }
    expect(ran).toHaveBeenCalledTimes(1);
    expect(one<{ last: number }>(db, "select last from catalogue_seq").last).toBe(60);
  });
});
