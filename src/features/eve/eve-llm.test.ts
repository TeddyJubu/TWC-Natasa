// The admin chat's client half (audit A-36): "Stop" posts Eve's cancel naming the turn it saw, and an answer is only
// ever the turn that took the message just sent, never the rest of a turn that was stopped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventType, type AGUIEvent, type Message } from "@openuidev/react-headless";
import { holdUnsavedWork } from "@/app/layout/unsaved-work";
import { createEveLLM, LIMIT_REACHED, NEW_CONVERSATION, type Live } from "./eve-llm";

type Line = { facts?: Record<string, unknown>[]; progress?: Record<string, unknown>; $eve?: string };
let lines: Line[] = [];
/** One entry per read of the stream, when a test needs transport records (which take no line) between reads. */
let script: Line[][] | null = null;
let deliveries: string[] = [];
let open = false;
const cancels: { url: string; body: unknown }[] = [];
const reads: number[] = [];
/** Messages posted to Eve, in order; `hold` keeps a post unanswered until its promise settles. */
const sent: string[] = [];
const sentTo: string[] = [];
const bodies: Record<string, unknown>[] = [];
let hold: { delivery?: Promise<void>; cancel?: Promise<void> } = {};
const later = () => {
  let release = () => undefined as void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
};

const encoder = new TextEncoder();
const body = (from: number) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const line of script ? script.shift() ?? [] : lines.slice(from)) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
    if (!open) controller.close();
  },
});

beforeEach(() => {
  lines = [];
  script = null;
  deliveries = ["d1", "d2"];
  open = false;
  cancels.length = 0;
  reads.length = 0;
  sent.length = 0;
  sentTo.length = 0;
  bodies.length = 0;
  hold = {};
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://club.test");
    if (url.pathname.endsWith("/cancel")) {
      cancels.push({ url: url.pathname, body: JSON.parse(String(init?.body ?? "{}")) });
      await hold.cancel;
      return Response.json({ ok: true, sessionId: "s1", deliveryId: "dc" }, { status: 202 });
    }
    if (url.pathname.endsWith("/stream")) {
      const from = Number(url.searchParams.get("startIndex"));
      reads.push(from);
      return new Response(body(from));
    }
    const posted = JSON.parse(String(init?.body)) as { message: string };
    bodies.push(posted);
    sent.push(posted.message);
    sentTo.push(url.pathname);
    await hold.delivery;
    return Response.json({ ok: true, sessionId: "s1", deliveryId: deliveries.shift() });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const user = (text: string) => [{ id: crypto.randomUUID(), role: "user", content: text }] as unknown as Message[];
const consumed = (deliveryId: string, turnId: string): Line => ({ facts: [{ type: "delivery.consumed", data: { deliveryId, turnId, parts: [] } }] });
const text = (turnId: string, value: string): Line => ({ facts: [{ type: "content.completed", scope: { turnId, runId: "r" }, data: { kind: "text", phase: "reply", value } }] });
const settled = (turnId: string, outcome = "completed"): Line => ({ facts: [{ type: "turn.settled", scope: { turnId }, data: { turnId, outcome } }] });
const deltas = (events: AGUIEvent[]) => events.flatMap((e) => (e.type === EventType.TEXT_MESSAGE_CONTENT ? [(e as { delta: string }).delta] : []));

/** Sends one message and reads its answer; `stopAfter` stops (as the Stop button does) once that much text has come. */
async function ask(llm: ReturnType<typeof createEveLLM>, message: string, stopAfter?: number) {
  const controller = new AbortController();
  const response = await llm.send({ messages: user(message), threadId: "t1", signal: controller.signal } as never) as Response;
  const events: AGUIEvent[] = [];
  for await (const event of llm.streamProtocol!.parse(response) as AsyncGenerator<AGUIEvent>) {
    events.push(event);
    if (stopAfter !== undefined && deltas(events).length >= stopAfter) break;
  }
  if (stopAfter !== undefined) controller.abort();
  return { events, controller };
}

describe("Eve's chat client", () => {
  it("sends the admin page she is on with her own message, never with a decision's note, and nothing from any other page", async () => {
    const at = (pathname: string, search = "") => vi.stubGlobal("window", { location: { pathname, search } });
    const post = async (messages: Message[]) => { await createEveLLM().send({ messages, threadId: "t1", signal: new AbortController().signal } as never); return bodies.pop(); };
    at("/admin/members", "?q=Rosa&x=1");
    expect(await post(user("Who is she?"))).toEqual({ message: "Who is she?", page: { path: "/admin/members", q: "Rosa" } });
    const release = holdUnsavedWork();
    at("/admin/forms/ab12cd34");
    expect(await post(user("Rename it"))).toEqual({ message: "Rename it", page: { path: "/admin/forms/ab12cd34", unsaved: true } });
    release();
    expect(await post([{ id: "n", role: "user", name: "note:p1", content: "I confirmed it." }] as unknown as Message[])).toEqual({ message: "I confirmed it.", note: "p1" });
    at("/feed");
    expect(await post(user("Hi"))).toEqual({ message: "Hi" });
  });

  it("carries attached picture ids on the message name in its post, never in her words or anything else", async () => {
    const post = async (messages: Message[]) => { await createEveLLM().send({ messages, threadId: "t1", signal: new AbortController().signal } as never); return bodies.pop(); };
    expect(await post([{ id: "u1", role: "user", name: "uploads:aaaa,bbbb", content: "This is Rosa" }] as unknown as Message[]))
      .toEqual({ message: "This is Rosa", uploads: ["aaaa", "bbbb"] });
  });

  it("\"Stop\" posts Eve's cancel, naming the turn it saw", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Looking that up")];
    open = true;
    const llm = createEveLLM();
    await ask(llm, "Show upcoming events", 1);
    await vi.waitFor(() => expect(cancels).toEqual([{ url: "/api/eve/v1/session/s1/cancel", body: { turnId: "turn_1" } }]));
  });

  it("the next answer is the new message's turn, not the rest of the one that was stopped", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Here are the first")];
    open = true;
    const llm = createEveLLM();
    await ask(llm, "Show upcoming events", 1);
    lines.push(text("turn_1", "…and the rest of the old answer"), settled("turn_1", "cancelled"), consumed("d2", "turn_2"), text("turn_2", "Two forms are open."), settled("turn_2"));
    open = false;
    const { events } = await ask(llm, "Which forms are open?");
    expect(reads).toEqual([0, 2]);
    expect(deltas(events)).toEqual(["Two forms are open."]);
  });

  it("a turn that has already finished is not cancelled by a late stop", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Done."), settled("turn_1")];
    const llm = createEveLLM();
    const { events, controller } = await ask(llm, "Hello");
    controller.abort();
    expect(deltas(events)).toEqual(["Done."]);
    await new Promise((r) => setTimeout(r, 10));
    expect(cancels).toEqual([]);
  });

  it("a stop pressed while Eve is still taking the message cancels it once she has", async () => {
    const posted = later();
    hold.delivery = posted.promise;
    const llm = createEveLLM();
    const controller = new AbortController();
    const sending = llm.send({ messages: user("Draft a long letter"), threadId: "t1", signal: controller.signal } as never);
    sending.catch(() => undefined);
    await vi.waitFor(() => expect(sent).toEqual(["Draft a long letter"]));
    controller.abort();
    posted.release();
    await expect(sending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancels).toEqual([{ url: "/api/eve/v1/session/s1/cancel", body: {} }]);
    expect(reads).toEqual([]);
    // The conversation goes on in the same session.
    await llm.send({ messages: user("Something shorter"), threadId: "t1", signal: new AbortController().signal } as never);
    expect(sentTo).toEqual(["/api/eve/v1/session", "/api/eve/v1/session/s1"]);
  });

  it("a cancel that never answers holds the next message 5 seconds at most", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Looking that up")];
    open = true;
    hold.cancel = new Promise<void>(() => undefined);
    const llm = createEveLLM();
    const controller = new AbortController();
    const response = await llm.send({ messages: user("Show upcoming events"), threadId: "t1", signal: controller.signal } as never) as Response;
    for await (const event of llm.streamProtocol!.parse(response) as AsyncGenerator<AGUIEvent>) if (event.type === EventType.TEXT_MESSAGE_CONTENT) break;
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    controller.abort();
    expect(cancels).toHaveLength(1);
    const next = llm.send({ messages: user("Which forms are open?"), threadId: "t1", signal: new AbortController().signal } as never);
    await vi.advanceTimersByTimeAsync(5_000);
    vi.useRealTimers();
    await next;
    expect(sent).toEqual(["Show upcoming events", "Which forms are open?"]);
  });

  it("a message stopped while it waits on the last stop is never sent", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Looking that up")];
    open = true;
    const taken = later();
    hold.cancel = taken.promise;
    const llm = createEveLLM();
    await ask(llm, "Show upcoming events", 1);
    await vi.waitFor(() => expect(cancels).toHaveLength(1));
    const controller = new AbortController();
    const next = llm.send({ messages: user("Which forms are open?"), threadId: "t1", signal: controller.signal } as never);
    next.catch(() => undefined);
    controller.abort();
    taken.release();
    await expect(next).rejects.toMatchObject({ name: "AbortError" });
    expect(sent).toEqual(["Show upcoming events"]);
    expect(cancels).toHaveLength(1);
  });

  it("the next message waits until Eve has taken the stop, so it can't join the stopped turn", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Looking that up")];
    open = true;
    const taken = later();
    hold.cancel = taken.promise;
    const llm = createEveLLM();
    await ask(llm, "Show upcoming events", 1);
    await vi.waitFor(() => expect(cancels).toHaveLength(1));
    const next = llm.send({ messages: user("Which forms are open?"), threadId: "t1", signal: new AbortController().signal } as never);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toEqual(["Show upcoming events"]);
    taken.release();
    await next;
    expect(sent).toEqual(["Show upcoming events", "Which forms are open?"]);
  });

  it("a stop pressed as Eve refuses the message cancels nothing", async () => {
    lines = [{ facts: [{ type: "delivery.settled", data: { deliveryId: "d1", outcome: "failed" } }] }];
    open = true;
    const llm = createEveLLM();
    const controller = new AbortController();
    const response = await llm.send({ messages: user("Hello"), threadId: "t1", signal: controller.signal } as never) as Response;
    for await (const event of llm.streamProtocol!.parse(response) as AsyncGenerator<AGUIEvent>) {
      if (event.type === EventType.RUN_ERROR) controller.abort();
    }
    await new Promise((r) => setTimeout(r, 10));
    expect(cancels).toEqual([]);
  });

  /** After one answered message in s1, the next post to s1 gets `status`; a new session is s2. */
  function closeS1(status: number, onRefused?: () => void) {
    const base = fetch;
    const streams: string[] = [];
    const ended: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const path = new URL(input, "https://club.test").pathname;
      if (path.endsWith("/end")) {
        ended.push(path);
        return Response.json({ ok: true });
      }
      if (path.endsWith("/stream")) streams.push(path);
      if (path === "/api/eve/v1/session/s1" && init?.method === "POST") {
        sentTo.push(path);
        onRefused?.();
        return Response.json({ error: "This conversation can’t go on." }, { status });
      }
      const answer = await base(input, init);
      if (path === "/api/eve/v1/session" && init?.method === "POST") return Response.json({ ...(await answer.json() as object), sessionId: "s2" });
      return answer;
    }));
    return { streams, ended };
  }

  for (const [status, why] of [[410, "30 days old"], [409, "ended by Eve after a day idle"], [404, "forgotten by the app"]] as const) {
    it(`a conversation ${why} (${status}) gives way to a new one, which says so (audit A-37)`, async () => {
      lines = [consumed("d1", "turn_1"), text("turn_1", "Hello."), settled("turn_1")];
      const llm = createEveLLM();
      await ask(llm, "Hello");
      const { streams } = closeS1(status);
      lines = [consumed("d2", "turn_9"), text("turn_9", "Fresh start."), settled("turn_9")];
      const { events } = await ask(llm, "And now?");
      expect(sentTo).toEqual(["/api/eve/v1/session", "/api/eve/v1/session/s1", "/api/eve/v1/session"]);
      expect(sent.at(-1)).toBe("And now?");
      expect(streams).toEqual(["/api/eve/v1/session/s2/stream"]);
      expect(reads.at(-1)).toBe(0);
      expect(deltas(events)).toEqual([NEW_CONVERSATION, "Fresh start."]);
    });
  }

  it("stopped while a closed conversation refuses, nothing goes to a new one (audit A-37)", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Hello."), settled("turn_1")];
    const llm = createEveLLM();
    await ask(llm, "Hello");
    const controller = new AbortController();
    closeS1(410, () => controller.abort());
    await expect(llm.send({ messages: user("And now?"), threadId: "t1", signal: controller.signal } as never)).rejects.toThrow(/Stopped/);
    expect(sentTo).toEqual(["/api/eve/v1/session", "/api/eve/v1/session/s1"]);
  });

  it("at the conversation's usage ceiling, the chat ends it and the next message starts a new one (audit A-37)", async () => {
    lines = [consumed("d1", "turn_1"), text("turn_1", "Part of it."), { facts: [{ type: "turn.paused", scope: { turnId: "turn_1" }, data: { turnId: "turn_1", awaiting: [{ interactionId: "i1" }] } }] }];
    const llm = createEveLLM();
    const { ended } = closeS1(410);
    const { events } = await ask(llm, "A long job");
    expect(deltas(events)).toEqual(["Part of it."]);
    expect(events.filter((e) => e.type === EventType.RUN_ERROR).map((e) => (e as { message: string }).message)).toEqual([LIMIT_REACHED]);
    await vi.waitFor(() => expect(ended).toEqual(["/api/eve/v1/session/s2/end"]));
    lines = [consumed("d2", "turn_2"), text("turn_2", "New one."), settled("turn_2")];
    await ask(llm, "Next");
    expect(sentTo).toEqual(["/api/eve/v1/session", "/api/eve/v1/session"]);
  });
describe("an answer as it arrives", () => {
  // As Eve sends them: only a part’s first piece carries its kind and scope.
  const delta = (turnId: string, partId: string, piece: string, kind?: string): Line => ({ progress: { type: "content.delta", ...(kind ? { scope: { turnId, runId: "r" } } : {}), data: { partId, ...(kind ? { kind } : {}), delta: piece } } });
  const narration = (turnId: string, partId: string, value: string): Line => ({ facts: [{ type: "content.completed", scope: { turnId }, data: { partId, kind: "text", phase: "narration", value } }] });
  const reply = (turnId: string, partId: string, value: string): Line => ({ facts: [{ type: "content.completed", scope: { turnId }, data: { partId, kind: "text", phase: "reply", value } }] });
  const call = (turnId: string, callId: string, label?: string, extra: Record<string, unknown> = {}): Line => ({ facts: [{ type: "call.requested", scope: { turnId }, data: { callId, capability: { kind: "tool", name: "read", ...(label ? { label } : {}), ...extra }, input: {} } }] });
  const callDone = (turnId: string, callId: string): Line => ({ facts: [{ type: "call.settled", scope: { turnId }, data: { callId, outcome: "ok" } }] });
  const watch = (llm: ReturnType<typeof createEveLLM>) => {
    const seen: Live[] = [];
    llm.live.subscribe(() => seen.push(llm.live.get()));
    return seen;
  };

  it("shows the text as it comes, then the finished answer exactly once, equal to the completed text", async () => {
    lines = [consumed("d1", "t1"), delta("t1", "r.1", "Two for", "text"), delta("t1", "r.1", "ms are"), delta("t1", "r.1", " open."), reply("t1", "r.1", "Two forms are open."), settled("t1")];
    const llm = createEveLLM();
    const seen = watch(llm);
    const { events } = await ask(llm, "Which forms are open?");
    expect(seen.map((s) => s.draft)).toEqual(["Two for", "Two forms are", "Two forms are open.", ""]);
    // The answer is the one completed value: never the pieces, never both.
    expect(deltas(events)).toEqual(["Two forms are open."]);
    expect(events.filter((e) => e.type === EventType.TEXT_MESSAGE_START)).toHaveLength(1);
    expect(llm.live.get()).toEqual({ label: null, draft: "" });
  });

  it("narration is never part of the answer: it may show while it is written, and goes when its part completes", async () => {
    lines = [
      consumed("d1", "t1"),
      delta("t1", "r.1", "I’ll look that up.", "text"), narration("t1", "r.1", "I’ll look that up."),
      call("t1", "c1", "Looking that up"), callDone("t1", "c1"),
      delta("t1", "r.2", "Two forms are open.", "text"), reply("t1", "r.2", "Two forms are open."), settled("t1"),
    ];
    const llm = createEveLLM();
    const seen = watch(llm);
    const { events } = await ask(llm, "Which forms are open?");
    expect(deltas(events)).toEqual(["Two forms are open."]);
    expect(seen.map((s) => s.draft)).toContain("I’ll look that up.");
    // Gone before the step starts: what is drawn while she works is never the narration with the answer after it.
    const step = seen.findIndex((s) => s.label === "Looking that up");
    expect(seen[step]!.draft).toBe("");
    expect(seen.at(-1)).toEqual({ label: null, draft: "" });
  });

  it("an unknown phase is narration, as the protocol reads it", async () => {
    lines = [consumed("d1", "t1"), { facts: [{ type: "content.completed", scope: { turnId: "t1" }, data: { partId: "r.1", kind: "text", value: "Thinking out loud" } }] }, reply("t1", "r.2", "Done."), settled("t1")];
    const { events } = await ask(createEveLLM(), "Hi");
    expect(deltas(events)).toEqual(["Done."]);
  });

  it("names the step she is on with her tool's own label, and not for a hidden call or a control", async () => {
    lines = [
      consumed("d1", "t1"),
      call("t1", "c1", "Looking that up"), call("t1", "c2", "Quiet", { hidden: true }), call("t1", "c3", "Waiting", { kind: "control" }), call("t1", "c4"),
      callDone("t1", "c1"), reply("t1", "r.1", "Done."), settled("t1"),
    ];
    const llm = createEveLLM();
    const seen = watch(llm);
    await ask(llm, "Hi");
    expect(seen.map((s) => s.label)).toEqual(["Looking that up", null]);
  });

  it("only this message's turn is drawn, never the pieces of another", async () => {
    lines = [consumed("d1", "t1"), delta("t2", "x.1", "Someone else", "text"), delta("t1", "r.1", "Mine", "text"), reply("t1", "r.1", "Mine."), settled("t1")];
    const llm = createEveLLM();
    const seen = watch(llm);
    await ask(llm, "Hi");
    expect(seen.map((s) => s.draft)).toEqual(["Mine", ""]);
  });

  it("a reconnect in the middle of an answer carries on from the right line: the draft goes on, and the answer is the completed text once", async () => {
    script = [
      [consumed("d1", "t1"), delta("t1", "r.1", "Two for", "text"), { $eve: "stream.lease-ended" }],
      [delta("t1", "r.1", "ms are"), delta("t1", "r.1", " open."), reply("t1", "r.1", "Two forms are open."), settled("t1")],
    ];
    const llm = createEveLLM();
    const seen = watch(llm);
    const { events } = await ask(llm, "Which forms are open?");
    expect(reads).toEqual([0, 2]);
    expect(deltas(events)).toEqual(["Two forms are open."]);
    expect(seen.map((s) => s.draft)).toEqual(["Two for", "Two forms are", "Two forms are open.", ""]);
  });

  it("pieces of a part whose start was never seen draw nothing: only its completed text counts", async () => {
    script = [[consumed("d1", "t1"), delta("t1", "r.1", "ms are"), delta("t1", "r.1", " open."), reply("t1", "r.1", "Two forms are open."), settled("t1")]];
    const llm = createEveLLM();
    const seen = watch(llm);
    const { events } = await ask(llm, "Hi");
    expect(deltas(events)).toEqual(["Two forms are open."]);
    expect(seen.map((s) => s.draft)).toEqual([]);
  });

  it("a reconnect that sees a part from its start draws it, and a late piece of a part that is over is ignored", async () => {
    script = [
      [consumed("d1", "t1"), { $eve: "stream.lease-ended" }],
      [delta("t1", "r.1", "Hello", "text"), delta("t1", "r.1", " there"), reply("t1", "r.1", "Hello there"), delta("t1", "r.1", " (late)"), settled("t1")],
    ];
    const llm = createEveLLM();
    const seen = watch(llm);
    const { events } = await ask(llm, "Hi");
    expect(deltas(events)).toEqual(["Hello there"]);
    expect(seen.map((s) => s.draft)).toEqual(["Hello", "Hello there", ""]);
  });

  it("Stop clears what was arriving, and the next message carries on in the same conversation", async () => {
    lines = [consumed("d1", "t1"), delta("t1", "r.1", "Here are", "text"), reply("t1", "r.1", "Here are the first")];
    open = true;
    const llm = createEveLLM();
    await ask(llm, "Show upcoming events", 1);
    expect(llm.live.get()).toEqual({ label: null, draft: "" });
  });
});
});
