// @vitest-environment jsdom
// Account settings' "Two-step sign-in" row for an admin account (audit A-23).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const auth = vi.hoisted(() => ({ $fetch: vi.fn(), listAccounts: vi.fn(), requestPasswordReset: vi.fn() }));
const emitted = vi.hoisted(() => [] as string[]);
vi.mock("@/app/auth-client", () => ({ getAuthClient: async () => auth }));
vi.mock("@/app/auth-events", async (orig) => ({ ...(await orig<object>()), emitAuthEvent: (e: string) => emitted.push(e) }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { TwoStepSettings } from "./SecondFactor";

beforeEach(() => auth.listAccounts.mockResolvedValue({ data: [{ providerId: "credential" }], error: null }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  emitted.length = 0;
});

describe("TwoStepSettings", () => {
  it("sets up with her password, emails her a code, and turns on with it", async () => {
    render(<TwoStepSettings state="set-up" email="ada@x.test" onSignOut={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /set up/i }));
    auth.$fetch.mockResolvedValueOnce({ data: { status: true }, error: null });
    fireEvent.change(screen.getByLabelText(/your password/i), { target: { value: "correct horse" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect(await screen.findByText(/emailed a 6-digit code to ada@x.test/i)).toBeTruthy();
    expect(auth.$fetch).toHaveBeenCalledWith("/two-factor/send-otp", { method: "POST", body: { password: "correct horse" } });
    // Another code asks with her password again.
    auth.$fetch.mockResolvedValueOnce({ data: { status: true }, error: null });
    fireEvent.click(screen.getByRole("button", { name: /send a new code/i }));
    expect(await screen.findByText(/sent a new code/i)).toBeTruthy();
    expect(auth.$fetch).toHaveBeenCalledTimes(2);
    expect(auth.$fetch).toHaveBeenLastCalledWith("/two-factor/send-otp", { method: "POST", body: { password: "correct horse" } });
    auth.$fetch.mockResolvedValueOnce({ data: { token: "t" }, error: null });
    fireEvent.change(screen.getByLabelText(/6-digit code/i), { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: /turn on/i }));
    expect(await screen.findByText(/two-step sign-in is on/i)).toBeTruthy();
    expect(auth.$fetch).toHaveBeenLastCalledWith("/two-factor/verify-otp", { method: "POST", body: { code: "123456" } });
    expect(emitted).toEqual(["SIGNED_IN"]);
    // /admin sent her here: the way back is on the row (ADM-15).
    expect(screen.getByRole("link", { name: "Go to admin" }).getAttribute("href")).toBe("/admin");
  });

  it("a wrong code keeps focus on the code field, which names the error (ADM-6)", async () => {
    render(<TwoStepSettings state="set-up" onSignOut={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /set up/i }));
    auth.$fetch.mockResolvedValueOnce({ data: { status: true }, error: null });
    fireEvent.change(screen.getByLabelText(/your password/i), { target: { value: "correct horse" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    const code = await screen.findByLabelText(/6-digit code/i);
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "INVALID_CODE", status: 400 } });
    fireEvent.change(code, { target: { value: "000000" } });
    const turnOn = screen.getByRole("button", { name: /turn on/i });
    turnOn.focus();
    fireEvent.click(turnOn);
    expect((await screen.findByRole("alert")).textContent).toMatch(/code didn’t work/);
    expect(document.activeElement).toBe(code);
    expect(code.getAttribute("aria-describedby")).toBe(screen.getByRole("alert").id);
    expect(screen.queryByRole("link", { name: "Go to admin" })).toBeNull();
  });

  it("says a wrong password, and goes no further", async () => {
    render(<TwoStepSettings state="set-up" onSignOut={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /set up/i }));
    auth.$fetch.mockResolvedValueOnce({ data: null, error: { code: "INVALID_PASSWORD", status: 400 } });
    fireEvent.change(screen.getByLabelText(/your password/i), { target: { value: "wrong" } });
    fireEvent.click(screen.getByRole("button", { name: /continue/i }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/password didn’t match/);
    expect(screen.queryByLabelText(/6-digit code/i)).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText(/your password/i));
  });

  it("a session without the code: admin tools wait for a sign-in with it, and a failed sign-out says so", () => {
    const signOut = vi.fn();
    const { rerender } = render(<TwoStepSettings state="sign-in-again" onSignOut={signOut} />);
    expect(screen.getByText(/need a sign-in with your password and the code we email you/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /sign out and sign in again/i }));
    expect(signOut).toHaveBeenCalled();
    rerender(<TwoStepSettings state="sign-in-again" onSignOut={signOut} signOutError="We couldn’t sign you out. Please try again." />);
    expect(screen.getByRole("alert").textContent).toMatch(/couldn’t sign you out/);
  });

  it("offers Set up only once it knows she has a password", async () => {
    let answer: (v: unknown) => void = () => {};
    auth.listAccounts.mockReturnValue(new Promise((r) => { answer = r; }));
    render(<TwoStepSettings state="set-up" onSignOut={() => {}} />);
    expect(screen.queryByRole("button", { name: /set up/i })).toBeNull();
    answer({ data: [{ providerId: "credential" }], error: null });
    expect(await screen.findByRole("button", { name: /set up/i })).toBeTruthy();
  });

  it("a failed account lookup still offers Set up", async () => {
    auth.listAccounts.mockResolvedValue({ data: null, error: { status: 500 } });
    render(<TwoStepSettings state="set-up" onSignOut={() => {}} />);
    expect(await screen.findByRole("button", { name: /set up/i })).toBeTruthy();
  });

  it("a Google-only admin gets the email that gives her a password, from the row itself (/auth sends a signed-in visitor on)", async () => {
    auth.listAccounts.mockResolvedValue({ data: [{ providerId: "google" }], error: null });
    auth.requestPasswordReset.mockResolvedValue({ data: { status: true }, error: null });
    render(<TwoStepSettings state="set-up" email="ada@x.test" onSignOut={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: /email me a link/i }));
    expect(await screen.findByText(/emailed you a link to choose a password/i)).toBeTruthy();
    expect(auth.requestPasswordReset).toHaveBeenCalledWith({ email: "ada@x.test", redirectTo: "/reset-password" });
    expect(screen.queryByRole("button", { name: /set up/i })).toBeNull();
  });

  it("on: says so, and offers nothing to change", () => {
    render(<TwoStepSettings state="on" onSignOut={() => {}} />);
    expect(screen.getByText("On")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
