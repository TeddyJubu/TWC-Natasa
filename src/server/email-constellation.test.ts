// Which constellation an email belongs to, so which banner it wears (email-constellation.ts; docs/agents/notifications.md,
// "The banner"): the rule per kind, and notify() and notifyAdmins() applying it on a real database. Nothing here changes
// who is emailed or when: only the look stored beside each row.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KINDS, type Kind } from "@/features/notifications/catalogue";
import { openDb, type DB } from "./db";
import { CONSTELLATION_KINDS, constellationFor } from "./email-constellation";
import { notify, notifyAdmins, setEmailChoice } from "./notify";

describe("constellationFor", () => {
  it("is one table of real kinds: the three alerts about an application or an event request, and a member's own constellation's two", () => {
    expect(CONSTELLATION_KINDS).toEqual({
      "admin.application": "subject", "admin.event_proposal": "subject", "admin.event_host": "subject",
      "community.new_member": "own", "community.new_event": "own",
    });
    for (const kind of Object.keys(CONSTELLATION_KINDS)) expect(Object.hasOwn(KINDS, kind), kind).toBe(true);
  });

  it("gives an alert its subject's constellation to whoever reads it, and a member's own constellation's mail only to a reader of one", () => {
    for (const reader of ["all", "one", "unknown"] as const) expect(constellationFor("admin.application", "wq", reader), reader).toBe("wq");
    expect(constellationFor("community.new_event", "wq", "one")).toBe("wq");
    expect(constellationFor("community.new_event", "wq", "all")).toBeUndefined();
    expect(constellationFor("community.new_event", "wq", "unknown")).toBeUndefined();
    expect(constellationFor("community.new_member", "nb")).toBeUndefined();
    expect(constellationFor("admin.application", undefined, "one")).toBeUndefined();
  });

  it("leaves every other kind the club's: account, money, decisions, replies, events, summaries, automations", () => {
    for (const kind of (Object.keys(KINDS) as Kind[]).filter((k) => !Object.hasOwn(CONSTELLATION_KINDS, k))) {
      expect(constellationFor(kind, "wq", "one"), kind).toBeUndefined();
    }
  });
});

describe("what notify() and notifyAdmins() store", () => {
  let db: DB;
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const person = (id: string, email: string, tier = "member") => {
    run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, '2026-01-01', '2026-01-01')`, id, id, email);
    run("update profiles set status = 'approved', full_name = ?, neighborhood = 'Astoria', tier = ? where id = ?", id, tier, id);
    setEmailChoice(db, id, "community", "now");
    setEmailChoice(db, id, "replies", "now");
  };
  const looks = () => (db.prepare("select recipient, look from outbox order by id").all() as { recipient: string; look: string | null }[]).map((r) => [r.recipient, r.look ? JSON.parse(r.look) : null]);
  const event = (to: string) => ({ kind: "community.new_event" as const, to, subject: "New in Western Queens: Winter walk", text: "Hi Ana,\n\nWinter walk is on the calendar.\n", constellation: "wq" as const });

  beforeEach(() => {
    vi.stubEnv("NOTIFY_NEW", "on");
    vi.stubEnv("ADMIN_ALERT_TO", "");
    db = openDb(":memory:");
    person("ana", "ana@x.test");
    person("bea", "bea@x.test", "business");
    person("cy", "cy@x.test", "nonprofit");
    person("ada", "ada@x.test");
    run("insert into user_roles (user_id, role) values ('ada', 'admin')");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("puts a Member's own constellation on her mail, and the club's banner on a reader of all five: Business, Nonprofit and an admin", () => {
    for (const to of ["ana@x.test", "bea@x.test", "cy@x.test", "ada@x.test"]) expect(notify(db, event(to)), to).toBe(true);
    expect(looks()).toEqual([
      ["ana@x.test", { kind: "community.new_event", constellation: "wq" }],
      ["bea@x.test", { kind: "community.new_event" }],
      ["cy@x.test", { kind: "community.new_event" }],
      ["ada@x.test", { kind: "community.new_event" }],
    ]);
  });

  it("wears none for an address with no account, and none for a kind that isn't about one constellation, whatever is offered", () => {
    expect(notify(db, event("nobody@x.test"))).toBe(false); // an address with no account is sent no optional kind at all
    expect(notify(db, { kind: "feed.reply", to: "ana@x.test", userId: "ana", subject: "Bea replied", text: "Hi Ana,\n", constellation: "wq" })).toBe(true);
    expect(looks()).toEqual([["ana@x.test", { kind: "feed.reply" }]]);
  });

  it("keeps an application's or an event request's alert in its constellation for every admin, and drops one offered for any other alert", () => {
    expect(notifyAdmins(db, { kind: "admin.application", subject: "New application: Rosa", text: "Rosa applied.", constellation: "nb" })).toBe(true);
    expect(notifyAdmins(db, { kind: "admin.event_host", subject: "Offer to host", text: "A bar.", constellation: "downtown" })).toBe(true);
    expect(notifyAdmins(db, { kind: "admin.contact", subject: "Contact form", text: "Hello.", constellation: "sb" })).toBe(true);
    expect(notifyAdmins(db, { kind: "admin.summary", subject: "This morning", text: "Waiting." })).toBe(true);
    expect(looks().map(([, look]) => look)).toEqual([
      { kind: "admin.application", constellation: "nb" }, { kind: "admin.event_host", constellation: "downtown" },
      { kind: "admin.contact" }, { kind: "admin.summary" },
    ]);
  });
});
