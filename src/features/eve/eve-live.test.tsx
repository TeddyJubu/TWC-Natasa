// @vitest-environment jsdom
// The chat while Eve is still writing: the text as it arrives (a draft, read by no one until it is the answer), the step's
// own label in place of a fixed "working", no card code on the screen at any length, and the finished answer once.
import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat from "./EveChat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

const encoder = new TextEncoder();
const push = (turnId: string) => ({
  consumed: { facts: [{ type: "delivery.consumed", data: { deliveryId: "d1", turnId, parts: [] } }] },
  delta: (piece: string, kind?: string) => ({ progress: { type: "content.delta", ...(kind ? { scope: { turnId } } : {}), data: { partId: "r.1", ...(kind ? { kind } : {}), delta: piece } } }),
  call: (label: string) => ({ facts: [{ type: "call.requested", scope: { turnId }, data: { callId: "c1", capability: { kind: "tool", name: "read", label }, input: {} } }] }),
  reply: (value: string) => ({ facts: [{ type: "content.completed", scope: { turnId }, data: { partId: "r.1", kind: "text", phase: "reply", value } }] }),
  settled: { facts: [{ type: "turn.settled", scope: { turnId }, data: { turnId, outcome: "completed" } }] },
});

function openStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads: [] });
    if (url === "/api/eve/v1/latest") return Response.json({ sessionId: null });
    if (url === "/api/eve/v1/session") return Response.json({ ok: true, sessionId: "s1", deliveryId: "d1" });
    if (url.includes("/stream")) return new Response(body, { status: 200 });
    return new Response("{}", { status: 503 });
  }));
  return { send: (line: object) => act(async () => { controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`)); await new Promise((r) => setTimeout(r, 0)); }), end: () => act(async () => { controller.close(); }) };
}

const ask = async (message: string) => {
  renderWithQueries(<EveChat onClose={() => undefined} />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Message Eve" }), { target: { value: message } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
};
const draft = () => screen.queryByTestId("eve-draft");

it("draws the text as it arrives, off the log's announcements, and the finished answer once", async () => {
  const stream = openStream();
  const t = push("turn_1");
  await ask("Who is new?");
  await stream.send(t.consumed);
  await stream.send(t.delta("One member is **ne", "text"));
  await waitFor(() => expect(draft()?.textContent).toContain("One member is"));
  // Not read aloud a fragment at a time: the draft stands outside the polite log's announcements, and says it is still coming.
  expect(draft()!.getAttribute("aria-live")).toBe("off");
  expect(draft()!.getAttribute("aria-busy")).toBe("true");
  await stream.send(t.delta("w** this week."));
  await waitFor(() => expect(draft()!.textContent).toContain("this week."));
  await stream.send(t.reply("One member is **new** this week."));
  await stream.send(t.settled);
  await stream.end();
  await waitFor(() => expect(draft()).toBeNull());
  // The answer, once: not the draft and the message both.
  expect(screen.getAllByText("new")).toHaveLength(1);
  expect(screen.getAllByText(/this week\./)).toHaveLength(1);
  expect(screen.getByRole("log").contains(screen.getByText("new"))).toBe(true);
});

it("names the step with the label her tool gave it, instead of a fixed line", async () => {
  const stream = openStream();
  const t = push("turn_1");
  await ask("Find Rosa");
  await stream.send(t.consumed);
  await stream.send(t.call("Looking that up"));
  expect((await screen.findByText("Looking that up")).closest("[role=status]")).toBeTruthy();
  expect(screen.queryByText("Eve is working…")).toBeNull();
  await stream.send(t.reply("Found her."));
  await stream.send(t.settled);
  await stream.end();
  await screen.findByText("Found her.");
});

it("never shows a card's code while it arrives, at any length, and then draws the card", async () => {
  const stream = openStream();
  const t = push("turn_1");
  const whole = "One member is new.\n\n```openui-lang\nroot = Card([tbl])\ntbl = Table([Col(\"Member\", \"string\")], [[\"Rosa Diaz\"]])\n```\n\nShall I open her page?";
  await ask("Who is new?");
  await stream.send(t.consumed);
  const seen: string[] = [];
  const start = whole.indexOf("\n\n```");
  // Every length of the text from the sentence on, a few characters at a time, including the ones that end inside a fence.
  await stream.send(t.delta(whole.slice(0, start), "text"));
  for (let at = start; at < whole.length - 25; at += 4) {
    await stream.send(t.delta(whole.slice(at, at + 4)));
    seen.push(draft()?.textContent ?? "");
  }
  for (const shown of seen) expect(shown).not.toMatch(/root =|openui|```|`/);
  await stream.send(t.reply(whole));
  await stream.send(t.settled);
  await stream.end();
  expect(await screen.findByRole("cell", { name: "Rosa Diaz" })).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/root =|openui|```/);
});

it("New conversation is unavailable while an answer is running, and back when it is over", async () => {
  const stream = openStream();
  const t = push("turn_1");
  await ask("Hi");
  await stream.send(t.consumed);
  await waitFor(() => expect((screen.getByRole("button", { name: "New conversation" }) as HTMLButtonElement).disabled).toBe(true));
  await stream.send(t.reply("Hello."));
  await stream.send(t.settled);
  await stream.end();
  await screen.findByText("Hello.");
  await waitFor(() => expect((screen.getByRole("button", { name: "New conversation" }) as HTMLButtonElement).disabled).toBe(false));
});
