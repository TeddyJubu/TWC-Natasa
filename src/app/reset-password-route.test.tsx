// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const auth = vi.hoisted(() => ({ resetPassword: vi.fn(), getSession: vi.fn() }));
const navigate = vi.hoisted(() => vi.fn());
const emitted = vi.hoisted(() => [] as string[]);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/app/auth-events", async (orig) => ({ ...(await orig<object>()), emitAuthEvent: (e: string) => emitted.push(e) }));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
}));

import { Route } from "@/routes/reset-password";

const Page = Route.options.component as React.ComponentType;

// Better Auth's emailed link (/api/auth/reset-password/<token>) redirects here with ?token=… or ?error=INVALID_TOKEN.
beforeEach(() => {
  window.history.replaceState(null, "", "/reset-password");
  auth.getSession.mockResolvedValue({ data: null, error: null });
  emitted.length = 0;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const form = () => screen.queryByLabelText(/new password/i);
const forgotLink = () => screen.getByRole("link", { name: /request a new link/i });
const withToken = () => window.history.replaceState(null, "", "/reset-password?token=tok-123");
async function save(password = "a-new-password") {
  await waitFor(() => expect(form()).toBeTruthy());
  fireEvent.change(form()!, { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: /save password/i }));
}

/** authCall logs a call that got no answer; this test expects one, so it keeps the console quiet for itself only. */
const quietWarn = () => { const spy = vi.spyOn(console, "warn").mockImplementation(() => {}); onTestFinished(() => spy.mockRestore()); };

describe("/reset-password", () => {
  it("renders one main#main landmark (route focus target, T28)", async () => {
    renderWithQueries(<Page />);
    await screen.findByText(/link isn’t valid/i);
    const mains = screen.getAllByRole("main");
    expect(mains).toHaveLength(1);
    expect(mains[0].id).toBe("main");
    expect(mains[0].tabIndex).toBe(-1);
  });

  it("shows no form without a reset token, and links back to forgot-password", async () => {
    renderWithQueries(<Page />);
    expect(await screen.findByText(/link isn’t valid/i)).toBeTruthy();
    expect(form()).toBeNull();
    expect(forgotLink().getAttribute("href")).toBe("/auth?mode=forgot");
  });

  it("shows the form for a link with a token", async () => {
    withToken();
    renderWithQueries(<Page />);
    await waitFor(() => expect(form()).toBeTruthy());
  });

  it("explains an expired or used link from ?error=", async () => {
    window.history.replaceState(null, "", "/reset-password?error=INVALID_TOKEN");
    renderWithQueries(<Page />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/link has expired or was already used/i);
    expect(form()).toBeNull();
    expect(forgotLink().getAttribute("href")).toBe("/auth?mode=forgot");
  });

  it("saves the new password with the token, then goes to sign in", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    renderWithQueries(<Page />);
    await save();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/auth", search: { reset: "done" } }));
    expect(emitted).toEqual([]);
    expect(auth.resetPassword).toHaveBeenCalledWith({ newPassword: "a-new-password", token: "tok-123" });
  });

  it("a reset that confirmed her address signed her in: other tabs hear it, and she lands on the open /verified (\"I don't know it\", A-09)", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    auth.getSession.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValue({ data: { user: { id: "u1" }, session: {} }, error: null });
    renderWithQueries(<Page />);
    await save();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/verified" }));
    expect(emitted).toEqual(["SIGNED_IN"]);
  });

  it("a reset in a browser signed in to another account says the password is saved, never that an address was confirmed", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: { status: true }, error: null });
    auth.getSession.mockResolvedValue({ data: { user: { id: "u2" }, session: {} }, error: null });
    renderWithQueries(<Page />);
    await save();
    expect(await screen.findByText(/new password is saved.*signed in to a different account/i)).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    expect(emitted).toEqual([]);
  });

  it("treats an invalid token on save as an expired link", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: null, error: { code: "INVALID_TOKEN", message: "invalid token", status: 400 } });
    renderWithQueries(<Page />);
    await save();
    expect(await screen.findByText(/link has expired or was already used/i)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("alert")));
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows any other error (e.g. the password rule) on the field", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: null, error: { code: "PASSWORD_TOO_SHORT", message: "Password too short", status: 400 } });
    renderWithQueries(<Page />);
    await save("short");
    expect(await screen.findByText("Password too short")).toBeTruthy();
    expect(form()!.getAttribute("aria-invalid")).toBe("true");
    expect(form()!.getAttribute("aria-describedby")).toBe("password-hint password-error");
  });

  it("says one safe line when the save fails for any other reason", async () => {
    withToken();
    auth.resetPassword.mockResolvedValue({ data: null, error: { code: "INTERNAL", message: "db is locked", status: 500 } });
    renderWithQueries(<Page />);
    await save();
    expect((await screen.findByRole("alert")).textContent).toBe("We couldn’t save your password. Please try again.");
    expect(screen.queryByText(/db is locked/)).toBeNull();
  });

  it("a save that gets no answer gives the button back and says it couldn't reach the server (A-50)", async () => {
    withToken();
    quietWarn();
    auth.resetPassword.mockRejectedValue(new TypeError("Failed to fetch"));
    renderWithQueries(<Page />);
    await save();
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t reach the server/);
    expect(screen.getByRole("button", { name: /save/i }).hasAttribute("disabled")).toBe(false);
    expect(form()!.hasAttribute("aria-invalid")).toBe(false); // the password was never judged
  });

  it("shows the checking state before the link is read, inside the site chrome with one h1", () => {
    const { container } = renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "Choose a new password." })).toBeTruthy();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
  });

  it("is never indexed", () => {
    const { meta } = (Route.options.head as () => { meta: Record<string, string>[] })();
    expect(meta.find((m) => m.name === "robots")?.content).toBe("noindex");
  });
});
