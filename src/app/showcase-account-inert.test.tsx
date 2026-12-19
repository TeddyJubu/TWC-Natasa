// @vitest-environment jsdom
// The account specimens act as nobody: /account's settings rows and push controls talk to Better Auth and to the
// browser as whoever is signed in to the dev server, so on the workbench they get stand-ins that refuse (Devin, #318).
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { installDomStubs } from "@/test/dom";

const auth = vi.hoisted(() => ({ getAuthClient: vi.fn(() => Promise.reject(new Error("the real auth client was asked for"))) }));
vi.mock("@/app/auth-client", () => auth);
const push = vi.hoisted(() => ({ turnOffPush: vi.fn(async () => null), turnOnPush: vi.fn(async () => "denied" as const) }));
vi.mock("@/features/notifications/push-client", async (orig) => ({ ...(await orig<object>()), ...push }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));
installDomStubs();
afterEach(cleanup);

const settings = (await import("@/showcase/library/account-settings")).default;
const notifications = (await import("@/showcase/library/account-notifications")).default;
const show = (entry: { render: () => React.ReactNode }) => render(<>{entry.render()}</>);

it("the settings card's password change and deletion reach no real auth client, and say they were refused", async () => {
  show(settings);
  const [card] = screen.getAllByRole("region", { name: "Account settings" });
  const within = (await import("@testing-library/react")).within(card!);
  fireEvent.click(within.getByRole("button", { name: "Change password" }));
  fireEvent.change(within.getByLabelText("Current password"), { target: { value: "old-password" } });
  fireEvent.change(within.getByLabelText("New password"), { target: { value: "new-password-123" } });
  fireEvent.submit(within.getByLabelText("New password").closest("form")!);
  await waitFor(() => expect(within.getAllByRole("alert").length).toBeGreaterThan(0));

  fireEvent.click(within.getByRole("button", { name: "Delete my account" }));
  fireEvent.change(await within.findByLabelText("Your password"), { target: { value: "old-password" } });
  fireEvent.click(within.getByRole("button", { name: "Delete my account for good" }));
  await waitFor(() => expect(within.getByRole("button", { name: "Delete my account for good" }).getAttribute("aria-busy")).not.toBe("true"));
  expect(auth.getAuthClient).not.toHaveBeenCalled();
});

it("turning push off and removing this device touch no real browser subscription", async () => {
  show(notifications);
  fireEvent.click(screen.getByRole("button", { name: "Turn off on this device" }));
  fireEvent.click(screen.getAllByRole("button", { name: "Remove Chrome on a Mac" })[0]!);
  await new Promise((r) => setTimeout(r, 20));
  expect(push.turnOffPush).not.toHaveBeenCalled();
  expect(push.turnOnPush).not.toHaveBeenCalled();
});

it("her star opens a point in the panel beside it, and an answer given there is refused at the specimen", async () => {
  show((await import("@/showcase/library/account-star")).default);
  fireEvent.click(screen.getAllByRole("button", { name: /^Point 04/ })[1]!); // the star with nothing answered
  fireEvent.change(document.getElementById("star-fresh-looking_for")!, { target: { value: "A studio to share" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Light this point" }).at(-1)!);
  expect((await screen.findByRole("alert")).textContent).toContain("The specimen sends nothing.");
});
