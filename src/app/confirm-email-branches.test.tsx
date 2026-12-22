// @vitest-environment jsdom
// /confirm-email's other branches: the bad-link page's Send a new link link, the offline alert when the request
// never reaches the server, and an already-confirmed link going on to /auth.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const navigate = vi.hoisted(() => vi.fn());
const emitted = vi.hoisted(() => [] as string[]);
vi.mock("@/app/auth-events", async (orig) => ({ ...(await orig<object>()), emitAuthEvent: (e: string) => emitted.push(e) }));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
}));

import { UNREACHABLE_TEXT } from "@/app/auth-call";
import { Route } from "@/routes/confirm-email";

const Page = Route.options.component as React.ComponentType;
const fetchMock = vi.fn();
const answer = (status: number, body: object) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

beforeEach(() => {
  window.history.replaceState(null, "", "/confirm-email#token=tok-123");
  vi.stubGlobal("fetch", fetchMock);
  emitted.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("/confirm-email branches", () => {
  it("without a token, Send a new link goes to /verified with INVALID_TOKEN", async () => {
    window.history.replaceState(null, "", "/confirm-email");
    renderWithQueries(<Page />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn’t complete/);
    const link = screen.getByRole("link", { name: /Send a new link/i });
    expect(link.getAttribute("href")).toBe("/verified?error=INVALID_TOKEN");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("says it couldn't reach the server when the request is offline, and comes back ready", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderWithQueries(<Page />);
    const field = await screen.findByLabelText(/^password$/i);
    fireEvent.change(field, { target: { value: "correct horse" } });
    fireEvent.click(screen.getByRole("button", { name: /confirm my email/i }));
    expect((await screen.findByRole("alert")).textContent).toBe(UNREACHABLE_TEXT);
    expect(screen.getByLabelText(/^password$/i).getAttribute("aria-invalid")).toBeNull();
    const submit = screen.getByRole("button", { name: /confirm my email/i });
    expect(submit.getAttribute("aria-busy")).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("an already-confirmed link sends her to /auth", async () => {
    answer(200, { status: "already" });
    renderWithQueries(<Page />);
    const field = await screen.findByLabelText(/^password$/i);
    fireEvent.change(field, { target: { value: "correct horse" } });
    fireEvent.click(screen.getByRole("button", { name: /confirm my email/i }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/auth" }));
    expect(navigate).not.toHaveBeenCalledWith({ to: "/verified" });
    expect(emitted).toEqual([]);
  });
});
