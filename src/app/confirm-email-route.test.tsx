// @vitest-environment jsdom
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

import { Route } from "@/routes/confirm-email";

const Page = Route.options.component as React.ComponentType;
const fetchMock = vi.fn();

// The emailed link is /confirm-email#token=…: the token never reaches a server log (audit A-09).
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

const answer = (status: number, body: object) => fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string);
async function confirmWith(password: string) {
  const field = await screen.findByLabelText(/^password$/i);
  fireEvent.change(field, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: /confirm my email/i }));
}

describe("/confirm-email", () => {
  it("reads a newer link opened in the same tab, which changes only the fragment", async () => {
    window.history.replaceState(null, "", "/confirm-email");
    renderWithQueries(<Page />);
    expect(screen.queryByLabelText(/^password$/i)).toBeNull();
    window.history.replaceState(null, "", "/confirm-email#token=tok-new");
    fireEvent(window, new HashChangeEvent("hashchange"));
    answer(200, { status: "confirmed" });
    await confirmWith("a-password");
    await waitFor(() => expect(sentBody()).toMatchObject({ token: "tok-new" }));
  });

  it("renders one main#main landmark (route focus target, T28)", async () => {
    renderWithQueries(<Page />);
    await screen.findByLabelText(/^password$/i);
    const mains = screen.getAllByRole("main");
    expect(mains).toHaveLength(1);
    expect(mains[0].id).toBe("main");
  });

  it("sends the fragment's token with her password, then goes on to /verified", async () => {
    answer(200, { status: "confirmed" });
    renderWithQueries(<Page />);
    await confirmWith("correct horse");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/verified" }));
    expect(emitted).toEqual(["SIGNED_IN"]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/confirm-email");
    expect(sentBody()).toEqual({ token: "tok-123", password: "correct horse" });
  });

  it("shows a wrong password as an alert on the field and stays", async () => {
    answer(401, { error: "That isn’t the password this account was made with.", code: "WRONG_PASSWORD" });
    renderWithQueries(<Page />);
    await confirmWith("wrong");
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn’t the password/);
    expect(screen.getByLabelText(/^password$/i).getAttribute("aria-invalid")).toBe("true");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("\"I don't know it\" asks for a reset and says to check her email", async () => {
    answer(200, { status: "reset" });
    renderWithQueries(<Page />);
    fireEvent.click(await screen.findByRole("button", { name: /i don’t know it/i }));
    await screen.findByRole("heading", { name: /check your email/i });
    expect(sentBody()).toEqual({ token: "tok-123", forgot: true });
    await waitFor(() => expect(document.activeElement?.textContent).toMatch(/We’ve/));
    expect(screen.queryByLabelText(/^password$/i)).toBeNull();
  });

  it("an expired link goes to /verified with its error, for a fresh one", async () => {
    answer(400, { error: "This confirmation link has expired.", code: "TOKEN_EXPIRED" });
    renderWithQueries(<Page />);
    await confirmWith("correct horse");
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/verified", search: { error: "TOKEN_EXPIRED" } }));
  });

  it("without a token, says the link isn't complete and offers a new one", async () => {
    window.history.replaceState(null, "", "/confirm-email");
    renderWithQueries(<Page />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/isn’t complete/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
