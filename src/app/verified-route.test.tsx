// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const auth = vi.hoisted(() => ({ sendVerificationEmail: vi.fn() }));
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/verified";

const Page = Route.options.component as React.ComponentType;
const search = vi.spyOn(Route, "useSearch");
const validate = Route.options.validateSearch as (s: Record<string, unknown>) => unknown;

beforeEach(() => search.mockReturnValue({}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function resend(email = "rosa@x.test") {
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: email } });
  fireEvent.click(screen.getByRole("button", { name: /send a new link/i }));
}

/** authCall logs a call that got no answer; this test expects one, so it keeps the console quiet for itself only. */
const quietWarn = () => { const spy = vi.spyOn(console, "warn").mockImplementation(() => {}); onTestFinished(() => spy.mockRestore()); };

describe("/verified", () => {
  it("reads Better Auth's ?error= and nothing else", () => {
    expect(validate({ error: "TOKEN_EXPIRED" })).toEqual({ error: "TOKEN_EXPIRED" });
    expect(validate({ error: "" })).toEqual({});
    expect(validate({ error: 1, token: "x" })).toEqual({});
  });

  it("a link that worked: confirmed, one h1, on to /account (or the application), in the site chrome", () => {
    const { container } = renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: false, admin: false, declined: false }]]);
    expect(screen.getByRole("heading", { level: 1, name: "You’re confirmed, neighbor." })).toBeTruthy();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /open my account/i }).getAttribute("href")).toBe("/account");
    expect(screen.getByText(/stays private until you choose to show it/i)).toBeTruthy();
    expect(screen.getByRole("link", { name: /haven’t applied yet/i }).getAttribute("href")).toBe("/join");
    expect(screen.queryByLabelText(/email/i)).toBeNull();
    expect(screen.getAllByRole("main").map((m) => m.id)).toEqual(["main"]);
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
  });

  it("a declined account is not told to get ready for the day she's welcomed in", () => {
    renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: false, admin: false, declined: true }]]);
    expect(screen.getByText(/shows where your application stands/i)).toBeTruthy();
    expect(screen.queryByText(/welcomed in/i)).toBeNull();
    expect(screen.getByRole("link", { name: /go to my account/i }).getAttribute("href")).toBe("/account");
    expect(screen.queryByRole("link", { name: /haven’t applied yet/i })).toBeNull();
    expect(screen.getByRole("link", { name: /contact us/i }).getAttribute("href")).toBe("/contact");
  });

  it.each(["TOKEN_EXPIRED", "INVALID_TOKEN", "USER_NOT_FOUND"])("a failed link (%s) offers a fresh one, not the confirmation", (error) => {
    search.mockReturnValue({ error });
    renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1, name: "This link has run its course." })).toBeTruthy();
    expect(screen.queryByRole("link", { name: /open my account/i })).toBeNull();
    expect(screen.getByRole("link", { name: /already confirmed\? log in/i }).getAttribute("href")).toBe("/auth");
  });

  // Success and a rate limit read the same, so the form can't be used to probe for accounts.
  it.each([
    ["sent", { data: { status: true }, error: null }],
    ["rate-limited", { data: null, error: { message: "Too many requests", status: 429 } }],
  ])("resend %s: the same neutral wording, back to /verified", async (_label, result) => {
    search.mockReturnValue({ error: "TOKEN_EXPIRED" });
    auth.sendVerificationEmail.mockResolvedValue(result);
    renderWithQueries(<Page />);
    await resend();
    expect((await screen.findByRole("status")).textContent).toBe("If this email is new to us, a confirmation link is on its way.");
    expect(auth.sendVerificationEmail).toHaveBeenCalledWith({ email: "rosa@x.test", callbackURL: "/verified" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a signed-in member whose address is confirmed already is told so, with the way to her account", async () => {
    search.mockReturnValue({ error: "TOKEN_EXPIRED" });
    auth.sendVerificationEmail.mockResolvedValue({ data: null, error: { message: "Email is already verified", code: "EMAIL_ALREADY_VERIFIED", status: 400 } });
    renderWithQueries(<Page />);
    await resend();
    expect((await screen.findByText(/already confirmed\./)).textContent).toContain("Your email is already confirmed.");
    expect(screen.getByRole("link", { name: "Open my account" }).getAttribute("href")).toBe("/account");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("any other resend failure reads generic, never the server's words", async () => {
    search.mockReturnValue({ error: "INVALID_TOKEN" });
    auth.sendVerificationEmail.mockResolvedValue({ data: null, error: { message: "Unlucky mismatch", code: "SOMETHING_ELSE", status: 400 } });
    renderWithQueries(<Page />);
    await resend();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn’t send a link right now/i);
    expect(alert.textContent).not.toContain("mismatch");
    expect(screen.getByLabelText(/email/i).getAttribute("aria-describedby")).toBe(alert.id);
    expect(screen.queryByRole("status")).toBeNull();
  });
  it("tells someone signed in to another account to sign out first, since asking again can't work", async () => {
    search.mockReturnValue({ error: "INVALID_TOKEN" });
    auth.sendVerificationEmail.mockResolvedValue({ data: null, error: { message: "Email mismatch", code: "EMAIL_MISMATCH", status: 400 } });
    renderWithQueries(<Page />);
    await resend();
    expect((await screen.findByRole("alert")).textContent).toBe("This browser is signed in to a different account. Sign out of it first, then ask for the link again.");
  });
  it("a resend that gets no answer gives the button back and says it couldn't reach the server (A-50)", async () => {
    search.mockReturnValue({ error: "INVALID_TOKEN" });
    quietWarn();
    auth.sendVerificationEmail.mockRejectedValue(new TypeError("Failed to fetch"));
    renderWithQueries(<Page />);
    await resend();
    expect((await screen.findByRole("alert")).textContent).toMatch(/couldn’t reach the server/);
    expect(screen.getByRole("button", { name: /send a new link/i }).hasAttribute("disabled")).toBe(false);
  });
});
