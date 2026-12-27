// @vitest-environment jsdom
// Eve's answer is a sentence and a card (eve/agent/instructions/openui.ts): the chat draws the sentence as text and the
// card as components, never the card's code.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat from "./EveChat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

const ANSWER = 'One member is **new** this week.\n\n```openui-lang\nroot = Card([tbl])\ntbl = Table([Col("Member", "string"), Col("Plan", "string")], [["Rosa Diaz", "Business"]])\n```\n\nShall I open her page?';

it("draws the sentence, the card and what follows it", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads: [] });
    if (url === "/api/eve/v1/session") return Response.json({ ok: true, sessionId: "s1", deliveryId: "d1" });
    if (url.includes("/stream")) {
      return new Response(`${JSON.stringify({ facts: [
        { type: "delivery.consumed", data: { deliveryId: "d1", turnId: "turn_1", parts: [] } },
        { type: "content.completed", scope: { turnId: "turn_1", runId: "r" }, data: { kind: "text", phase: "reply", value: ANSWER } },
        { type: "turn.settled", scope: { turnId: "turn_1" }, data: {} },
      ] })}\n`, { status: 200 });
    }
    return new Response("{}", { status: 503 });
  }));
  renderWithQueries(<EveChat onClose={() => undefined} />);
  fireEvent.change(await screen.findByRole("textbox", { name: "Message Eve" }), { target: { value: "Who is new?" } });
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  expect((await screen.findByText("new")).tagName).toBe("STRONG");
  expect(await screen.findByRole("cell", { name: "Rosa Diaz" })).toBeTruthy();
  expect(screen.getByText("Shall I open her page?")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/root =|openui|```/);
});
