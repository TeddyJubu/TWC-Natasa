// Email automations (migration 0077) on a real database: the admin's functions and their guard, the engine end to end on
// a fake clock (trigger, email through the outbox with its one-click unsubscribe, wait, both ways of a condition, done),
// and the trigger hooks on the real approval and RSVP paths.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { reviewApplication, setMemberStatus } from "@/features/admin/admin.server";
import { cancelAdminEvent, clearCalCache, setMemberRsvp } from "@/features/cal/cal.server";
import { tx } from "@/server/db";
import { erasePerson } from "@/server/erase-person";
import {
  automationOptions, automationRuns, createAutomation, deleteAutomation, duplicateAutomation, enrollMembers, getAutomation, listAutomations, memberChoices,
  AUTOMATION_CHANGED, SWITCHED_CHANGED, GRAPH_MAX_JSON, previewAutomationEmail, saveAutomation, sendTestEmail, setAutomationStatus, stopRun, TESTS_PER_10_MIN,
} from "./automations.server";
import { advanceRuns, APPROVED_SUBJECT, eventTopicOf, startAutomations, startRuns, stopAutomations, topicOf } from "./engine.server";
import { LIMITS, type Graph } from "./graph";

const id = (n: string) => `00000000-0000-4000-8000-${n.padStart(12, "0")}`;
const [ADA, ANA, BEA, CY, PEN] = ["ad", "a1", "b1", "c1", "e1"].map(id);
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-14T15:00:00.000Z");
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const admin = () => as(ADA);
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
const get = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const all = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as T[];
function user(who: string, name: string, status: "approved" | "pending" = "approved") {
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, '2026-01-01', '2026-01-01')`, who, name, `${who}@x.test`);
  run("update profiles set status = ?, full_name = ?, neighborhood = 'Astoria' where id = ?", status, name, who);
}

const T = { id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "member.approved" } } as const;
const email = (nid: string, subject: string, body = "Hi {{first_name}}.\n\nYour account: {{account_link}}") => ({ id: nid, kind: "email", x: 0, y: 0, config: { subject, body } }) as const;
const wait = (nid: string, amount: number, unit: "minutes" | "hours" | "days" = "days") => ({ id: nid, kind: "wait", x: 0, y: 0, config: { amount, unit } }) as const;
const cond = (nid: string, field: string, value = "") => ({ id: nid, kind: "condition", x: 0, y: 0, config: { field, value } }) as const;
const edge = (from: string, to: string, port = "next") => ({ from, port, to });

/** trigger → welcome → wait 2 days → has a portrait? yes: "nice photo" / no: "add a photo". */
const welcome = (trigger = "member.approved"): Graph => ({
  nodes: [{ ...T, config: { trigger } }, email("e1", "Welcome, {{first_name}}"), wait("w", 2), cond("c", "has_photo"), email("yes", "Nice photo"), email("no", "Add a photo")],
  edges: [edge("t", "e1"), edge("e1", "w"), edge("w", "c"), edge("c", "yes", "yes"), edge("c", "no", "no")],
} as unknown as Graph);

/** The version an automation is saved at now: what a draft read now would send with its save. */
const v = (aid: string) => get<{ version: number }>("select version from automations where id = ?", aid).version;

/** A saved automation, switched on unless `on` is false. */
function make(graph: Graph, { on = true, name = "Welcome" } = {}): string {
  const { id: aid } = createAutomation(admin(), { name });
  saveAutomation(admin(), { id: aid, version: v(aid), name, graph });
  if (on) setAutomationStatus(admin(), { id: aid, on: true });
  return aid;
}
const runsOf = (aid: string) => all<{ id: string; user_id: string; status: string; node_id: string | null; due_at: number | null; version: number; subject_ref: string }>(
  "select id, user_id, status, node_id, due_at, version, subject_ref from automation_runs where automation_id = ? order by started_at, id", aid);
const stepsOf = (runId: string) => all<{ node_id: string; outcome: string }>("select node_id, outcome from automation_steps where run_id = ? order by id", runId).map((s) => `${s.node_id}:${s.outcome}`);
const mails = () => all<{ recipient: string; subject: string; body: string; topic: string | null; headers: string | null; status: string }>("select recipient, subject, body, topic, headers, status from outbox where kind = 'email' order by id");
const approve = (who: string) => setMemberStatus(admin(), { id: who, status: "approved" });
const audit = (kind: string) => all<{ detail: string }>("select detail from audit_log where kind = ? order by id", kind).map((r) => JSON.parse(r.detail) as Record<string, unknown>);

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  vi.stubEnv("NOTIFY_NEW", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  db = openDb(":memory:");
  user(ADA, "Ada Admin");
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADA);
  user(ANA, "Ana Lima", "pending");
  user(BEA, "Bea Ruiz", "pending");
  user(CY, "Cy Park");
  user(PEN, "Pen Doe", "pending");
});
afterEach(() => {
  stopAutomations();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the admin's functions", () => {
  it("refuse a visitor, a pending account and an approved member who holds no admin role", async () => {
    const aid = make(welcome(), { on: false });
    const calls: [string, (c: Ctx) => unknown][] = [
      ["listAutomations", (c) => listAutomations(c)], ["getAutomation", (c) => getAutomation(c, { id: aid })], ["automationOptions", (c) => automationOptions(c)],
      ["createAutomation", (c) => createAutomation(c, { name: "X" })], ["saveAutomation", (c) => saveAutomation(c, { id: aid, version: v(aid), name: "X", graph: welcome() })],
      ["setAutomationStatus", (c) => setAutomationStatus(c, { id: aid, on: true })], ["duplicateAutomation", (c) => duplicateAutomation(c, { id: aid })],
      ["deleteAutomation", (c) => deleteAutomation(c, { id: aid })], ["automationRuns", (c) => automationRuns(c, { id: aid })], ["stopRun", (c) => stopRun(c, { runId: "r" })],
      ["memberChoices", (c) => memberChoices(c, { q: "Cy" })], ["enrollMembers", (c) => enrollMembers(c, { id: aid, memberIds: [CY] })],
      ["sendTestEmail", (c) => sendTestEmail(c, { subject: "S", body: "B" })], ["previewAutomationEmail", (c) => previewAutomationEmail(c, { subject: "S", body: "B" })],
    ];
    for (const [name, call] of calls) {
      for (const [who, c, status] of [["visitor", as(null), 401], ["pending", as(PEN), 403], ["member", as(CY), 403]] as const) {
        expect(() => call(c), `${name} as ${who}`).toThrow(expect.objectContaining({ status }));
      }
    }
    expect(get<{ n: number }>("select count(*) as n from automations").n).toBe(1);
    expect(mails()).toEqual([]);
  });

  it("creates a draft holding only its trigger, at version 1, with its audit row", () => {
    const { id: aid } = createAutomation(admin(), { name: "  Welcome  " });
    const a = getAutomation(admin(), { id: aid });
    expect(a).toMatchObject({ name: "Welcome", status: "draft", trigger: "member.approved", active: 0, finished: 0, emails: 0 });
    expect(a.graph.nodes.map((n) => n.kind)).toEqual(["trigger"]);
    expect(a.problems.map((p) => p.message)).toContain("Add at least one email.");
    expect(get("select version from automations where id = ?", aid)).toEqual({ version: 1 });
    expect(get<{ n: number }>("select count(*) as n from automation_versions where automation_id = ?", aid)).toEqual({ n: 1 });
    expect(audit("automation.created")).toEqual([{ name: "Welcome" }]);
    expect(() => createAutomation(admin(), { name: " " })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => createAutomation(admin(), { name: "x".repeat(81) })).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("creates a draft with the graph it is sent (Eve's), problems allowed, and refuses one that doesn't parse", () => {
    const { id: aid } = createAutomation(admin(), { name: "Welcome", graph: welcome() });
    const a = getAutomation(admin(), { id: aid });
    expect(a).toMatchObject({ status: "draft", version: 1, problems: [] });
    expect(a.graph.nodes.map((n) => n.id)).toEqual(["t", "e1", "w", "c", "yes", "no"]);
    const half = createAutomation(admin(), { name: "Half", graph: { nodes: [T], edges: [] } });
    expect(getAutomation(admin(), half).problems.map((p) => p.message)).toContain("Add at least one email.");
    const before = get<{ n: number }>("select count(*) as n from automations").n;
    expect(() => createAutomation(admin(), { name: "Bad", graph: { nodes: [T, T], edges: [] } })).toThrow(expect.objectContaining({ status: 400 }));
    expect(get<{ n: number }>("select count(*) as n from automations").n).toBe(before);
  });

  it("saves each graph as the next version, problems and all while a draft, and refuses a graph that doesn't parse", () => {
    const { id: aid } = createAutomation(admin(), { name: "W" });
    const half = { nodes: [T, email("e1", "")], edges: [] } as unknown as Graph;
    const saved = saveAutomation(admin(), { id: aid, version: v(aid), name: "W2", graph: half });
    expect(saved).toMatchObject({ name: "W2", status: "draft" });
    expect(saved.problems.length).toBeGreaterThan(0);
    saveAutomation(admin(), { id: aid, version: v(aid), name: "W2", graph: welcome() });
    expect(all("select version from automation_versions where automation_id = ? order by version", aid)).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }]);
    expect(audit("automation.saved").map((d) => [d.version, d.problems])).toEqual([[2, 2], [3, 0]]);
    expect(() => saveAutomation(admin(), { id: aid, version: v(aid), name: "W", graph: { nodes: [{ id: "x", kind: "sms" }], edges: [] } })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => saveAutomation(admin(), { id: "nope", version: 1, name: "W", graph: welcome() })).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("refuses a save from a page that still shows it off once it is on, and saves it from one that shows it on", () => {
    const { id: aid } = createAutomation(admin(), { name: "W" });
    saveAutomation(admin(), { id: aid, version: v(aid), name: "W", graph: welcome(), was: "draft" });
    setAutomationStatus(admin(), { id: aid, on: true });
    const save = (was: string) => saveAutomation(admin(), { id: aid, version: v(aid), name: "Live", graph: welcome(), was });
    expect(() => save("draft")).toThrow(expect.objectContaining({ status: 409, message: expect.stringMatching(/switched on since you opened it/) }));
    expect(getAutomation(admin(), { id: aid }).name).toBe("W");
    expect(save("on").name).toBe("Live");
    setAutomationStatus(admin(), { id: aid, on: false });
    expect(save("on").status).toBe("off");
  });

  it("switches on only without problems (409), keeps a live one from being saved into problems, and a draft switched off stays a draft", () => {
    const { id: aid } = createAutomation(admin(), { name: "W" });
    expect(() => setAutomationStatus(admin(), { id: aid, on: true })).toThrow(expect.objectContaining({ status: 409, code: "HAS_PROBLEMS" }));
    expect(setAutomationStatus(admin(), { id: aid, on: false }).status).toBe("draft");
    saveAutomation(admin(), { id: aid, version: v(aid), name: "W", graph: welcome() });
    expect(setAutomationStatus(admin(), { id: aid, on: true }).status).toBe("on");
    expect(() => saveAutomation(admin(), { id: aid, version: v(aid), name: "W", graph: { nodes: [T], edges: [] } as unknown as Graph })).toThrow(expect.objectContaining({ status: 409 }));
    expect(getAutomation(admin(), { id: aid }).graph.nodes).toHaveLength(6);
    expect(setAutomationStatus(admin(), { id: aid, on: false }).status).toBe("off");
    expect(audit("automation.switched_on")).toHaveLength(1);
    expect(audit("automation.switched_off")).toHaveLength(1);
    // A neighborhood that isn't active is a problem.
    const hood = make({ nodes: [T, cond("c", "neighborhood", "atlantis"), email("e", "Hi")], edges: [edge("t", "c"), edge("c", "e", "yes")] } as unknown as Graph, { on: false });
    expect(() => setAutomationStatus(admin(), { id: hood, on: true })).toThrow(expect.objectContaining({ status: 409 }));
  });

  it("switches on only the version the admin was shown: a save in between is refused and stays off", () => {
    const { id: aid } = createAutomation(admin(), { name: "W" });
    const mine = saveAutomation(admin(), { id: aid, version: v(aid), name: "W", graph: welcome() }).version;
    saveAutomation(admin(), { id: aid, version: mine, name: "Someone else’s", graph: welcome() });
    expect(() => setAutomationStatus(admin(), { id: aid, on: true, version: mine }))
      .toThrow(expect.objectContaining({ status: 409, code: "AUTOMATION_CHANGED", message: SWITCHED_CHANGED }));
    expect(getAutomation(admin(), { id: aid }).status).toBe("draft");
    expect(audit("automation.switched_on")).toHaveLength(0);
    expect(() => setAutomationStatus(admin(), { id: aid, on: true, version: "2" })).toThrow(expect.objectContaining({ status: 400 }));
    expect(setAutomationStatus(admin(), { id: aid, on: true, version: v(aid) }).status).toBe("on");
    // Off never needs a version.
    expect(setAutomationStatus(admin(), { id: aid, on: false, version: 1 }).status).toBe("off");
  });

  it("saves only at the version the draft was read at: of two saves from one version the second is refused and the first stands", () => {
    const { id: aid } = createAutomation(admin(), { name: "Welcome" });
    const read = getAutomation(admin(), { id: aid }).version;
    expect(read).toBe(1);
    const first = saveAutomation(admin(), { id: aid, version: read, name: "First tab", graph: welcome() });
    expect(first.version).toBe(2);
    expect(() => saveAutomation(admin(), { id: aid, version: read, name: "Second tab", graph: { nodes: [T], edges: [] } as unknown as Graph }))
      .toThrow(expect.objectContaining({ status: 409, code: "AUTOMATION_CHANGED", message: AUTOMATION_CHANGED }));
    expect(getAutomation(admin(), { id: aid })).toMatchObject({ name: "First tab", version: 2, graph: welcome() });
    expect(get<{ n: number }>("select count(*) as n from automation_versions where automation_id = ?", aid).n).toBe(2);
    expect(audit("automation.saved")).toHaveLength(1);
    // A save that names no version is refused before anything is read.
    expect(() => saveAutomation(admin(), { id: aid, name: "W", graph: welcome() })).toThrow(expect.objectContaining({ status: 400 }));
    expect(saveAutomation(admin(), { id: aid, version: 2, name: "Next", graph: welcome() }).version).toBe(3);
  });

  it("refuses a graph longer than the database keeps with a 400 before anything is written", () => {
    const { id: aid } = createAutomation(admin(), { name: "Long" });
    // A character JSON writes as six (\u0007), so the stored graph passes the limit while each body and the node count stay within theirs.
    const body = "\u0007".repeat(2_000);
    const nodes = [T, ...Array.from({ length: 39 }, (_, n) => email(`e${n}`, `Email ${n}`, body))];
    const edges = nodes.slice(1).map((node, n) => edge(nodes[n]!.id, node.id));
    const graph = { nodes, edges } as unknown as Graph;
    expect(JSON.stringify(graph).length).toBeGreaterThan(GRAPH_MAX_JSON);
    expect(() => saveAutomation(admin(), { id: aid, version: v(aid), name: "Long", graph })).toThrow(expect.objectContaining({ status: 400, code: "TOO_LARGE" }));
    expect(get("select version from automations where id = ?", aid)).toEqual({ version: 1 });
    expect(audit("automation.saved")).toEqual([]);
  });

  it("lists the active neighborhoods for a condition, by slug", () => {
    run("update neighborhoods set active = 0 where slug = 'elmhurst'");
    const { neighborhoods } = automationOptions(admin());
    expect(neighborhoods).toContainEqual({ value: "astoria", label: "Astoria" });
    expect(neighborhoods.map((n) => n.value)).not.toContain("elmhurst");
  });

  it("duplicates as a draft named “(copy)” without its runs, and lists every automation newest first with its counts", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    vi.setSystemTime(T0 + 1000);
    const { id: copy } = duplicateAutomation(admin(), { id: aid });
    expect(getAutomation(admin(), { id: copy })).toMatchObject({ name: "Welcome (copy)", status: "draft", active: 0 });
    expect(runsOf(copy)).toEqual([]);
    db.prepare("update automations set name = ? where id = ?").run("é".repeat(LIMITS.name), copy);
    const { id: long } = duplicateAutomation(admin(), { id: copy });
    expect(getAutomation(admin(), { id: long })!.name).toBe(`${"é".repeat(LIMITS.name - 7)} (copy)`);
    db.prepare("delete from automations where id = ?").run(long);
    db.prepare("update automations set name = 'Welcome (copy)' where id = ?").run(copy);
    const list = listAutomations(admin());
    expect(list.map((a) => [a.name, a.status, a.active, a.finished, a.emails])).toEqual([["Welcome (copy)", "draft", 0, 0, 0], ["Welcome", "on", 1, 0, 1]]);
  });
});

describe("the engine, on a fake clock", () => {
  it("walks a run: started, the email queued through the outbox with its one-click unsubscribe, the wait holding until due, then a branch, then done", () => {
    const aid = make(welcome());
    approve(ANA);
    const [r] = runsOf(aid);
    expect(r).toMatchObject({ user_id: ANA, status: "waiting", node_id: "t", due_at: T0, version: 2, subject_ref: APPROVED_SUBJECT });
    expect(stepsOf(r!.id)).toEqual(["t:started"]);

    expect(advanceRuns(db, T0)).toBe(1);
    const [mail] = mails();
    expect(mail).toMatchObject({ recipient: `${ANA}@x.test`, subject: "Welcome, Ana", topic: topicOf(aid), status: "pending" });
    expect(mail!.body).toContain("Hi Ana.\n\nYour account: https://club.test/account");
    expect(mail!.body).toMatch(/https:\/\/club\.test\/unsubscribe#t=/);
    expect(JSON.parse(mail!.headers!)).toMatchObject({ "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w", due_at: T0 + 2 * DAY });
    // The designed layout: her own constellation (Astoria is in Western Queens) rides in the mail's look.
    expect(JSON.parse(get<{ look: string }>("select look from outbox where kind = 'email' order by id").look)).toMatchObject({ kind: "automation.email", automation: true, hood: "wq" });

    expect(advanceRuns(db, T0 + DAY)).toBe(0);
    expect(mails()).toHaveLength(1);

    advanceRuns(db, T0 + 2 * DAY);
    expect(runsOf(aid)[0]).toMatchObject({ status: "done", node_id: null, due_at: null });
    expect(stepsOf(r!.id)).toEqual(["t:started", "e1:sent", "w:waited", "c:no", "no:sent"]);
    expect(mails().map((m) => m.subject)).toEqual(["Welcome, Ana", "Add a photo"]);
    expect(getAutomation(admin(), { id: aid })).toMatchObject({ active: 0, finished: 1, emails: 2 });
    // No bell and no push for these: the admin's words go only by email.
    expect(get<{ n: number }>("select count(*) as n from notifications").n).toBe(0);
  });

  it("follows yes for a member the condition fits, and each condition field reads her profile", () => {
    run("update profiles set avatar_path = ? where id = ?", `${BEA}/a.png`, BEA);
    const aid = make(welcome());
    approve(BEA);
    advanceRuns(db, T0);
    advanceRuns(db, T0 + 2 * DAY);
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "e1:sent", "w:waited", "c:yes", "yes:sent"]);

    const ask = (field: string, value: string) => {
      const g = { nodes: [{ ...T, config: { trigger: "manual" } }, cond("c", field, value), email("y", "Y"), email("n", "N")], edges: [edge("t", "c"), edge("c", "y", "yes"), edge("c", "n", "no")] } as unknown as Graph;
      const a = make(g, { name: `${field}=${value}` });
      enrollMembers(admin(), { id: a, memberIds: [CY] });
      advanceRuns(db, Date.now());
      return stepsOf(runsOf(a)[0]!.id)[1];
    };
    run("update profiles set directory_visible = 1, member_since = ? where id = ?", new Date(T0 - 40 * DAY).toISOString(), CY);
    expect(ask("directory_listed", "")).toBe("c:yes");
    expect(ask("has_photo", "")).toBe("c:no");
    expect(ask("neighborhood", "astoria")).toBe("c:yes");
    expect(ask("neighborhood", "elmhurst")).toBe("c:no");
    expect(ask("member_days", "30")).toBe("c:yes");
    expect(ask("member_days", "60")).toBe("c:no");
  });

  it("enrolls a member once per automation: a second approval starts nothing", () => {
    const aid = make(welcome());
    approve(ANA);
    setMemberStatus(admin(), { id: ANA, status: "declined" });
    approve(ANA);
    expect(runsOf(aid)).toHaveLength(1);
    expect(startRuns(db, "member.approved", { userId: ANA, subject: APPROVED_SUBJECT })).toBe(0);
  });

  it("starts nothing for an automation that is off or a draft, and advances none of its runs until it is on again", () => {
    const aid = make(welcome());
    make(welcome(), { on: false, name: "Draft" });
    approve(ANA);
    setAutomationStatus(admin(), { id: aid, on: false });
    approve(BEA);
    expect(runsOf(aid).map((r) => r.user_id)).toEqual([ANA]);
    expect(get<{ n: number }>("select count(*) as n from automation_runs").n).toBe(1);
    expect(advanceRuns(db, T0 + DAY)).toBe(0);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "t" });
    setAutomationStatus(admin(), { id: aid, on: true });
    advanceRuns(db, T0 + DAY);
    expect(runsOf(aid)[0]).toMatchObject({ node_id: "w" });
  });

  it("marks an email skipped for a member who turned Community email off, and goes on", () => {
    const aid = make(welcome());
    approve(ANA);
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'community', 'off', 1)", ANA);
    advanceRuns(db, T0);
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "e1:skipped"]);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w" });
    expect(mails()).toEqual([]);
  });

  it("sends at once to a member whose Community choice is the weekly summary: an automation's email is never gathered into one", () => {
    vi.stubEnv("NOTIFY_NEW", "on");
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    expect(mails().map((m) => m.subject)).toEqual(["Welcome, Ana"]);
    expect(get<{ n: number }>("select count(*) as n from notification_digest").n).toBe(0);
    expect(runsOf(aid)).toHaveLength(1);
  });

  it("stops the run of a member who is no longer approved", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    setMemberStatus(admin(), { id: ANA, status: "declined" });
    advanceRuns(db, T0 + 2 * DAY);
    expect(runsOf(aid)[0]).toMatchObject({ status: "stopped", node_id: null });
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "e1:sent", "w:stopped"]);
    expect(mails()).toHaveLength(1);
  });

  it("keeps a run on the version it started on when the automation is edited", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    const edited = welcome();
    (edited.nodes.find((n) => n.id === "no") as { config: { subject: string } }).config.subject = "A new subject";
    saveAutomation(admin(), { id: aid, version: v(aid), name: "Welcome", graph: edited });
    vi.setSystemTime(T0 + 1000);
    approve(BEA);
    advanceRuns(db, T0 + 2 * DAY);
    advanceRuns(db, T0 + 4 * DAY);
    expect(runsOf(aid).map((r) => r.version)).toEqual([2, 3]);
    expect(mails().filter((m) => m.recipient === `${ANA}@x.test`).map((m) => m.subject)).toEqual(["Welcome, Ana", "Add a photo"]);
    expect(mails().filter((m) => m.recipient === `${BEA}@x.test`).map((m) => m.subject)).toEqual(["Welcome, Bea", "A new subject"]);
  });

  it("fails only the run whose step throws, with one log line naming no address and no words, while the rest of the batch runs", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = make(welcome(), { name: "Broken" });
    const good = make(welcome(), { name: "Good" });
    approve(ANA);
    // Its pinned version no longer has the node the run stands on.
    run("update automation_versions set graph = ? where automation_id = ? and version = 2", JSON.stringify({ nodes: [], edges: [] }), broken);
    advanceRuns(db, T0);
    expect(runsOf(broken)[0]).toMatchObject({ status: "failed", node_id: null });
    expect(stepsOf(runsOf(broken)[0]!.id)).toEqual(["t:started", "t:failed"]);
    expect(runsOf(good)[0]).toMatchObject({ status: "waiting", node_id: "w" });
    expect(error).toHaveBeenCalledTimes(1);
    const line = String(error.mock.calls[0]![0]);
    expect(line).toMatch(/^\[automations\] run .+ failed at t: NoSuchNode$/);
    expect(line).not.toMatch(/@|Welcome/);
  });

  it("never fails the approval that starts it: a broken automation is rolled back to its savepoint, run row and all, and the others start", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const broken = make(welcome(), { name: "Broken" });
    const good = make(welcome(), { name: "Good" });
    // The run row goes in, then its first step fails: the savepoint must take the run row back with it.
    db.exec(`create trigger break_steps before insert on automation_steps
      when (select automation_id from automation_runs where id = new.run_id) = '${broken}' begin select raise(abort, 'boom'); end`);
    approve(ANA);
    expect(get("select status from profiles where id = ?", ANA)).toEqual({ status: "approved" });
    expect(all("select id from automation_runs where automation_id = ?", broken)).toEqual([]);
    expect(runsOf(good)).toHaveLength(1);
    expect(stepsOf(runsOf(good)[0]!.id)).toEqual(["t:started"]);
    expect(audit("automation.switched_on")).toHaveLength(2);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^\[automations\] automation .+ not started: Error$/));
  });

  it("hands on an error that has ended the caller's whole transaction, so nothing after it is written outside one", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    make(welcome());
    run("update profiles set status = 'approved' where id = ?", ANA);
    // RAISE(ROLLBACK) ends the whole transaction, as a full disk does: there is no savepoint left to go back to.
    db.exec("create trigger end_all before insert on automation_steps begin select raise(rollback, 'gone'); end");
    run("create table marker (n integer)");
    expect(() => tx(db, () => {
      startRuns(db, "member.approved", { userId: ANA, subject: APPROVED_SUBJECT });
      run("insert into marker values (1)");
    })).toThrow();
    expect(all("select n from marker")).toEqual([]);
    expect(db.isTransaction).toBe(false);
  });

  it("guards against a walk that never ends", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const aid = make(welcome());
    approve(ANA);
    // A loop written straight into the stored version (problems() keeps one from being switched on).
    const loop = { nodes: [T, cond("a", "has_photo"), cond("b", "has_photo")], edges: [edge("t", "a"), edge("a", "b", "no"), edge("b", "a", "no")] };
    run("update automation_versions set graph = ? where automation_id = ? and version = 2", JSON.stringify(loop), aid);
    advanceRuns(db, T0);
    expect(runsOf(aid)[0]!.status).toBe("failed");
    expect(mails()).toEqual([]);
  });

  it("takes back an email queued earlier in a walk when a later step in the same walk throws", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const aid = make(welcome());
    approve(ANA);
    // trigger → email → a loop of conditions: the email is queued, then the hop limit ends the walk.
    const loop = { nodes: [T, email("e1", "Welcome"), cond("a", "has_photo"), cond("b", "has_photo")], edges: [edge("t", "e1"), edge("e1", "a"), edge("a", "b", "no"), edge("b", "a", "no")] };
    run("update automation_versions set graph = ? where automation_id = ? and version = 2", JSON.stringify(loop), aid);
    advanceRuns(db, T0);
    expect(runsOf(aid)[0]).toMatchObject({ status: "failed", node_id: null });
    expect(mails()).toEqual([]);
    expect(get<{ n: number }>("select count(*) as n from outbox").n).toBe(0);
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "b:failed"]);
  });

  it("leaves a run waiting, not failed, when what throws isn't the engine's own reason, and sends its email once on the retry", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const aid = make(welcome());
    approve(ANA);
    // A database error after the email is queued (here a trigger; in life a busy or full database).
    db.exec("create trigger flaky before insert on automation_steps when new.outcome = 'sent' begin select raise(abort, 'busy'); end");
    advanceRuns(db, T0);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "t" });
    expect(mails()).toEqual([]);
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0]![0])).toMatch(/^\[automations\] run .+ will be tried again at e1: Error$/);
    db.exec("drop trigger flaky");
    advanceRuns(db, T0 + 60_000);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w" });
    expect(mails().map((m) => m.subject)).toEqual(["Welcome, Ana"]);
  });

  it("moves its waiting runs on by as long as it was off, so switching back on sends no backlog at once", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    const due = runsOf(aid)[0]!.due_at!;
    expect(due).toBe(T0 + 2 * DAY);
    vi.setSystemTime(T0 + DAY);
    setAutomationStatus(admin(), { id: aid, on: false });
    vi.setSystemTime(T0 + 6 * DAY);
    setAutomationStatus(admin(), { id: aid, on: true });
    expect(runsOf(aid)[0]!.due_at).toBe(due + 5 * DAY);
    expect(advanceRuns(db, T0 + 6 * DAY)).toBe(0);
    expect(mails()).toHaveLength(1);
    // Off and on again at once moves nothing; a draft that was never off has nothing to move.
    setAutomationStatus(admin(), { id: aid, on: false });
    setAutomationStatus(admin(), { id: aid, on: true });
    expect(runsOf(aid)[0]!.due_at).toBe(due + 5 * DAY);
    expect(get("select switched_off_at from automations where id = ?", aid)).toEqual({ switched_off_at: null });
    advanceRuns(db, due + 5 * DAY);
    expect(mails()).toHaveLength(2);
  });

  it("the worker advances what is due as soon as it starts", () => {
    const aid = make(welcome());
    approve(ANA);
    startAutomations(db);
    expect(runsOf(aid)[0]).toMatchObject({ node_id: "w" });
  });
});

describe("runs, stopping and deleting", () => {
  it("lists runs newest first by name only, with their steps, 25 a page", () => {
    const aid = make({ ...welcome("manual") });
    const ids = Array.from({ length: 27 }, (_, i) => id(`f${i}`));
    ids.forEach((m, i) => user(m, `Fay ${i}`));
    ids.forEach((m, i) => { vi.setSystemTime(T0 + i); enrollMembers(admin(), { id: aid, memberIds: [m] }); });
    const first = automationRuns(admin(), { id: aid });
    expect(first.total).toBe(27);
    expect(first.runs).toHaveLength(25);
    expect(first.runs[0]).toMatchObject({ member: "Fay 26", memberId: ids[26], status: "waiting", node: "t", steps: [{ node: "t", outcome: "started" }] });
    expect(automationRuns(admin(), { id: aid, page: 2 }).runs.map((r) => r.member)).toEqual(["Fay 1", "Fay 0"]);
    expect(JSON.stringify(first)).not.toContain("@");
    expect(() => automationRuns(admin(), { id: aid, page: 0 })).toThrow(expect.objectContaining({ status: 400 }));
  });

  it("tells each run in the words of the version it started on, though a new step now has the old one's id", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    const before = automationRuns(admin(), { id: aid }).runs[0]!;
    const { graph } = get<{ graph: string }>("select graph from automations where id = ?", aid);
    const g = JSON.parse(graph) as Graph;
    const next = { ...g, nodes: g.nodes.map((n) => (n.id === "e1" && n.kind === "email" ? { ...n, config: { ...n.config, subject: "A new first email" } } : n)) };
    saveAutomation(admin(), { id: aid, version: v(aid), name: "Welcome", graph: next });
    const after = automationRuns(admin(), { id: aid }).runs[0]!;
    expect(after.steps.map((s) => s.says)).toEqual(before.steps.map((s) => s.says));
    expect(after.steps.find((s) => s.node === "e1")!.says).not.toContain("A new first email");
    expect(after.says).toBe(before.says);
  });

  it("stops a waiting run where it stands, and refuses one that has ended", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    const runId = runsOf(aid)[0]!.id;
    expect(stopRun(admin(), { runId })).toEqual({ id: runId });
    expect(runsOf(aid)[0]).toMatchObject({ status: "stopped", node_id: null });
    expect(stepsOf(runId)).toEqual(["t:started", "e1:sent", "w:stopped"]);
    expect(audit("automation.run_stopped")).toEqual([{ automation: aid, run: runId, name: "Welcome" }]);
    expect(() => stopRun(admin(), { runId })).toThrow(expect.objectContaining({ status: 409 }));
    expect(() => stopRun(admin(), { runId: "nope" })).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("deletes an automation with its runs and steps, taking back its mail still waiting in the outbox", () => {
    const aid = make(welcome());
    approve(ANA);
    advanceRuns(db, T0);
    run("insert into outbox (kind, recipient, subject, body, topic, next_at, created_at, updated_at) values ('email', 'x@x.test', 'Other', 'b', 'event:e1', 1, 1, 1)");
    expect(deleteAutomation(admin(), { id: aid })).toEqual({ id: aid });
    expect(mails().map((m) => m.subject)).toEqual(["Other"]);
    expect(get<{ n: number }>("select count(*) as n from automation_runs").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from automation_steps").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from automation_versions").n).toBe(0);
    expect(audit("automation.deleted")).toEqual([{ name: "Welcome", runs: 1, retired: 1 }]);
    expect(() => getAutomation(admin(), { id: aid })).toThrow(expect.objectContaining({ status: 404 }));
  });

  it("a deleted account's runs and steps go with it, by cascade and through erasePerson", () => {
    const aid = make(welcome());
    approve(ANA);
    approve(BEA);
    advanceRuns(db, T0);
    run(`delete from "user" where id = ?`, ANA);
    expect(runsOf(aid).map((r) => r.user_id)).toEqual([BEA]);
    erasePerson(db, { userId: BEA, email: `${BEA}@x.test` });
    expect(get<{ n: number }>("select count(*) as n from automation_runs").n).toBe(0);
    expect(get<{ n: number }>("select count(*) as n from automation_steps").n).toBe(0);
    expect(mails().filter((m) => m.recipient === `${BEA}@x.test`)).toEqual([]);
  });
});

describe("manual enrolment and the member picker", () => {
  it("finds approved members by name only, never by address and never a pending one", () => {
    user(id("f1"), "Ana 50%_off");
    expect(memberChoices(admin(), { q: "a" })).toEqual([]);
    expect(memberChoices(admin(), { q: "Cy" })).toEqual([{ id: CY, name: "Cy Park" }]);
    expect(memberChoices(admin(), { q: "Pen" })).toEqual([]);
    expect(memberChoices(admin(), { q: "na 50%_" })).toEqual([{ id: id("f1"), name: "Ana 50%_off" }]);
    expect(memberChoices(admin(), { q: "An_" })).toEqual([]);
    expect(memberChoices(admin(), { q: "x.test" })).toEqual([]);
    // Accents, apostrophes and word order aside, as in the admin's other searches.
    user(id("f2"), "Zoë O’Brien");
    for (const q of ["zoe", "obrien", "O'Brien Zoë"]) expect(memberChoices(admin(), { q }), q).toEqual([{ id: id("f2"), name: "Zoë O’Brien" }]);
  });

  it("adds approved members to a manual automation that is on, each once, at most 50 at a time", () => {
    const g = welcome("manual");
    const aid = make(g);
    expect(enrollMembers(admin(), { id: aid, memberIds: [CY, PEN, CY] })).toEqual({ started: 1 });
    expect(enrollMembers(admin(), { id: aid, memberIds: [CY] })).toEqual({ started: 0 });
    expect(runsOf(aid).map((r) => [r.user_id, r.subject_ref])).toEqual([[CY, "manual"]]);
    expect(audit("automation.members_added")).toEqual([{ name: "Welcome", asked: 2, started: 1 }, { name: "Welcome", asked: 1, started: 0 }]);
    expect(() => enrollMembers(admin(), { id: aid, memberIds: Array.from({ length: 51 }, (_, i) => id(`x${i}`)) })).toThrow(expect.objectContaining({ status: 400 }));
    setAutomationStatus(admin(), { id: aid, on: false });
    expect(() => enrollMembers(admin(), { id: aid, memberIds: [CY] })).toThrow(expect.objectContaining({ status: 409, code: "NOT_ON" }));
    const approval = make(welcome(), { name: "On approval" });
    expect(() => enrollMembers(admin(), { id: approval, memberIds: [CY] })).toThrow(expect.objectContaining({ status: 409, code: "NOT_MANUAL" }));
    // A manual trigger is never fired by an approval.
    approve(ANA);
    expect(runsOf(aid)).toHaveLength(1);
  });

  it("wakes the worker once the enrolment commits, so the first email goes now and not at the next tick", () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    vi.setSystemTime(T0);
    const aid = make(welcome("manual"));
    startAutomations(db);
    enrollMembers(admin(), { id: aid, memberIds: [CY] });
    expect(runsOf(aid)[0]).toMatchObject({ node_id: "t" });
    vi.runOnlyPendingTimers();
    expect(runsOf(aid)[0]).toMatchObject({ node_id: "w" });
    expect(mails().map((m) => m.subject)).toEqual(["Welcome, Cy"]);
  });
});

describe("the builder's preview of an email", () => {
  it("draws it in the mail's own layout for the reader's constellation, and sends and keeps nothing", () => {
    const { html } = previewAutomationEmail(admin(), { subject: "Add a photo, so members know it’s you", body: "Hi {{first_name}},\n\nSee you soon.\n\nAdd my photo: {{account_link}}\n\nThe Women’s Collective", hood: "wq" });
    expect(html).toContain("Nº2");
    expect(html).toContain('src="/email/seal-western-queens.png"');
    expect(html).toContain("art-your-photo.png");
    expect(html).not.toContain("https://club.test/email/");
    expect(html).toContain("Hi Maya,");
    expect(html).toContain("https://club.test/account");
    expect(html.match(/The Women’s <i>Collective<\/i>/g)).toHaveLength(1);
    expect(mails()).toEqual([]);
    expect(audit("automation.test_sent")).toEqual([]);
  });

  it("gives a reader with no single constellation the black banner, ignores an unknown one, and takes the picture its step chose", () => {
    const none = previewAutomationEmail(admin(), { subject: "Welcome", body: "Hi {{first_name}},\n\nHello.", art: "map-three" }).html;
    expect(none).not.toMatch(/seal-/);
    expect(none).toContain("art-map-three.png");
    expect(previewAutomationEmail(admin(), { subject: "Welcome", body: "x", hood: "zz" }).html).not.toMatch(/seal-/);
  });

  it("shows the design's placeholder lines for an empty subject and empty words, and refuses an unknown tag", () => {
    const { html } = previewAutomationEmail(admin(), { subject: "  ", body: "" });
    expect(html).toContain("[Your headline]");
    expect(html).toContain("[Your message]");
    expect(html).toContain("Hi Maya,");
    expect(() => previewAutomationEmail(admin(), { subject: "Hi {{nick}}", body: "x" })).toThrow(expect.objectContaining({ status: 400, code: "UNKNOWN_TAG" }));
    expect(() => previewAutomationEmail(admin(), { subject: "S", body: "x".repeat(5001) })).toThrow(expect.objectContaining({ status: 400 }));
  });
});

describe("a member with no neighborhood yet", () => {
  it("gets the band of the area her application came through, as the site shows it", () => {
    make(welcome());
    run("update profiles set neighborhood = null where id = ?", ANA);
    run("insert into applications (id, user_id, full_name, email, neighborhood, answers) values ('app-ana', ?, 'Ana Lima', ?, 'Park Slope', ?)", ANA, `${ANA}@x.test`, JSON.stringify({ area: "brownstone-brooklyn" }));
    approve(ANA);
    advanceRuns(db, T0);
    expect(JSON.parse(get<{ look: string }>("select look from outbox where kind = 'email' order by id").look)).toMatchObject({ hood: "sb" });
  });
});

describe("a test email", () => {
  it("goes to the admin herself through notify(), with her own details in the tags and her one-click unsubscribe", () => {
    expect(sendTestEmail(admin(), { subject: "Hi {{first_name}}", body: "Dear {{name}}, see {{events_link}}" })).toEqual({ sent: true });
    const [mail] = mails();
    expect(mail).toMatchObject({ recipient: `${ADA}@x.test`, subject: "Hi Ada", topic: `automation-test:${ADA}` });
    expect(mail!.body).toContain("Dear Ada Admin, see https://club.test/events");
    expect(mail!.body).toMatch(/unsubscribe#t=/);
    expect(audit("automation.test_sent")).toEqual([{}]);
  });

  it("refuses an unknown tag, an empty subject and, while her own Community email is off, sends nothing", () => {
    expect(() => sendTestEmail(admin(), { subject: "Hi {{nick}}", body: "x" })).toThrow(expect.objectContaining({ status: 400, code: "UNKNOWN_TAG" }));
    expect(() => sendTestEmail(admin(), { subject: " ", body: "x" })).toThrow(expect.objectContaining({ status: 400 }));
    expect(() => sendTestEmail(admin(), { subject: "S", body: "x".repeat(5001) })).toThrow(expect.objectContaining({ status: 400 }));
    run("insert into notification_prefs (user_id, grp, email, updated_at) values (?, 'community', 'off', 1)", ADA);
    expect(() => sendTestEmail(admin(), { subject: "S", body: "B" })).toThrow(expect.objectContaining({ status: 409, code: "EMAIL_OFF" }));
    expect(mails()).toEqual([]);
  });

  it("is limited per admin", () => {
    const other = id("a2");
    user(other, "Other Admin");
    run("insert into user_roles (user_id, role) values (?, 'admin')", other);
    for (let i = 0; i < TESTS_PER_10_MIN; i++) sendTestEmail(as(other), { subject: "S", body: "B" });
    expect(() => sendTestEmail(as(other), { subject: "S", body: "B" })).toThrow(expect.objectContaining({ status: 429 }));
  });
});

describe("the trigger hooks on the real paths", () => {
  it("member.approved fires from an application's approval, which made her a member", () => {
    const aid = make(welcome());
    const app = get<{ id: string }>("insert into applications (email, full_name, user_id) values (?, 'Ana Lima', ?) returning id", `${ANA}@x.test`, ANA).id;
    reviewApplication(admin(), { id: app, status: "approved" });
    expect(runsOf(aid).map((r) => r.user_id)).toEqual([ANA]);
  });

  it("member.approved does not fire on undo-decline, which makes her pending", () => {
    const aid = make(welcome());
    setMemberStatus(admin(), { id: ANA, status: "declined" });
    setMemberStatus(admin(), { id: ANA, status: "pending" });
    expect(runsOf(aid)).toEqual([]);
  });

  describe("event.going from a member's own RSVP", () => {
    // Cal's owner RSVP list, per event.
    let owner = new Map<string, { email: string; status: string }[]>();
    beforeEach(() => {
      owner = new Map();
      vi.stubEnv("CAL_API_KEY", "secret-test-key");
      vi.stubEnv("CAL_API_URL", "http://cal.test");
      vi.stubEnv("CAL_WEB_URL", "https://cal.example");
      vi.stubEnv("CAL_WEB_PRIVATE_URL", "http://cal-web.test");
      clearCalCache();
      const ok = (data: unknown) => Response.json({ status: "success", data });
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith("/me")) return ok({ username: "twc", name: "TWC" });
        const rsvps = /\/community-events\/([^/]+)\/rsvps$/.exec(url.pathname);
        if (rsvps) {
          const list = owner.get(rsvps[1]!) ?? [];
          if ((init?.method ?? "GET") === "POST") {
            const body = JSON.parse(String(init!.body)) as { email: string; status: string };
            owner.set(rsvps[1]!, [...list.filter((r) => r.email !== body.email), { email: body.email, status: body.status }]);
            return ok({ uid: "r9", ...body });
          }
          return ok(list.map((r, n) => ({ uid: `r${n}`, name: "X", plusOnes: 0, note: null, createdAt: "", updatedAt: "", ...r })));
        }
        const uid = /\/community-events\/([^/]+)$/.exec(url.pathname)?.[1] ?? "e";
        return ok({ uid, slug: uid, title: "E", status: "SCHEDULED", startTime: new Date(T0 + DAY).toISOString(), endTime: new Date(T0 + DAY + 3600_000).toISOString(), timeZone: "America/New_York", capacity: null, spotsLeft: null, attendees: [], host: { name: "H", username: "twc" }, goingCount: 0, maybeCount: 0 });
      }));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      clearCalCache();
    });

    it("starts a run when her answer becomes Going, once per event, and none for Maybe", async () => {
      const aid = make(welcome("event.going"));
      await setMemberRsvp(as(CY), { eventId: "supper", status: "MAYBE" });
      expect(runsOf(aid)).toEqual([]);
      await setMemberRsvp(as(CY), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(CY), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(CY), { eventId: "supper", status: "NOT_GOING" });
      await setMemberRsvp(as(CY), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(CY), { eventId: "walk", status: "GOING" });
      expect(runsOf(aid).map((r) => [r.user_id, r.subject_ref]).sort()).toEqual([[CY, "supper"], [CY, "walk"]]);
    });

    it("stops her waiting runs for that event alone when her answer stops being Going", async () => {
      const aid = make(welcome("event.going"));
      const other = make(welcome("member.approved"), { name: "Approved" });
      user(id("d1"), "Di Fox");
      await setMemberRsvp(as(CY), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(CY), { eventId: "walk", status: "GOING" });
      await setMemberRsvp(as(id("d1")), { eventId: "supper", status: "GOING" });
      approve(ANA);
      await setMemberRsvp(as(CY), { eventId: "supper", status: "MAYBE" });
      const status = () => Object.fromEntries(runsOf(aid).map((r) => [`${r.user_id === CY ? "cy" : "di"}:${r.subject_ref}`, r.status]));
      expect(status()).toEqual({ "cy:supper": "stopped", "cy:walk": "waiting", "di:supper": "waiting" });
      const stopped = runsOf(aid).find((r) => r.user_id === CY && r.subject_ref === "supper")!;
      expect(stepsOf(stopped.id)).toEqual(["t:started", "t:stopped"]);
      expect(stopped).toMatchObject({ node_id: null, due_at: null });
      await setMemberRsvp(as(CY), { eventId: "walk", status: "NOT_GOING" });
      expect(status()["cy:walk"]).toBe("stopped");
      expect(runsOf(other)[0]!.status).toBe("waiting");
    });

    describe("their unsent mail", () => {
      /** trigger → one email and done: its run has ended by the time the mail waits in the outbox. */
      const oneEmail = { nodes: [{ ...T, config: { trigger: "event.going" } }, email("e1", "See you there")], edges: [edge("t", "e1")] } as unknown as Graph;
      const DI = id("d1");
      const who = (recipient: string) => (recipient === `${CY}@x.test` ? "cy" : recipient === `${DI}@x.test` ? "di" : recipient);
      const pending = () => all<{ recipient: string; topic: string }>("select recipient, topic from outbox where kind = 'email' and status = 'pending' and topic like 'automation:%'")
        .map((m) => `${who(m.recipient)}|${m.topic}`).sort();
      let aid = "";
      let other = "";
      beforeEach(async () => {
        user(DI, "Di Fox");
        aid = make(welcome("event.going"));
        other = make(oneEmail, { name: "See you" });
        for (const [member, event] of [[CY, "supper"], [DI, "supper"], [CY, "walk"]] as const) await setMemberRsvp(as(member), { eventId: event, status: "GOING" });
        advanceRuns(db, T0);
        expect(runsOf(other).map((r) => r.status)).toEqual(["done", "done", "done"]);
      });
      const everyone = () => [
        `cy|${eventTopicOf(aid, "supper")}`, `cy|${eventTopicOf(other, "supper")}`, `cy|${eventTopicOf(aid, "walk")}`, `cy|${eventTopicOf(other, "walk")}`,
        `di|${eventTopicOf(aid, "supper")}`, `di|${eventTopicOf(other, "supper")}`,
      ].sort();

      it("carry the event in their topic", () => {
        expect(pending()).toEqual(everyone());
      });

      it("of hers alone for that event are taken back when she says she can't go, from runs waiting and done alike", async () => {
        await setMemberRsvp(as(CY), { eventId: "supper", status: "NOT_GOING" });
        expect(pending()).toEqual(everyone().filter((m) => !(m.startsWith("cy|") && m.endsWith(":event:supper"))));
      });

      it("of everyone for that event are taken back when it is cancelled, from runs waiting and done alike, and no other event's", async () => {
        await cancelAdminEvent(admin(), { uid: "supper" });
        expect(pending()).toEqual([`cy|${eventTopicOf(aid, "walk")}`, `cy|${eventTopicOf(other, "walk")}`].sort());
      });

      it("of an automation that is deleted go with it, every event's, and another automation's stay", () => {
        deleteAutomation(admin(), { id: other });
        expect(pending()).toEqual(everyone().filter((m) => !m.includes(other)));
      });
    });

    it("stops every waiting run for an event when an admin cancels it, and no other event's", async () => {
      const aid = make(welcome("event.going"));
      user(id("d1"), "Di Fox");
      await setMemberRsvp(as(CY), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(id("d1")), { eventId: "supper", status: "GOING" });
      await setMemberRsvp(as(CY), { eventId: "walk", status: "GOING" });
      await cancelAdminEvent(admin(), { uid: "supper" });
      const bySubject = runsOf(aid).map((r) => `${r.subject_ref}:${r.status}`).sort();
      expect(bySubject).toEqual(["supper:stopped", "supper:stopped", "walk:waiting"]);
      for (const r of runsOf(aid).filter((r) => r.subject_ref === "supper")) expect(stepsOf(r.id)).toEqual(["t:started", "t:stopped"]);
    });
  });
});
