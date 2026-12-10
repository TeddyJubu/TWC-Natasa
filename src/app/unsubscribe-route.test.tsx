// @vitest-environment jsdom
// /unsubscribe (TWCN-19) after the TWCN-21 review: the group is quoted in the sentence, focus lands on the answer when
// the button leaves (MEM-1), and a link the server no longer knows (a 404) takes the button away (MEM-15).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/unsubscribe";

const Page = Route.options.component as React.ComponentType;
const answer = (status: number, body: object) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

async function open() {
  window.history.replaceState(null, "", "/unsubscribe#t=user-1.messages.sig");
  renderWithQueries(<Page />, [[["viewer"], { signedIn: false }]]);
  const button = await screen.findByRole("button", { name: "Turn these emails off" });
  button.focus();
  return button;
}

describe("/unsubscribe", () => {
  it("quotes the group, and once it is done focus is on “Done.”, not the page's body", async () => {
    answer(200, { label: "Someone wrote to you" });
    const button = await open();
    expect(screen.getByText(/We’ll stop emailing you about/).textContent).toBe("We’ll stop emailing you about ‘Someone wrote to you’ emails. Everything else stays as it is.");
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByText(/We won’t email you about/).textContent).toBe("We won’t email you about ‘Someone wrote to you’ emails any more.");
    expect(document.activeElement?.textContent).toBe("Done.");
  });

  it("a link that no longer works keeps only its sentence and the way to her choices, with focus on the sentence", async () => {
    answer(404, { error: "This link doesn’t work any more. Choose what we email you on your account.", code: "NOT_FOUND" });
    const button = await open();
    await act(async () => { fireEvent.click(button); });
    expect(screen.queryByRole("button", { name: "Turn these emails off" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("alert"));
    expect(screen.getByRole("link", { name: "Choose what we email you" })).toBeTruthy();
  });

  it("a failure that can pass keeps the button to try again", async () => {
    answer(503, { error: "Something went wrong.", code: "UNAVAILABLE" });
    const button = await open();
    await act(async () => { fireEvent.click(button); });
    expect(screen.getByRole("button", { name: "Turn these emails off" })).toBeTruthy();
  });
});
