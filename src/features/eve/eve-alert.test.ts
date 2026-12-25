// When Eve's model or service fails, the admins hear of it once (admin.eve_down), read on the server from the stream as it
// passes, and a refusal, a Stop or a failed lookup is not a failure.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { ALERT_EVERY_MS, ALERT_TOPIC, alertEveDown, failureIn, watchForFailure } from "./eve-alert.server";
import { resetEveGrants, resetSessionSweep, resetWriteLimits, proxyEve } from "./eve.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const OTHER_ADMIN = "00000000-0000-4000-8000-00000000000b";
const MEMBER = "00000000-0000-4000-8000-00000000000c";
let db: DB;
const as = (id: string | null): Ctx => ({ db, actor: id ? { id, email: `${id}@x.test` } : null });

beforeEach(() => {
  vi.stubEnv("EVE_SHARED_SECRET", "s".repeat(40));
  vi.stubEnv("EVE_URL", "http://eve.invalid");
  vi.stubEnv("ADMIN_ALERT_TO", "");
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const id of [ADMIN, OTHER_ADMIN, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin'), (?, 'admin')").run(ADMIN, OTHER_ADMIN);
  db.prepare("insert into eve_sessions (session_id, actor_id) values ('s1', ?)").run(ADMIN);
  resetEveGrants();
  resetWriteLimits();
  resetSessionSweep();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const alerts = () => db.prepare("select recipient, subject, body from outbox where topic = ?").all(ALERT_TOPIC) as { recipient: string; subject: string; body: string }[];
const fact = (type: string, data: Record<string, unknown>) => `${JSON.stringify({ at: new Date().toISOString(), facts: [{ type, scope: { turnId: "t1" }, data }] })}\n`;
const failedTurn = fact("turn.settled", { turnId: "t1", outcome: "failed", error: { code: "MODEL_FAILED", message: "401 invalid api key sk-live-0123456789 for Rosa Member’s question about her refund" } });
const get = (query = "") => new Request(`http://app.test/api/eve/v1/session/s1/stream${query}`);
const stream = async (lines: string, query = "") => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(lines, { status: 200, headers: { "content-type": "application/x-ndjson" } })));
  const response = await proxyEve(as(ADMIN), get(query), "v1/session/s1/stream");
  return { response, text: await response.text() };
};

describe("the admins' alert that Eve isn't answering", () => {
  it("is sent once for a turn that ends in a model error, passes the stream on untouched, and says nothing of the failure", async () => {
    const lines = fact("turn.started", { turnId: "t1" }) + failedTurn;
    const { response, text } = await stream(lines);
    expect(response.status).toBe(200);
    expect(text).toBe(lines);
    const sent = alerts();
    expect(sent.map((a) => a.recipient).sort()).toEqual([`${ADMIN}@x.test`, `${OTHER_ADMIN}@x.test`]);
    expect(sent[0]!.subject).toBe("Eve isn’t answering");
    expect(sent[0]!.body).toMatch(/model key[^]*credit/);
    // Nothing of the failed message, the member, a key or the provider's own words.
    expect(sent.map((a) => a.body + a.subject).join("\n")).not.toMatch(/sk-live|Rosa|refund|401|MODEL_FAILED|invalid api key/i);
    // The bell rings for each admin, in the System group.
    expect(db.prepare("select count(*) as n from notifications where kind = 'admin.eve_down'").get()).toEqual({ n: 2 });
  });

  it("is sent once however many turns fail, and again only after six hours, across a restart too", async () => {
    await stream(failedTurn);
    await stream(failedTurn);
    await stream(fact("session.ended", { outcome: "failed", error: { code: "X", message: "y" } }));
    expect(alerts()).toHaveLength(2); // two admins, one alert
    // A restart keeps no memory of its own: the outbox is what says it was sent.
    resetEveGrants(); resetSessionSweep();
    await stream(failedTurn);
    expect(alerts()).toHaveLength(2);
    const sentAt = (db.prepare("select max(created_at) as at from outbox where topic = ?").get(ALERT_TOPIC) as { at: number }).at;
    expect(alertEveDown(db, sentAt + ALERT_EVERY_MS - 1)).toBe(false);
    expect(alertEveDown(db, sentAt + ALERT_EVERY_MS + 60_000)).toBe(true);
    expect(alerts()).toHaveLength(4);
  });

  it("is not sent for a refusal, a Stop, the usage limit, a failed lookup, a replay, or Eve's own 4xx", async () => {
    const quiet = [
      fact("turn.settled", { turnId: "t1", outcome: "cancelled" }), // Stop
      fact("turn.settled", { turnId: "t1", outcome: "completed", reply: ["p"] }),
      fact("turn.paused", { turnId: "t1", awaiting: [{ interactionId: "i1" }] }), // the usage limit's budget prompt
      fact("call.settled", { callId: "c1", outcome: "failed", error: { code: "TOOL", message: "That member isn’t there." } }), // a lookup that failed
      fact("delivery.settled", { deliveryId: "d1", outcome: "refused", reason: "not allowed" }),
      fact("model.retried", { runId: "r1", attempt: 0, error: { code: "RATE", message: "slow down" } }),
    ].join("");
    await stream(quiet);
    // A replay of a conversation (restoring it) holds failures that are old news, so does a line stamped long ago.
    await stream(failedTurn, "?startIndex=0&follow=false");
    await stream(`${JSON.stringify({ at: new Date(Date.now() - 3_600_000).toISOString(), facts: [{ type: "turn.settled", data: { outcome: "failed" } }] })}\n`);
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: "ended" }, { status: 409 })));
    expect((await proxyEve(as(ADMIN), new Request("http://app.test/api/eve/v1/session/s1", { method: "POST", body: JSON.stringify({ message: "hi" }), headers: { "content-length": "16" } }), "v1/session/s1")).status).toBe(409);
    expect(alerts()).toHaveLength(0);
  });

  it("is not sent for a refusal the app itself makes: a signed-out admin, a member, another admin's conversation, a limit", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(failedTurn)));
    expect((await proxyEve(as(null), get(), "v1/session/s1/stream")).status).toBe(401);
    expect((await proxyEve(as(MEMBER), get(), "v1/session/s1/stream")).status).toBe(403);
    db.prepare("insert into eve_sessions (session_id, actor_id) values ('s2', ?)").run(OTHER_ADMIN);
    expect((await proxyEve(as(ADMIN), get(), "v1/session/s2/stream")).status).toBe(404);
    vi.stubEnv("EVE_DAILY_MESSAGES", "1");
    const say = () => new Request("http://app.test/api/eve/v1/session", { method: "POST", body: JSON.stringify({ message: "hi" }), headers: { "content-length": "16" } });
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ sessionId: "s3" })));
    expect((await proxyEve(as(ADMIN), say(), "v1/session")).status).toBe(200);
    expect((await proxyEve(as(ADMIN), say(), "v1/session")).status).toBe(429);
    expect(alerts()).toHaveLength(0);
  });

  it("is sent when Eve can't be reached or answers with a server error, but not when the admin gave up waiting", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    const aborted = new AbortController();
    aborted.abort();
    expect((await proxyEve(as(ADMIN), new Request("http://app.test/api/eve/v1/session/s1/stream", { signal: aborted.signal }), "v1/session/s1/stream")).status).toBe(502);
    expect(alerts()).toHaveLength(0);
    expect((await proxyEve(as(ADMIN), get(), "v1/session/s1/stream")).status).toBe(502);
    expect(alerts()).toHaveLength(2);
    // Later, from another failure: a 500 from the service, still only the one alert.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));
    expect((await proxyEve(as(ADMIN), get(), "v1/session/s1/stream")).status).toBe(500);
    expect(alerts()).toHaveLength(2);
  });

  it("never holds the stream back: each chunk goes on before the next one has come, and a line split across chunks is still read", async () => {
    const encoder = new TextEncoder();
    let push!: (text: string) => void;
    let finish!: () => void;
    const body = new ReadableStream<Uint8Array>({ start(controller) { push = (text) => controller.enqueue(encoder.encode(text)); finish = () => controller.close(); } });
    const seen: string[] = [];
    const failures: number[] = [];
    const reader = watchForFailure(body, () => failures.push(1)).getReader();
    push("{\"progress\":{\"type\":\"content.delta\"}}\n");
    seen.push(new TextDecoder().decode((await reader.read()).value));
    expect(seen).toEqual(["{\"progress\":{\"type\":\"content.delta\"}}\n"]);
    const half = failedTurn.length >> 1;
    push(failedTurn.slice(0, half));
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(failedTurn.slice(0, half));
    expect(failures).toHaveLength(0);
    push(failedTurn.slice(half));
    await reader.read();
    expect(failures).toHaveLength(1);
    // A last line with no newline is read when the stream ends.
    push(failedTurn.trimEnd());
    finish();
    await reader.read();
    expect((await reader.read()).done).toBe(true);
    expect(failures).toHaveLength(2);
  });

  it("reads a failure only from a turn or a conversation that ended", () => {
    expect(failureIn(failedTurn)).toBe(true);
    expect(failureIn(fact("session.ended", { outcome: "failed" }))).toBe(true);
    expect(failureIn(fact("session.ended", { outcome: "completed" }))).toBe(false);
    expect(failureIn(fact("call.settled", { outcome: "failed" }))).toBe(false);
    expect(failureIn("not json but failed\n")).toBe(false);
    expect(failureIn(`{"progress":{"type":"content.delta","data":{"delta":"failed"}}}`)).toBe(false);
  });
});
