// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { YoureIn } from "./YoureIn";

const welcome = () => render(<main id="main" tabIndex={-1}><YoureIn userId="u1" /></main>);
const panel = () => screen.getByRole("region", { name: "You’re in" });

beforeEach(() => localStorage.removeItem("twc-youre-in:v1:u1"));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("the welcome on /account (Tiers §7 step 8)", () => {
  it("says her card is still private, and the three things to do, each with its way there", () => {
    welcome();
    expect(within(panel()).getByText(/Your card is a private draft until you choose to show it/)).toBeTruthy();
    expect(within(panel()).getAllByRole("listitem")).toHaveLength(3);
    expect(within(panel()).getAllByRole("link").map((a) => [a.textContent!.trim(), a.getAttribute("href")])).toEqual([
      ["profile star", "#profile-star"], ["Open visibility", "#visibility"], ["Browse the directory", "/directory"],
    ]);
  });

  it("Got it puts it away for this account for good, and the page keeps the focus", () => {
    welcome();
    fireEvent.click(within(panel()).getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(localStorage.getItem("twc-youre-in:v1:u1")).toBe("1");
    cleanup();
    welcome();
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
    cleanup();
    render(<YoureIn userId="u2" />); // another account on the same browser still reads it
    expect(panel()).toBeTruthy();
  });

  it("goes for this visit where the browser keeps nothing", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("private mode"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("private mode"); });
    welcome();
    fireEvent.click(within(panel()).getByRole("button", { name: "Got it" }));
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
  });
});
