// @vitest-environment jsdom
// /membership: a member submits a donation from the page itself (success, and every server refusal state), and the
// three fold disclosures beyond Payment rules open from their buttons with their content in place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/donate/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/membership";
import { loadMemberFrame } from "@/features/membership/member-page";
import { fake } from "@/test/fake-fns";

const Page = Route.options.component as React.ComponentType;
const ME = { id: "u1", name: "Rosa Diaz", email: "rosa@x.test" };
type Seed = [unknown[], unknown][];
const viewer = (over: Record<string, unknown> = {}) => ({ signedIn: true, member: true, admin: false, declined: false, ...over });
const memberSeed = (donation = "open"): Seed => [
  [["viewer"], viewer()],
  [["session"], ME],
  [["profile", "u1"], { profile: { full_name: "Rosa Diaz", status: "approved", catalogue_number: 27, tier: "member" }, hasApplication: true }],
  [["billing", "u1"], { enabled: false, status: "none", upgrade: null, payLink: null, cardSaved: false, portal: false }],
  [["donation", "u1"], { state: donation }],
  [["notifications", "bell"], { items: [], unread: 0 }],
];
const section = () => screen.getByRole("region", { name: "Donate and support the Collective" });
const assign = vi.fn();

beforeEach(async () => {
  await loadMemberFrame();
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, hash: "" });
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.unstubAllGlobals();
});

describe("/membership donations as a member", () => {
  it("submits the chosen amount from the route and goes to Stripe's page", async () => {
    fake.results = [{ url: "https://checkout.stripe.test/c/pay_member" }];
    renderWithQueries(<Page />, memberSeed());
    fireEvent.click(screen.getByRole("radio", { name: "$100" }));
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $100" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay_member"));
    expect(fake.calls).toEqual([["donationCheckoutFn", { amount: 100 }]]);
    expect(within(section()).getByRole("button", { name: /Opening Stripe/ }).getAttribute("aria-busy")).toBe("true");
  });

  it("submits her own whole-dollar amount from the route", async () => {
    fake.results = [{ url: "https://checkout.stripe.test/c/pay_own" }];
    renderWithQueries(<Page />, memberSeed());
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Amount in dollars" }), { target: { value: "75" } });
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $75" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay_own"));
    expect(fake.calls).toEqual([["donationCheckoutFn", { amount: 75 }]]);
  });

  it.each([
    [400, "INVALID", "Please give a whole number of dollars, from $5 to $1,000."],
    [401, "UNAUTHENTICATED", "Please sign in to donate."],
    [403, "FORBIDDEN", "Donations are for members. Once your application is approved, you can give here."],
    [404, "NOT_FOUND", "Donations aren’t open just now. Please check back soon."],
    [429, "RATE_LIMITED", "Too many donation pages opened in a short time. Please try again in a little while."],
  ])("shows the server's sentence on a %i %s refusal, stays on the page, and lets her send again", async (status, code, sentence) => {
    fake.results = [Object.assign(new Error(sentence), { status, code }), { url: "https://checkout.stripe.test/c/pay_after" }];
    renderWithQueries(<Page />, memberSeed());
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $50" }));
    const alert = await within(section()).findByRole("alert");
    expect(alert.textContent).toBe(sentence);
    expect(assign).not.toHaveBeenCalled();
    expect((within(section()).getByRole("button", { name: "Donate $50" }) as HTMLButtonElement).getAttribute("aria-busy")).toBeNull();
    // Sending again works once the refusal is past.
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $50" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay_after"));
    expect(fake.calls.filter(([name]) => name === "donationCheckoutFn")).toEqual([["donationCheckoutFn", { amount: 50 }], ["donationCheckoutFn", { amount: 50 }]]);
  });

  it("shows a 503 refusal's sentence and clears busy so she can try again", async () => {
    const sentence = "We couldn’t reach our payment provider just now. Please try again in a few minutes.";
    fake.results = [Object.assign(new Error(sentence), { status: 503, code: "PAYMENT_UNAVAILABLE" })];
    renderWithQueries(<Page />, memberSeed());
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $50" }));
    const alert = await within(section()).findByRole("alert");
    expect(alert.textContent).toBe(sentence);
    expect(assign).not.toHaveBeenCalled();
    const button = within(section()).getByRole("button", { name: "Donate $50" });
    expect(button.getAttribute("aria-busy")).toBeNull();
    expect(button.hasAttribute("disabled")).toBe(false);
  });

  it("shows the 'soon' notice and no form before donations open, even for a member", () => {
    renderWithQueries(<Page />, memberSeed("soon"));
    expect(section().textContent).toContain("Donations open on 1 January 2027, when card payments go live.");
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(within(section()).queryAllByRole("radio")).toEqual([]);
    expect(fake.calls).toEqual([]);
  });
});

describe("/membership folds", () => {
  const visitorSeed: Seed = [[["viewer"], { signedIn: false, member: false, admin: false, declined: false }]];
  const fold = (name: string) => {
    const region = screen.getByRole("region", { name });
    return { button: within(region).getByRole("button", { name }), details: region.querySelector<HTMLDetailsElement>("details")! };
  };

  it.each([
    ["What each tier includes", () => {
      const table = screen.getByRole("table", { name: "What each tier includes" });
      expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["What she gets", "Guest", "Member", "Business"]);
      expect(within(table).getByRole("rowheader", { name: "Directory and chat rooms" })).toBeTruthy();
    }],
    ["Events: included or ticketed", () => {
      const table = screen.getByRole("table", { name: "Events: included or ticketed" });
      expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Event", "Members", "Guests"]);
    }],
    ["How joining works", () => {
      const strip = screen.getByRole("region", { name: "How joining works" });
      expect(within(strip).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["Choose", "Apply", "Welcome"]);
    }],
  ])("opens '%s' from its button and closes it again", (name, check) => {
    renderWithQueries(<Page />, visitorSeed);
    const { button, details } = fold(name);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(details.open).toBe(false);
    check();
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(details.open).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(details.open).toBe(false);
  });

  it("opens a fold from an address naming it and leaves the others closed", async () => {
    vi.unstubAllGlobals(); // the real address, whose hash the router's useLocation reads
    window.history.replaceState(null, "", "/membership#joining-title");
    try {
      renderWithQueries(<Page />, visitorSeed);
      await act(async () => { await Promise.resolve(); });
      const joining = fold("How joining works");
      expect(joining.details.open).toBe(true);
      expect(fold("What each tier includes").details.open).toBe(false);
      expect(fold("Events: included or ticketed").details.open).toBe(false);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});
