// @vitest-environment jsdom
// The events specimens' kit (src/showcase/events-kit.tsx): its fetch guard and its answered reads (Devin, #320).
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { installDomStubs } from "@/test/dom";
import { NothingLeaves } from "@/showcase/events-kit";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));
installDomStubs();
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

it("puts the browser's own fetch back however the specimens unmount, and refuses only on the workbench", async () => {
  const browser = vi.fn(async () => new Response("ok"));
  window.fetch = browser as typeof window.fetch;
  window.history.replaceState(null, "", "/components");
  const one = render(<NothingLeaves><i /></NothingLeaves>);
  const two = render(<NothingLeaves><i /></NothingLeaves>);
  await expect(window.fetch("/api/images")).rejects.toThrow();
  await expect(window.fetch("/_serverFn/abc")).rejects.toThrow();
  // A link off the workbench starts the next page's reads while the specimens are still drawn: those go through.
  window.history.replaceState(null, "", "/join");
  await expect(window.fetch("/_serverFn/abc")).resolves.toBeInstanceOf(Response);
  expect(browser).toHaveBeenCalledTimes(1);
  one.unmount(); // the first to mount goes first: the second keeps guarding, and nothing old comes back after it
  expect(window.fetch).not.toBe(browser);
  two.unmount();
  expect(window.fetch).toBe(browser);
});

it("rescheduling in the booking specimen offers days and times from fixtures, and reads nothing", async () => {
  const browser = vi.fn(async () => new Response("{}"));
  window.fetch = browser as typeof window.fetch;
  window.history.replaceState(null, "", "/components");
  const entry = (await import("@/showcase/library/events-booking")).default;
  render(<>{entry.render()}</>);
  const [manage] = screen.getAllByRole("button", { name: "Reschedule" });
  fireEvent.click(manage!);
  const panel = await screen.findByRole("region", { name: "Reschedule" });
  await waitFor(() => expect(within(panel).queryByText("Loading times…")).toBeNull());
  expect(within(panel).getAllByRole("button").some((b) => /^\d+$/.test(b.textContent?.trim() ?? "") && !(b as HTMLButtonElement).disabled)).toBe(true);
  expect(browser).not.toHaveBeenCalled();
});
