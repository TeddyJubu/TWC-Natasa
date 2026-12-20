// @vitest-environment jsdom
// The account specimens act as nobody: /account's settings rows and push controls talk to Better Auth and to the
// browser as whoever is signed in to the dev server, so on the workbench they get stand-ins that refuse (Devin, #318).
import * as React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  const inCard = within(card!);
  fireEvent.click(inCard.getByRole("button", { name: "Change password" }));
  fireEvent.change(inCard.getByLabelText("Current password"), { target: { value: "old-password" } });
  fireEvent.change(inCard.getByLabelText("New password"), { target: { value: "new-password-123" } });
  fireEvent.submit(inCard.getByLabelText("New password").closest("form")!);
  await waitFor(() => expect(inCard.getAllByRole("alert").length).toBeGreaterThan(0));

  fireEvent.click(inCard.getByRole("button", { name: "Delete my account" }));
  fireEvent.change(await inCard.findByLabelText("Your password"), { target: { value: "old-password" } });
  fireEvent.click(inCard.getByRole("button", { name: "Delete my account for good" }));
  await waitFor(() => expect(inCard.getByRole("button", { name: "Delete my account for good" }).getAttribute("aria-busy")).not.toBe("true"));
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
  const fresh = within(document.getElementById("star-fresh")!.closest<HTMLElement>(".me-starside")!); // the star with nothing answered
  fireEvent.click(fresh.getByRole("button", { name: /^Point 04/ }));
  fireEvent.change(document.getElementById("star-fresh-looking_for")!, { target: { value: "A studio to share" } });
  fireEvent.click(fresh.getByRole("button", { name: "Light this point" }));
  expect((await screen.findByRole("alert")).textContent).toContain("The specimen sends nothing.");
});
