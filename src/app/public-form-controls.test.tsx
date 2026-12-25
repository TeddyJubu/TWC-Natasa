// @vitest-environment jsdom
// Public form branches the audit found undriven: /guest resets the waiver checkbox when the waiver changes under her,
// /review sends the optional correction textarea, and /spotlight shows the server-failure alert.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import type { GuestInviteView } from "@/features/guest-invites/guest-invites";

const guest = vi.hoisted(() => ({
  invite: null as GuestInviteView | null,
  calls: [] as unknown[],
  changed: false,
}));
vi.mock("@/features/guest-invites/fns", () => ({
  bringGuestFn: async () => ({ state: "off" }),
  inviteGuestFn: async () => null,
  withdrawGuestFn: async () => null,
  openGuestInviteFn: async () => guest.invite,
  acceptGuestInviteFn: async ({ data }: { data: unknown }) => {
    guest.calls.push(["accept", data]);
    if (guest.changed) {
      guest.invite = { ...guest.invite!, waiver: "Updated waiver words." };
      throw Object.assign(new Error("The waiver changed. Read the new one."), { code: "WAIVER_CHANGED" });
    }
    return { emailed: true };
  },
  adminGuestWaiverFn: async () => null,
  setGuestWaiverFn: async () => null,
}));
vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as GuestRoute } from "@/routes/guest";
import { Route as ReviewRoute } from "@/routes/review";
import { Route as SpotlightRoute } from "@/routes/spotlight";

const GuestPage = GuestRoute.options.component as React.ComponentType;
const ReviewPage = ReviewRoute.options.component as React.ComponentType;
const SpotlightPage = SpotlightRoute.options.component as React.ComponentType;
const TOKEN = "a".repeat(43);

afterEach(() => {
  cleanup();
  fake.reset();
  guest.calls = [];
  guest.changed = false;
  window.history.replaceState(null, "", "/");
});

describe("/guest waiver changes under her", () => {
  const view: GuestInviteView = {
    guestName: "Fran Friend", memberName: "Maya Morales", waiver: "I come at my own risk.\nPhotos may be taken.",
    event: { title: "Coffee Connection", startTime: "2026-12-14T15:00:00.000Z", endTime: "2026-12-14T17:00:00.000Z", timeZone: "America/New_York", location: "Kinship Coffee" },
  };

  it("unticks the waiver box and shows the new waiver after WAIVER_CHANGED", async () => {
    guest.invite = view;
    guest.changed = true;
    window.location.hash = "#token=abc";
    renderWithQueries(<GuestPage />);
    expect(await screen.findByRole("heading", { name: "Coffee Connection" })).toBeTruthy();
    expect(screen.getByRole("document").textContent).toBe(view.waiver);
    const box = screen.getByRole("checkbox") as HTMLInputElement;
    fireEvent.click(box);
    expect(box.checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Accept and RSVP" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/waiver changed/i);
    await waitFor(() => expect(screen.getByRole("document").textContent).toBe("Updated waiver words."));
    await waitFor(() => expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false));
    expect(guest.calls).toEqual([["accept", { token: "abc", attempt: expect.any(String), waiver: view.waiver }]]);
    expect(screen.getByRole("button", { name: "Accept and RSVP" })).toBeTruthy();
  });
});

describe("/review optional correction textarea", () => {
  const prefill = { firstName: "Rosa", values: {
    full_name: "Rosa Diaz", email: "rosa@x.test", business_practice: "Rosa’s", profession_role: "", website_social: "", neighborhood_city: "Astoria", interests: "",
  } };

  it("sends what she typed in the optional correction field", async () => {
    vi.spyOn(ReviewRoute, "useLoaderData").mockReturnValue({ token: TOKEN, prefill, closed: null } as never);
    renderWithQueries(<ReviewPage />);
    fireEvent.click(screen.getByLabelText("Yes, keep me connected to the free community of The Women’s Collective."));
    fireEvent.change(screen.getByLabelText(/Anything we should correct/i), { target: { value: "Please update my business name to Rosa’s Bakery." } });
    fake.results = [undefined];
    fireEvent.click(screen.getByRole("button", { name: /Submit my review/ }));
    expect(await screen.findByText("Thank you — your response is saved.")).toBeTruthy();
    expect(fake.calls).toEqual([["/api/review", expect.objectContaining({
      token: TOKEN, other_note: "Please update my business name to Rosa’s Bakery.",
    })]]);
  });
});

describe("/spotlight server failure", () => {
  const prefill = { firstName: "Rosa", values: { full_name: "Rosa Diaz", business: "Rosa’s", neighborhood: "Astoria" } };
  const answer = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

  it("shows the server's error in a focused alert and leaves the form ready to try again", async () => {
    vi.spyOn(SpotlightRoute, "useLoaderData").mockReturnValue({ token: TOKEN, prefill } as never);
    renderWithQueries(<SpotlightPage />);
    answer(/What inspired you/, "Bread.");
    answer(/working on right now/, "A bakery.");
    answer(/most proud of/, "The starter.");
    answer(/might not know/, "I sing.");
    fake.results = [new Error("The Spotlight form is closed right now.")];
    const submit = screen.getByRole("button", { name: /Send my Spotlight answers/ });
    fireEvent.click(submit);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/The Spotlight form is closed right now/);
    await waitFor(() => expect(document.activeElement).toBe(alert));
    expect(fake.calls).toEqual([["/api/spotlight", expect.objectContaining({ token: TOKEN })]]);
    expect(screen.getByRole("button", { name: /Send my Spotlight answers/ }).getAttribute("aria-busy")).toBeNull();
  });
});
