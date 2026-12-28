// @vitest-environment jsdom
// Eve's chat Stop button: while a turn runs it posts the cancel for the turn it saw and returns to the message field.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat from "./EveChat";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("Eve Stop button", () => {
  it("posts Eve's cancel naming the turn it saw and stops the running turn", async () => {
    const cancels: { url: string; body: unknown }[] = [];
    const encoder = new TextEncoder();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads: [] });
      if (url.endsWith("/cancel")) {
        cancels.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
        return Response.json({ ok: true });
      }
      if (url === "/api/eve/v1/session") return Response.json({ ok: true, sessionId: "s1", deliveryId: "d1" });
      if (url.includes("/stream")) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode(`${JSON.stringify({
              facts: [
                { type: "delivery.consumed", data: { deliveryId: "d1", turnId: "turn_1", parts: [] } },
                { type: "content.completed", scope: { turnId: "turn_1", runId: "r" }, data: { kind: "text", phase: "reply", value: "Looking that up" } },
              ],
            })}\n`));
            init?.signal?.addEventListener("abort", () => { try { controller.close(); } catch { /* already closed */ } }, { once: true });
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 503 });
    }));

    renderWithQueries(<EveChat onClose={() => undefined} />);
    const field = await screen.findByRole("textbox", { name: "Message Eve" });
    fireEvent.change(field, { target: { value: "Show upcoming events" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Looking that up")).toBeTruthy();
    const stop = await screen.findByRole("button", { name: "Stop Eve" });
    fireEvent.click(stop);
    await waitFor(() => expect(cancels).toEqual([{ url: "/api/eve/v1/session/s1/cancel", body: { turnId: "turn_1" } }]));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send message" })).toBeTruthy());
  });
});
