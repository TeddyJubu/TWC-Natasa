// The admin chat's client half (audit A-36): "Stop" posts Eve's cancel naming the turn it saw, and an answer is only
// ever the turn that took the message just sent, never the rest of a turn that was stopped.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EventType, type AGUIEvent, type Message } from "@openuidev/react-headless";
import { createEveLLM } from "./eve-llm";

type Line = { facts: Record<string, unknown>[] };
let lines: Line[] = [];
let deliveries: string[] = [];
let open = false;
const cancels: { url: string; body: unknown }[] = [];
const reads: number[] = [];

const encoder = new TextEncoder();
const body = (from: number) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const line of lines.slice(from)) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
    if (!open) controller.close();
  },
});

beforeEach(() => {
  lines = [];
  deliveries = ["d1", "d2"];
  open = false;
  cancels.length = 0;
  reads.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "https://club.test");
    if (url.pathname.endsWith("/cancel")) {
      cancels.push({ url: url.pathname, body: JSON.parse(String(init?.body ?? "{}")) });
      return Response.json({ ok: true, sessionId: "s1", deliveryId: "dc" }, { status: 202 });
    }
    if (url.pathname.endsWith("/stream")) {
      const from = Number(url.searchParams.get("startIndex"));
      reads.push(from);
      return new Response(body(from));
    }
    return Response.json({ ok: true, sessionId: "s1", deliveryId: deliveries.shift() });
  }));
});
afterEach(() => vi.unstubAllGlobals());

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
});
