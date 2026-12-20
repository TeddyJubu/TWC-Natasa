// Notifications (TWCN-19) on a real database: the one default table, what notify() sends to whom, the admin alerts'
// recipients, Account → Notifications reading the same table, the one-click unsubscribe, and that every sender goes
// through notify.ts.
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { decide, emailChoice, notify, notifyAdmins, setEmailChoice } from "@/server/notify";
import { runOutbox } from "@/server/outbox";
import { readUnsubscribeToken, unsubscribeToken } from "@/server/unsubscribe";
import { ADMIN_GROUPS, DEFAULTS, KINDS, MEMBER_GROUPS, bellOf, defaultEmail, groupOf, groupRings, isRequired, type Group, type Kind } from "./catalogue";
import { notificationsView, setNotificationPref, unsubscribe, unsubscribeRequest } from "./prefs.server";
import { BELL_KEEP_DAYS, BELL_SHOWN, bellView, markBellRead, pruneBell } from "./bell.server";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ANA, PEN, DEE, ADA, ODE] = ["a1", "b1", "c1", "d1", "e1"].map(id);
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const user = (who: string, status: "approved" | "pending" | "declined" = "approved") => {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'N', ?, 1, '2026-01-01', '2026-01-01')`, who, `${who}@x.test`);
  run("update profiles set status = ? where id = ?", status, who);
};
const admin = (who: string) => { user(who); run("insert into user_roles (user_id, role) values (?, 'admin')", who); };
const rows = () => db.prepare("select recipient, subject, body, headers from outbox order by id").all() as { recipient: string; subject: string; body: string; headers: string | null }[];
const mail = (kind: Kind, to: string, userId?: string) => ({ kind, to: `${to}@x.test`, userId, subject: "Hello", text: "A line." });

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  db = openDb(":memory:");
  user(ANA);
  user(PEN, "pending");
  user(DEE, "declined");
  admin(ADA);
  admin(ODE);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the default table", () => {
  it("puts every kind in a group, offers each group its default, and keeps required groups at once", () => {
    for (const kind of Object.keys(KINDS) as Kind[]) expect([...MEMBER_GROUPS, ...ADMIN_GROUPS]).toContain(groupOf(kind));
    for (const g of [...MEMBER_GROUPS, ...ADMIN_GROUPS] as Group[]) {
      expect(DEFAULTS[g].modes, g).toContain(DEFAULTS[g].email);
      if (DEFAULTS[g].emailWithClubInbox) expect(DEFAULTS[g].modes, g).toContain(DEFAULTS[g].emailWithClubInbox);
      if (DEFAULTS[g].required && !g.startsWith("admin_")) expect(DEFAULTS[g].modes, g).toEqual(["now"]);
    }
  });
  it("sends today's mail at once by default: nobody who never chose loses one", () => {
    for (const g of ["messages", "events", "community"] as const) expect(defaultEmail(g, false)).not.toBe("off");
    for (const g of ["admin_decisions", "admin_messages"] as const) {
      expect(defaultEmail(g, false)).toBe("now");
      expect(defaultEmail(g, true)).toBe("off");
    }
  });
});

describe("notify", () => {
  it("sends a required kind to anyone, plainly", () => {
    for (const who of [ANA, PEN, DEE]) expect(notify(db, mail("decision.decline", who, who))).toBe(true);
    expect(notify(db, mail("payment.failed", "nobody"))).toBe(true);
    expect(rows().every((r) => r.headers === null && !r.body.includes("unsubscribe"))).toBe(true);
  });

  it("sends an optional kind to an approved member with her group's one-click unsubscribe, in the body and the RFC 8058 headers", () => {
    expect(notify(db, mail("message.coffee", ANA, ANA))).toBe(true);
    const [row] = rows();
    const headers = JSON.parse(row!.headers!) as Record<string, string>;
    expect(headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    const link = /^<https:\/\/club\.test\/api\/unsubscribe\?t=([^>]+)>$/.exec(headers["List-Unsubscribe"]!);
    expect(readUnsubscribeToken(decodeURIComponent(link![1]!))).toEqual({ userId: ANA, group: "messages" });
    expect(row!.body).toContain(`https://club.test/unsubscribe#t=${unsubscribeToken(ANA, "messages")}`);
    expect(row!.body).toContain("https://club.test/account/notifications");
    expect(row!.body).not.toContain(`${ANA}@x.test`);
  });

  it("finds her account by the address when the caller doesn't name it", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', 'off', 1)", ANA);
    expect(notify(db, mail("event.changed", ANA))).toBe(false);
    expect(notify(db, mail("event.changed", ANA.toUpperCase()))).toBe(false);
  });

  it("sends nothing in a group she turned off, and still sends that group's required kind", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', 'off', 1)", ANA);
    expect(notify(db, mail("event.cancelled", ANA, ANA))).toBe(false);
    expect(notify(db, mail("event.cancelled_paid", ANA, ANA))).toBe(true);
    expect(rows()).toHaveLength(1);
  });

  it("gives a pending or declined account, or an address with no account, only what she asked for", () => {
    for (const who of [PEN, DEE]) {
      expect(decide(db, { kind: "message.introduction", to: `${who}@x.test`, userId: who })).toEqual({ send: false });
      expect(decide(db, { kind: "community.weekly_question", to: `${who}@x.test` })).toEqual({ send: false });
      expect(decide(db, { kind: "event.changed", to: `${who}@x.test` })).toEqual({ send: true, unsubscribe: null });
    }
    expect(decide(db, { kind: "event.cancelled", to: "guest@x.test" })).toEqual({ send: true, unsubscribe: null });
    expect(decide(db, { kind: "message.lead", to: "guest@x.test" })).toEqual({ send: false });
  });

  it("reads a row with no email choice as the default, and a cleared choice leaves no row (another channel's column may hold one)", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'events', null, 1)", ANA);
    expect(emailChoice(db, ANA, "events")).toBe(defaultEmail("events", false));
    expect(notify(db, mail("event.changed", ANA, ANA))).toBe(true);
    setEmailChoice(db, ANA, "events", "off");
    expect(notify(db, mail("event.changed", ANA, ANA))).toBe(false);
    setEmailChoice(db, ANA, "events", null);
    expect(db.prepare("select count(*) as n from notification_prefs where user_id = ?").get(ANA)).toEqual({ n: 0 });
  });

  it("throws when the row can't be stored, so the change it announces rolls back with it", () => {
    expect(() => notify(db, { ...mail("decision.welcome", "x"), to: "x" })).toThrow();
  });

  it("hands the stored headers to the sender", async () => {
    notify(db, mail("message.lead", ANA, ANA));
    const sent: unknown[] = [];
    await runOutbox(db, { send: async (m) => { sent.push(m); return { sent: true }; } });
    expect(sent).toEqual([expect.objectContaining({ to: `${ANA}@x.test`, headers: expect.objectContaining({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }) })]);
  });

  it("puts no List-Unsubscribe header on an http APP_URL (Cloudflare allows only https), and keeps the body's link", () => {
    vi.stubEnv("APP_URL", "http://localhost:8080");
    notify(db, mail("message.coffee", ANA, ANA));
    expect(rows()[0]!.headers).toBeNull();
    expect(rows()[0]!.body).toContain("http://localhost:8080/unsubscribe#t=");
  });
});

describe("notifyAdmins", () => {
  const alert = (kind: "admin.application" | "admin.money") => ({ kind, subject: "S", text: "T" });
  const to = () => rows().map((r) => r.recipient);

  it("without a club inbox: every admin, as today, each copy of an optional group with her own unsubscribe", () => {
    expect(notifyAdmins(db, alert("admin.application"))).toBe(true);
    expect(to()).toEqual([`${ADA}@x.test`, `${ODE}@x.test`]);
    expect(rows().every((r) => r.body.includes("/unsubscribe#t=") && r.headers)).toBe(true);
  });

  it("without a club inbox: an admin who turned a group off gets none, but money alerts reach every admin plainly", () => {
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'admin_decisions', 'off', 1), (?, 'admin_money', 'off', 1)", ADA, ADA);
    notifyAdmins(db, alert("admin.application"));
    expect(to()).toEqual([`${ODE}@x.test`]);
    run("delete from outbox");
    notifyAdmins(db, alert("admin.money"));
    expect(to()).toEqual([`${ADA}@x.test`, `${ODE}@x.test`]);
    expect(rows().every((r) => r.headers === null)).toBe(true);
  });

  it("with a club inbox: the inbox, whatever anyone chose; an admin's own copy only when she turned it on; one mail per address", () => {
    vi.stubEnv("ADMIN_ALERT_TO", `club@x.test, ${ODE}@x.test`);
    notifyAdmins(db, alert("admin.money"));
    expect(to()).toEqual(["club@x.test", `${ODE}@x.test`]);
    expect(rows().every((r) => r.headers === null)).toBe(true);
    run("delete from outbox");
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'admin_money', 'now', 1)", ADA);
    notifyAdmins(db, alert("admin.money"));
    expect(to()).toEqual(["club@x.test", `${ODE}@x.test`, `${ADA}@x.test`]);
    expect(rows()[2]!.body).toContain("/unsubscribe#t=");
  });

  it("logs a recipient that can't be stored by its place, never the address, and queues the others", () => {
    vi.stubEnv("ADMIN_ALERT_TO", "x, inbox@club.test");
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
    expect(notifyAdmins(db, alert("admin.money"))).toBe(true);
    expect(to()).toEqual(["inbox@club.test"]);
    expect(lines).toEqual(["[notify] admin alert to recipient 1 of 2 not queued: Error"]);
  });
});

describe("Account → Notifications reads the table the senders read", () => {
  it("shows each group's default as notify() applies it, and a changed default changes both", () => {
    const view = () => notificationsView(as(ANA)).groups.find((g) => g.group === "messages")!;
    expect(view().email).toBe(DEFAULTS.messages.email);
    expect(decide(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA }).send).toBe(true);
    const was = DEFAULTS.messages.email;
    try {
      DEFAULTS.messages.email = "off";
      expect(view().email).toBe("off");
      expect(decide(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA }).send).toBe(false);
    } finally {
      DEFAULTS.messages.email = was;
    }
  });

  it("marks the required groups always on, with the reason, and every live optional group with its modes", () => {
    const v = notificationsView(as(ANA));
    expect(v.member).toBe(true);
    for (const g of v.groups) {
      expect(DEFAULTS[g.group].live).toBe(true);
      if (DEFAULTS[g.group].required) expect(g).toMatchObject({ required: DEFAULTS[g.group].required!.reason, email: "now", modes: ["now"] });
      else expect(g).toMatchObject({ required: null, modes: DEFAULTS[g.group].modes, chosen: false });
    }
    expect(v.admin).toBeNull();
  });

  it("shows a pending or declined account only the required groups", () => {
    for (const who of [PEN, DEE]) {
      const v = notificationsView(as(who));
      expect(v.member).toBe(false);
      expect(v.groups.every((g) => g.required)).toBe(true);
    }
  });

  it("shows an admin her own copies, always on without a club inbox for money and system", () => {
    const v = notificationsView(as(ADA));
    expect(v.admin?.clubInbox).toBe(false);
    expect(v.admin?.groups.find((g) => g.group === "admin_money")?.required).toBeTruthy();
    vi.stubEnv("ADMIN_ALERT_TO", "club@x.test");
    const withInbox = notificationsView(as(ADA));
    expect(withInbox.admin?.groups.find((g) => g.group === "admin_money")).toMatchObject({ required: null, email: "off" });
  });

  it("stores a choice, and refuses a required group, a group not sent yet, a mode it doesn't offer and a pending account", () => {
    expect(setNotificationPref(as(ANA), { group: "messages", email: "off" }).groups.find((g) => g.group === "messages")).toMatchObject({ email: "off", chosen: true });
    expect(decide(db, { kind: "message.coffee", to: `${ANA}@x.test`, userId: ANA }).send).toBe(false);
    expect(() => setNotificationPref(as(ANA), { group: "payments", email: "off" })).toThrow(/always sent/);
    expect(() => setNotificationPref(as(ANA), { group: "replies", email: "off" })).toThrow(/Invalid/);
    expect(() => setNotificationPref(as(ANA), { group: "messages", email: "weekly" })).toThrow(/Invalid/);
    expect(() => setNotificationPref(as(ANA), { group: "admin_messages", email: "now" })).toThrow(/Admins only/);
    expect(() => setNotificationPref(as(PEN), { group: "messages", email: "off" })).toThrow(/once they’re in/);
    expect(() => setNotificationPref(as(null), { group: "messages", email: "off" })).toThrow(/sign in/i);
  });
});

describe("the one-click unsubscribe", () => {
  const req = (url: string, init: RequestInit & { ip?: string } = {}) =>
    new Request(url, { method: "POST", ...init, headers: { "content-length": String(String(init.body ?? "").length), "cf-connecting-ip": init.ip ?? "1.2.3.4", ...init.headers } });

  it("turns off that one group for the account the link names, and nothing else", () => {
    expect(unsubscribe(db, unsubscribeToken(ANA, "events"))).toEqual({ label: DEFAULTS.events.label });
    expect(db.prepare("select grp, email from notification_prefs where user_id = ?").all(ANA).map((r) => ({ ...r }))).toEqual([{ grp: "events", email: "off" }]);
  });

  it("refuses a forged, altered or stale link alike, and a required group", () => {
    const token = unsubscribeToken(ANA, "events");
    for (const bad of ["", "x", token.replace("events", "messages"), `${id("ff")}.events.${token.split(".")[2]}`, token + "x"]) {
      expect(() => unsubscribe(db, bad), bad).toThrow(expect.objectContaining({ status: 404 }));
    }
    expect(() => unsubscribe(db, unsubscribeToken(ANA, "payments"))).toThrow(expect.objectContaining({ status: 409 }));
    run(`delete from "user" where id = ?`, ANA);
    expect(() => unsubscribe(db, token)).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("takes a mail provider's RFC 8058 post (the link in the query) and the page's JSON, reading no session", async () => {
    const oneClick = await unsubscribeRequest(db, req(`https://club.test/api/unsubscribe?t=${encodeURIComponent(unsubscribeToken(ANA, "events"))}`, {
      body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" },
    }));
    expect(oneClick.status).toBe(200);
    const page = await unsubscribeRequest(db, req("https://club.test/api/unsubscribe", { body: JSON.stringify({ t: unsubscribeToken(ANA, "messages") }), headers: { "content-type": "application/json" } }));
    expect(await page.json()).toEqual({ label: DEFAULTS.messages.label });
    expect(db.prepare("select count(*) as n from notification_prefs where user_id = ? and email = 'off'").get(ANA)).toEqual({ n: 2 });
    const forged = await unsubscribeRequest(db, req("https://club.test/api/unsubscribe?t=nope", { body: "" }));
    expect([forged.status, (await forged.json() as { code: string }).code]).toEqual([404, "NOT_FOUND"]);
  });

  it("is rate limited per client", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await unsubscribeRequest(db, req("https://club.test/api/unsubscribe?t=nope", { body: "", ip: "9.9.9.9" }))).status);
    expect(statuses.slice(0, 20).every((s) => s === 404)).toBe(true);
    expect(statuses[20]).toBe(429);
  });
});

describe("the bell", () => {
  const bellRows = (who: string) => db.prepare("select kind, link, read_at from notifications where user_id = ? order by created_at desc, id desc").all(who).map((r) => ({ ...r }));
  const alert = (kind: "admin.application" | "admin.money") => ({ kind, subject: "S", text: "T" });

  it("rings an approved member with a kind and a link only, never the mail's words, whatever her email choice", () => {
    expect(notify(db, { ...mail("message.coffee", ANA, ANA), subject: "Coffee with Bea Secret", text: "Bea's private note" })).toBe(true);
    expect(bellRows(ANA)).toEqual([{ kind: "message.coffee", link: bellOf("message.coffee")!.link, read_at: null }]);
    expect(JSON.stringify(db.prepare("select * from notifications").all())).not.toMatch(/Bea|Secret|private/);
    setNotificationPref(as(ANA), { group: "events", email: "off" });
    expect(notify(db, mail("event.changed", ANA))).toBe(false);
    expect(bellRows(ANA)[0]).toMatchObject({ kind: "event.changed" });
  });

  it("follows her bell choice for a group, and a required group's always rings", () => {
    setNotificationPref(as(ANA), { group: "messages", inApp: false });
    expect(notify(db, mail("message.lead", ANA, ANA))).toBe(true);
    expect(bellRows(ANA)).toEqual([]);
    expect(notify(db, mail("payment.failed", ANA, ANA))).toBe(true);
    expect(bellRows(ANA)).toEqual([{ kind: "payment.failed", link: "/account/billing", read_at: null }]);
  });

  it("rings a pending or declined account only for a required kind, and no address without an account", () => {
    notify(db, mail("message.coffee", PEN, PEN));
    notify(db, mail("event.changed", DEE));
    notify(db, mail("decision.decline", DEE, DEE));
    notify(db, mail("event.changed", "stranger"));
    expect(bellRows(PEN)).toEqual([]);
    expect(bellRows(DEE)).toEqual([{ kind: "decision.decline", link: "/account", read_at: null }]);
    expect(db.prepare("select count(*) as n from notifications").get()).toEqual({ n: 1 });
  });

  it("never rings a kind the bell doesn't show: a security link, a guest's own confirmation", () => {
    for (const kind of ["account.confirm_email", "event.rsvp_confirmation", "guest.invitation", "confirmation.form", "application.received"] as Kind[]) expect(bellOf(kind), kind).toBeNull();
    notify(db, mail("event.rsvp_confirmation", ANA, ANA));
    expect(bellRows(ANA)).toEqual([]);
  });

  it("moves the same notice about the same thing, still unread, to the top instead of showing it twice", () => {
    notify(db, { ...mail("event.changed", ANA, ANA), topic: "event:e1" }, 1_000);
    notify(db, mail("message.lead", ANA, ANA), 2_000);
    notify(db, { ...mail("event.changed", ANA, ANA), topic: "event:e1" }, 3_000);
    expect(bellRows(ANA).map((r) => r.kind)).toEqual(["event.changed", "message.lead"]);
    markBellRead(as(ANA), { all: true }, 4_000);
    notify(db, { ...mail("event.changed", ANA, ANA), topic: "event:e1" }, 5_000);
    expect(bellRows(ANA).map((r) => r.kind)).toEqual(["event.changed", "event.changed", "message.lead"]);
  });

  it("keeps distinct notices of one kind apart: two messages, two events, or ones that name no thing", () => {
    notify(db, { ...mail("message.lead", ANA, ANA), topic: "lead:1" }, 1_000);
    notify(db, { ...mail("message.lead", ANA, ANA), topic: "lead:2" }, 2_000);
    notify(db, { ...mail("event.changed", ANA, ANA), topic: "event:e1" }, 3_000);
    notify(db, { ...mail("event.changed", ANA, ANA), topic: "event:e2" }, 4_000);
    notify(db, mail("event.cancelled", ANA, ANA), 5_000);
    notify(db, mail("event.cancelled", ANA, ANA), 6_000);
    expect(bellView(as(ANA)).unread).toBe(6);
  });

  it("leads to the notice's own page when the sender names one on this site, else her kind's", () => {
    notify(db, { ...mail("event.cancelled", ANA, ANA), link: "/events/supper" }, 1_000);
    for (const link of ["//evil.test/x", "/a b", "/x\\y"]) notify(db, { ...mail("event.changed", ANA, ANA), link: link as `/${string}` }, 2_000);
    expect(bellRows(ANA).map((r) => r.link)).toEqual(["/account#events", "/account#events", "/account#events", "/events/supper"]);
  });

  it("shows an admin's alerts only while her second factor is proven; her own notices always, and the count follows", () => {
    notifyAdmins(db, alert("admin.application"), 1_000);
    notify(db, mail("message.lead", ADA, ADA), 2_000);
    expect(bellView(as(ADA))).toMatchObject({ unread: 2, items: [{ link: "/account#leads" }, { link: "/admin/applications" }] });
    for (const unprovenAdmin of ["second-factor", "expired"] as const) {
      const v = bellView({ db, actor: { id: ADA, email: `${ADA}@x.test`, unprovenAdmin } });
      expect(v, unprovenAdmin).toMatchObject({ unread: 1, items: [{ link: "/account#leads" }] });
      expect(v.items).toHaveLength(1);
      const unproven = { db, actor: { id: ADA, email: `${ADA}@x.test`, unprovenAdmin } };
      markBellRead(unproven, { all: true }, 3_000);
      markBellRead(unproven, { ids: (db.prepare("select id from notifications where user_id = ?").all(ADA) as { id: number }[]).map((r) => r.id) }, 3_000);
      expect(bellView(as(ADA)).items.map((i) => [i.link, i.read]), unproven + "").toEqual([["/account#leads", true], ["/admin/applications", false]]);
      run("update notifications set read_at = null where user_id = ?", ADA);
    }
  });

  it("rings every admin, with or without a club inbox, unless she turned that group's bell off; money always without an inbox", () => {
    vi.stubEnv("ADMIN_ALERT_TO", "inbox@club.test");
    setNotificationPref(as(ODE), { group: "admin_decisions", inApp: false });
    notifyAdmins(db, alert("admin.application"));
    expect([bellRows(ADA).length, bellRows(ODE).length]).toEqual([1, 0]);
    setNotificationPref(as(ODE), { group: "admin_money", inApp: false });
    notifyAdmins(db, alert("admin.money"));
    expect(bellRows(ODE)).toEqual([]);
    vi.stubEnv("ADMIN_ALERT_TO", "");
    notifyAdmins(db, alert("admin.money"));
    expect(bellRows(ODE)).toEqual([{ kind: "admin.money", link: "/admin/activity", read_at: null }]);
    expect(bellRows(ANA)).toEqual([]);
  });

  it("shows her own, newest first, each line from the catalogue, and how many are unread; a kind this release doesn't know is left out", () => {
    notify(db, mail("message.lead", ANA, ANA), 1_000);
    notify(db, mail("event.cancelled", ANA, ANA), 2_000);
    notify(db, mail("message.lead", ADA, ADA), 3_000);
    run("insert into notifications (user_id, kind, link, created_at) values (?, 'future.kind', '/x', 9000)", ANA);
    const v = bellView(as(ANA));
    expect(v.unread).toBe(3);
    expect(v.items.map((i) => [i.text, i.link, i.at, i.read])).toEqual([
      [bellOf("event.cancelled")!.text, "/account#events", 2_000, false],
      [bellOf("message.lead")!.text, "/account#leads", 1_000, false],
    ]);
    expect(() => bellView(as(null))).toThrow(/sign in/i);
  });

  it("lists at most BELL_SHOWN", () => {
    for (let i = 0; i < BELL_SHOWN + 5; i++) run("insert into notifications (user_id, kind, link, created_at) values (?, 'message.lead', '/account#leads', ?)", ANA, i);
    expect(bellView(as(ANA))).toMatchObject({ unread: BELL_SHOWN + 5 });
    expect(bellView(as(ANA)).items).toHaveLength(BELL_SHOWN);
  });

  it("marks her own read, by id or all, never another's, and refuses anything else", () => {
    notify(db, mail("message.lead", ANA, ANA));
    notify(db, mail("event.changed", ANA, ANA));
    notify(db, mail("message.lead", ADA, ADA));
    const [mine] = bellView(as(ANA)).items;
    const theirs = bellView(as(ADA)).items[0]!;
    expect(markBellRead(as(ANA), { ids: [mine!.id, theirs.id] }).unread).toBe(1);
    expect(bellView(as(ADA)).unread).toBe(1);
    expect(markBellRead(as(ANA), { all: true }).unread).toBe(0);
    expect(bellView(as(ADA)).unread).toBe(1);
    for (const bad of [null, {}, { ids: [] }, { ids: ["1"] }, { ids: [0] }, { ids: Array.from({ length: 101 }, (_, i) => i + 1) }, { all: "yes" }]) {
      expect(() => markBellRead(as(ANA), bad), JSON.stringify(bad)).toThrow(/Invalid/);
    }
    expect(() => markBellRead(as(null), { all: true })).toThrow(/sign in/i);
  });

  it("keeps rows BELL_KEEP_DAYS, read or not", () => {
    const now = Date.UTC(2026, 11, 10);
    const day = 86_400_000;
    notify(db, mail("message.lead", ANA, ANA), now - BELL_KEEP_DAYS * day - 1);
    notify(db, mail("event.changed", ANA, ANA), now - BELL_KEEP_DAYS * day + 1);
    expect(pruneBell(db, now)).toBe(1);
    expect(bellRows(ANA).map((r) => r.kind)).toEqual(["event.changed"]);
  });

  it("Account → Notifications shows and stores each group's bell beside its email, and choosing one never fixes the other", () => {
    const g = (group: Group) => notificationsView(as(ANA)).groups.find((x) => x.group === group)!;
    expect(g("messages").inApp).toBe(DEFAULTS.messages.inApp);
    expect(g("payments").inApp).toBe(true);
    expect(g("security").inApp).toBeNull();
    setNotificationPref(as(ANA), { group: "messages", inApp: false });
    expect(g("messages")).toMatchObject({ inApp: false, chosen: false, email: DEFAULTS.messages.email });
    expect(db.prepare("select email, in_app from notification_prefs where user_id = ? and grp = 'messages'").get(ANA)).toEqual({ email: null, in_app: 0 });
    setNotificationPref(as(ANA), { group: "messages", email: "off" });
    setNotificationPref(as(ANA), { group: "messages", inApp: true });
    expect(g("messages")).toMatchObject({ inApp: true, email: "off" });
    expect(() => setNotificationPref(as(ANA), { group: "payments", inApp: false })).toThrow(/always sent/);
    expect(() => setNotificationPref(as(ANA), { group: "messages", inApp: "no" })).toThrow(/Invalid/);
    expect(() => setNotificationPref(as(ANA), { group: "messages", inApp: true, email: "off" })).toThrow(/Invalid/);
    expect(() => setNotificationPref(as(PEN), { group: "messages", inApp: false })).toThrow(/once they’re in/);
    expect(groupRings("security")).toBe(false);
  });

  it("gives every kind the bell shows a link on the site and a line with no name or placeholder in it", () => {
    for (const kind of Object.keys(KINDS) as Kind[]) {
      const bell = bellOf(kind);
      if (!bell) continue;
      expect(bell.link, kind).toMatch(/^\/[a-z]/);
      expect(bell.text, kind).not.toMatch(/[{}$<>]/);
    }
  });
});

describe("every sender goes through notify.ts", () => {
  it("leaves enqueueEmail and sendEmail to the outbox and notify.ts, admin Mail's replies aside", () => {
    const files = execFileSync("git", ["grep", "-l", "-E", "enqueueEmail\\(|sendEmail\\(", "--", "src", ":!*.test.ts", ":!*.test.tsx"], { encoding: "utf8" }).trim().split("\n");
    // email.ts defines sendEmail; outbox.ts sends its rows; notify.ts is the one way in; admin Mail's reply and an email
    // automation's reply are a person's own words to one address, not a notification (TWCN-17; email automations).
    expect(files.sort()).toEqual(["src/features/automations/engine.server.ts", "src/features/mail/mail.server.ts", "src/server/email.ts", "src/server/notify.ts", "src/server/outbox.ts"]);
  });
  it("marks no admin kind and no payment kind optional for the club inbox", () => {
    for (const kind of Object.keys(KINDS) as Kind[]) if (groupOf(kind) === "payments" || groupOf(kind) === "security" || groupOf(kind) === "decisions") expect(isRequired(kind), kind).toBe(true);
  });
});
