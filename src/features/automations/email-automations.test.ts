// Email-triggered automations (migration 0083): a new email at a club address starts a run, a reply answers in the
// thread, a wait for their reply resumes on their answer or ends when it runs out, and the sender's address answers a
// condition. Also the graph rules that keep email steps and member steps on their own triggers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { runOutbox } from "@/server/outbox";
import { GMAIL_ENV } from "@/test/fake-gmail";
import { automationRuns, createAutomation, getAutomation, saveAutomation, setAutomationStatus, stopRun } from "./automations.server";
import { advanceRuns, inboundMail, isAutomatedMail, topicOf } from "./engine.server";
import { parseGraph, problems, type Graph } from "./graph";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const DAY = 86_400_000;
const T0 = Date.parse("2026-12-20T15:00:00.000Z");
let db: DB;
const as = (who: string | null): Ctx => ({ db, actor: who ? { id: who, email: `${who}@x.test` } : null });
const admin = () => as(ADMIN);
const get = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as T;
const all = <T,>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as T[];
const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

const edge = (from: string, to: string, port = "next") => ({ from, port, to });
const trigger = { id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "email.received" } } as const;
const reply = (id: string, body: string) => ({ id, kind: "reply", x: 0, y: 0, config: { body } }) as const;
const waitReply = (id: string, amount: number, unit: "days" | "minutes" = "days") => ({ id, kind: "wait_reply", x: 0, y: 0, config: { amount, unit } }) as const;
const cond = (id: string, field: string, value = "") => ({ id, kind: "condition", x: 0, y: 0, config: { field, value } }) as const;

/** "Reply to anyone whose email contains teddy: gotcha; if they reply, mission accomplished." */
const THANKS: Graph = {
  nodes: [trigger, cond("c", "sender_email", "teddy"), reply("r1", "gotcha"), waitReply("w", 7), reply("r2", "mission accomplished")],
  edges: [edge("t", "c"), edge("c", "r1", "yes"), edge("r1", "w"), edge("w", "r2")],
} as unknown as Graph;

const v = (aid: string) => get<{ version: number }>("select version from automations where id = ?", aid).version;
function make(graph: Graph, name = "Reply to teddy"): string {
  const { id } = createAutomation(admin(), { name });
  saveAutomation(admin(), { id, version: v(id), name, graph });
  setAutomationStatus(admin(), { id, on: true });
  return id;
}
function mail(id: string, thread: string, at: number, from: string, extra: { subject?: string; messageId?: string; refs?: string } = {}) {
  run(`insert into gmail_messages (id, thread_id, internal_date, from_addr, to_addr, cc_addr, reply_to, subject, message_id, refs, unread, inbox, sent, spam, trash, attachments, starred)
       values (?, ?, ?, ?, 'info@thewomenscollective.club', '', '', ?, ?, ?, 1, 1, 0, 0, 0, 0, 0)`,
  id, thread, at, from, extra.subject ?? "Hello", extra.messageId ?? `<${id}@x.test>`, extra.refs ?? "");
  return get<{ id: string; thread_id: string; internal_date: number; from_addr: string; reply_to: string; subject: string; message_id: string; refs: string; inbox: number; sent: number; spam: number; trash: number }>(
    "select id, thread_id, internal_date, from_addr, reply_to, subject, message_id, refs, inbox, sent, spam, trash from gmail_messages where id = ?", id)!;
}
const runsOf = (aid: string) => all<{ id: string; user_id: string | null; email: string | null; thread_id: string | null; mail_id: string | null; status: string; node_id: string | null; due_at: number | null; arrived: number }>(
  "select id, user_id, email, thread_id, mail_id, status, node_id, due_at, arrived from automation_runs where automation_id = ? order by started_at, id", aid);
const stepsOf = (runId: string) => all<{ node_id: string; outcome: string }>("select node_id, outcome from automation_steps where run_id = ? order by id", runId).map((s) => `${s.node_id}:${s.outcome}`);
const mails = () => all<{ recipient: string; subject: string; body: string; headers: string | null; from_addr: string | null; look: string | null; topic: string | null }>(
  "select recipient, subject, body, headers, from_addr, look, topic from outbox where kind = 'email' order by id");

beforeEach(() => {
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("GMAIL_ACCOUNT", "");
  vi.stubEnv("GMAIL_CLIENT_ID", "");
  vi.stubEnv("GMAIL_CLIENT_SECRET", "");
  vi.stubEnv("GMAIL_TOKEN_KEY", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  db = openDb(":memory:");
  run(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Ada Admin', 'ada@x.test', 1, '2026-01-01', '2026-01-01')`, ADMIN);
  run("insert into user_roles (user_id, role) values (?, 'admin')", ADMIN);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the graph's rules for email automations", () => {
  it("accepts a reply flow: sender address, replies, a wait for their reply", () => {
    expect(problems(THANKS)).toEqual([]);
  });

  it("keeps email steps and member steps on their own triggers", () => {
    const wrong = parseGraph({
      nodes: [
        trigger,
        { id: "e", kind: "email", x: 0, y: 0, config: { subject: "Hi", body: "There" } },
        { id: "w", kind: "wait", x: 0, y: 0, config: { amount: 1, unit: "days" } },
        cond("m", "has_photo"),
        reply("r", "Thanks"),
        waitReply("wr", 1),
        cond("s", "sender_email", "teddy"),
      ],
      edges: [edge("t", "e"), edge("e", "w"), edge("w", "m"), edge("m", "r", "yes"), edge("r", "wr"), edge("wr", "s")],
    })!;
    expect(problems(wrong).map((p) => p.message)).toEqual([
      "When an email arrives, use “Reply to the email” instead of “Send an email”.",
      "When an email arrives, ask about the sender’s address instead.",
    ]);
    const member = parseGraph({
      nodes: [{ id: "t", kind: "trigger", x: 0, y: 0, config: { trigger: "member.approved" } }, reply("r", "Hi"), waitReply("w", 1), cond("c", "sender_email", "x"), { id: "e", kind: "email", x: 0, y: 0, config: { subject: "S", body: "B" } }],
      edges: [edge("t", "r"), edge("r", "w"), edge("w", "c"), edge("c", "e", "yes")],
    })!;
    expect(problems(member).map((p) => p.message)).toEqual([
      "A reply only works when a new email arrives. Use “Send an email” instead.",
      "Waiting for a reply only works when a new email arrives.",
      "Asking about the sender’s address only works when a new email arrives.",
    ]);
  });

  it("wants the reply's words, a sender text, and a reply wait within its limits", () => {
    const g = parseGraph({
      nodes: [trigger, cond("c", "sender_email", "  "), reply("r", " "), waitReply("w", 91)],
      edges: [edge("t", "c"), edge("c", "r", "yes"), edge("r", "w")],
    })!;
    expect(problems(g).map((p) => p.message)).toEqual([
      "Say what their email address should contain.",
      "This reply needs its words.",
      "A wait for a reply is between 1 minute and 90 days.",
    ]);
  });
});

describe("email.received runs", () => {
  it("starts on a new email, replies with gotcha, waits, resumes on their reply, and sends mission accomplished", async () => {
    const aid = make(THANKS);
    const first = mail("m1", "t1", T0, "Teddy <Teddy@Example.test>");
    expect(inboundMail(db, first, true, T0)).toEqual({ resumed: 0, started: 1 });
    const [started] = runsOf(aid);
    expect(started).toMatchObject({ user_id: null, email: "teddy@example.test", thread_id: "t1", mail_id: "m1", status: "waiting", node_id: "t", arrived: 0 });
    expect(stepsOf(started!.id)).toEqual(["t:started"]);

    expect(advanceRuns(db, T0)).toBe(1);
    const [gotcha] = mails();
    expect(gotcha).toMatchObject({ recipient: "teddy@example.test", subject: "Re: Hello", body: "gotcha\n", from_addr: "info@thewomenscollective.club", look: '{"reply":true}', topic: topicOf(aid) });
    expect(JSON.parse(gotcha!.headers!)).toEqual({ "In-Reply-To": "<m1@x.test>", References: "<m1@x.test>" });
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w", due_at: T0 + 7 * DAY, arrived: 0 });
    expect(stepsOf(started!.id)).toEqual(["t:started", "c:yes", "r1:sent"]);

    // Their reply: in the same conversation, so it never starts another run; it resumes the wait at once.
    const second = mail("m2", "t1", T0 + DAY, "teddy@example.test", { subject: "Re: Hello", refs: "<m1@x.test>" });
    expect(inboundMail(db, second, false, T0 + DAY)).toEqual({ resumed: 1, started: 0 });
    expect(runsOf(aid)).toHaveLength(1);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "r2", due_at: T0 + DAY, arrived: 1, mail_id: "m2" });
    expect(advanceRuns(db, T0 + DAY)).toBe(1);
    expect(mails().map((m) => [m.subject, m.body])).toEqual([["Re: Hello", "gotcha\n"], ["Re: Hello", "mission accomplished\n"]]);
    expect(JSON.parse(mails()[1]!.headers!)).toEqual({ "In-Reply-To": "<m2@x.test>", References: "<m1@x.test> <m2@x.test>" });
    expect(runsOf(aid)[0]).toMatchObject({ status: "done", node_id: null, due_at: null, arrived: 0 });
    expect(stepsOf(started!.id)).toEqual(["t:started", "c:yes", "r1:sent", "w:replied", "r2:sent"]);

    // The replies really go through the outbox with the club's From and threading headers.
    const sent: { to: string; subject: string; from?: { address: string }; headers?: Record<string, string> }[] = [];
    await runOutbox(db, { send: async (email) => { sent.push(email); return { sent: true }; }, now: () => T0 + 2 * DAY, production: true });
    expect(sent.map((m) => [m.to, m.subject, m.from?.address, m.headers?.["In-Reply-To"]])).toEqual([
      ["teddy@example.test", "Re: Hello", "info@thewomenscollective.club", "<m1@x.test>"],
      ["teddy@example.test", "Re: Hello", "info@thewomenscollective.club", "<m2@x.test>"],
    ]);

    // The admin sees the sender as who the run is for, and can stop a waiting run.
    expect(automationRuns(admin(), { id: aid })).toMatchObject({ total: 1, runs: [{ member: "teddy@example.test", memberId: "", status: "done" }] });
  });

  it("does nothing for a sender whose address doesn't match, and ends the run at the No side", () => {
    const aid = make(THANKS);
    inboundMail(db, mail("m1", "t1", T0, "bob@other.test"), true, T0);
    advanceRuns(db, T0);
    expect(mails()).toEqual([]);
    expect(runsOf(aid)[0]).toMatchObject({ status: "done", node_id: null });
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "c:no"]);
  });

  it("gives up when they don't reply in time, and a reply after the wait ran out doesn't wake it", () => {
    const aid = make(THANKS);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    advanceRuns(db, T0);
    // The worker runs the timeout: the wait for a reply ends the run.
    advanceRuns(db, T0 + 7 * DAY);
    expect(runsOf(aid)[0]).toMatchObject({ status: "done", node_id: null });
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "c:yes", "r1:sent", "w:no_reply"]);
    expect(mails()).toHaveLength(1);

    // Another run, still waiting: a reply dated after its due time is left to the timeout.
    inboundMail(db, mail("m2", "t2", T0, "teddy@example.test"), true, T0);
    const late = mail("m3", "t2", T0 + 8 * DAY, "teddy@example.test");
    expect(inboundMail(db, late, false, T0 + 8 * DAY)).toEqual({ resumed: 0, started: 0 });
  });

  it("doesn't start another run for a reply in the same conversation, and never answers the club's own address", () => {
    const aid = make(THANKS);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    expect(inboundMail(db, mail("m2", "t1", T0 + 1000, "teddy@example.test"), false, T0 + 1000)).toEqual({ resumed: 0, started: 0 });
    expect(runsOf(aid)).toHaveLength(1);
    for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
    expect(inboundMail(db, mail("m3", "t9", T0, "info@thewomenscollective.club"), true, T0)).toEqual({ resumed: 0, started: 0 });
    expect(runsOf(aid)).toHaveLength(1);
  });

  it("counts a reply that came while the run stood at a plain wait, before it reached the wait for one", () => {
    const g = { nodes: [trigger, reply("r1", "gotcha"), { id: "p", kind: "wait", x: 0, y: 0, config: { amount: 2, unit: "days" } }, waitReply("w", 7), reply("r2", "thanks")],
      edges: [edge("t", "r1"), edge("r1", "p"), edge("p", "w"), edge("w", "r2")] } as unknown as Graph;
    const aid = make(g);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    advanceRuns(db, T0);
    // An out-of-office answer isn't one; theirs is, though nothing was waiting for it yet.
    run("update gmail_messages set automated = 1 where id = ?", mail("m2", "t1", T0 + DAY, "teddy@example.test").id);
    expect(inboundMail(db, mail("m3", "t1", T0 + DAY + 1000, "teddy@example.test"), false, T0 + DAY + 1000)).toEqual({ resumed: 0, started: 0 });
    advanceRuns(db, T0 + 2 * DAY);
    expect(stepsOf(runsOf(aid)[0]!.id)).toEqual(["t:started", "r1:sent", "p:waited", "w:replied", "r2:sent"]);
    expect(runsOf(aid)[0]).toMatchObject({ status: "done", mail_id: "m3" });
  });

  it("an out-of-office answer during a plain wait is no reply: the run still waits for one", () => {
    const g = { nodes: [trigger, reply("r1", "gotcha"), { id: "p", kind: "wait", x: 0, y: 0, config: { amount: 2, unit: "days" } }, waitReply("w", 7), reply("r2", "thanks")],
      edges: [edge("t", "r1"), edge("r1", "p"), edge("p", "w"), edge("w", "r2")] } as unknown as Graph;
    const aid = make(g);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    advanceRuns(db, T0);
    run("update gmail_messages set automated = 1 where id = ?", mail("m2", "t1", T0 + DAY, "teddy@example.test").id);
    advanceRuns(db, T0 + 2 * DAY);
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w" });
  });

  it("keeps a reply that came while the automation was off, and answers it once it is on again", () => {
    const aid = make(THANKS);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    advanceRuns(db, T0);
    vi.setSystemTime(T0 + DAY);
    setAutomationStatus(admin(), { id: aid, on: false });
    expect(inboundMail(db, mail("m2", "t1", T0 + 2 * DAY, "teddy@example.test"), false, T0 + 2 * DAY)).toEqual({ resumed: 1, started: 0 });
    advanceRuns(db, T0 + 2 * DAY);
    expect(mails()).toHaveLength(1);
    vi.setSystemTime(T0 + 3 * DAY);
    setAutomationStatus(admin(), { id: aid, on: true });
    advanceRuns(db, T0 + 3 * DAY);
    expect(mails().map((m) => m.body)).toEqual(["gotcha\n", "mission accomplished\n"]);
    expect(runsOf(aid)[0]).toMatchObject({ status: "done" });
  });

  it("never takes a message the sync hands over twice for their reply", () => {
    const two: Graph = { nodes: [trigger, reply("r1", "one"), waitReply("w1", 7), reply("r2", "two"), waitReply("w2", 7), reply("r3", "three")],
      edges: [edge("t", "r1"), edge("r1", "w1"), edge("w1", "r2"), edge("r2", "w2"), edge("w2", "r3")] } as unknown as Graph;
    const aid = make(two);
    const first = mail("m1", "t1", T0, "teddy@example.test");
    inboundMail(db, first, true, T0);
    advanceRuns(db, T0);
    expect(inboundMail(db, first, true, T0 + 60_000)).toEqual({ resumed: 0, started: 0 });
    const second = mail("m2", "t1", T0 + DAY, "teddy@example.test", { refs: "<m1@x.test>" });
    expect(inboundMail(db, second, false, T0 + DAY)).toEqual({ resumed: 1, started: 0 });
    advanceRuns(db, T0 + DAY);
    for (const again of [first, second]) expect(inboundMail(db, again, false, T0 + DAY + 60_000)).toEqual({ resumed: 0, started: 0 });
    expect(runsOf(aid)[0]).toMatchObject({ status: "waiting", node_id: "w2" });
    expect(mails().map((m) => m.body)).toEqual(["one\n", "two\n"]);
  });

  it("starts nothing for a reply whose conversation isn't held here, nor for the club's own mail with another Reply-To", () => {
    const aid = make({ nodes: [trigger, reply("r1", "Thanks")], edges: [edge("t", "r1")] } as unknown as Graph);
    const away = mail("m1", "t-away", T0, "teddy@example.test", { subject: "Automatic reply: Re: Hello", refs: "<m0@x.test>" });
    expect(inboundMail(db, away, true, T0)).toEqual({ resumed: 0, started: 0 });
    for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value);
    const ours = { ...mail("m2", "t2", T0, "info@thewomenscollective.club"), reply_to: "teddy@example.test" };
    expect(inboundMail(db, ours, true, T0)).toEqual({ resumed: 0, started: 0 });
    expect(runsOf(aid)).toEqual([]);
  });

  it("never answers a machine's mail: an auto-reply, a list or bulk mail, or a noreply sender (RFC 3834)", () => {
    const aid = make({ nodes: [trigger, reply("r1", "Thanks")], edges: [edge("t", "r1")] } as unknown as Graph);
    expect(inboundMail(db, { ...mail("m1", "t1", T0, "teddy@example.test"), automated: 1 }, true, T0)).toEqual({ resumed: 0, started: 0 });
    for (const from of ["noreply@stripe.test", "no-reply@cal.test", "MAILER-DAEMON@mx.test", "bounces+123@list.test", "do-not-reply@bank.test"]) {
      expect(inboundMail(db, mail(`m-${from}`, `t-${from}`, T0, from), true, T0), from).toEqual({ resumed: 0, started: 0 });
    }
    expect(runsOf(aid)).toEqual([]);
    // A person whose address only starts like one is still answered.
    expect(inboundMail(db, mail("m9", "t9", T0, "nora@example.test"), true, T0)).toEqual({ resumed: 0, started: 1 });
  });

  it("reads a machine's mail from its headers, and a person's as a person's", () => {
    const h = (o: Record<string, string>) => new Map(Object.entries(o));
    expect(isAutomatedMail(h({ "auto-submitted": "auto-replied" }))).toBe(true);
    expect(isAutomatedMail(h({ "auto-submitted": "auto-generated" }))).toBe(true);
    expect(isAutomatedMail(h({ precedence: "bulk" }))).toBe(true);
    expect(isAutomatedMail(h({ precedence: "list" }))).toBe(true);
    expect(isAutomatedMail(h({ "list-id": "<news.example.test>" }))).toBe(true);
    expect(isAutomatedMail(h({ "list-unsubscribe": "<mailto:u@example.test>" }))).toBe(true);
    expect(isAutomatedMail(h({ "auto-submitted": "no" }))).toBe(false);
    expect(isAutomatedMail(h({ from: "teddy@example.test" }))).toBe(false);
  });

  it("stops a waiting email run, writing its audit row on the run (never an address)", () => {
    const aid = make(THANKS);
    inboundMail(db, mail("m1", "t1", T0, "teddy@example.test"), true, T0);
    advanceRuns(db, T0);
    const [r] = runsOf(aid);
    stopRun(admin(), { runId: r!.id });
    expect(runsOf(aid)[0]).toMatchObject({ status: "stopped", node_id: null });
    const row = get<{ subject_type: string; subject_id: string; detail: string }>("select subject_type, subject_id, detail from audit_log where kind = 'automation.run_stopped'");
    expect(row.subject_type).toBe("automation_run");
    expect(row.subject_id).toBe(r!.id);
    expect(row.detail).not.toContain("teddy@example.test");
  });

  it("keeps the saved graph's trigger as email.received", () => {
    const aid = make(THANKS);
    expect(getAutomation(admin(), { id: aid })).toMatchObject({ trigger: "email.received", problems: [] });
  });
});
