// @vitest-environment jsdom
// /account/billing: her standing, "Card and invoices" (Stripe's portal), "Finish your payment details", the payments-off
// message, ending and keeping her membership, every action's error alert, and a failed read with Try again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import type { BillingView } from "@/features/billing/billing-view";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

const ask = vi.hoisted(() => ({ confirm: vi.fn<(message: string, label: string, danger?: boolean, cancel?: string) => boolean>() }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: async (message: string, label: string, danger?: boolean, cancel?: string) => ask.confirm(message, label, danger, cancel),
}));

import { Route } from "@/routes/_authenticated/account_.billing";
import { fake } from "@/test/fake-fns";

const Page = Route.options.component as React.ComponentType;
const USER = { id: "u1", name: "Rosa Diaz", email: "rosa@x.test" };
vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: USER } as never);

const JAN1 = Date.parse("2027-01-01T05:00:00Z");
const profile = { profile: { full_name: "Rosa Diaz", status: "approved", catalogue_number: 27, tier: "member" }, hasApplication: true };
const view = (over: Partial<BillingView> = {}): BillingView => ({
  enabled: true, status: "trialing", tier: "member", price: "$85 a year", nextChargeAt: JAN1,
  endsAt: null, cancelFrom: JAN1, chargesUntilEnd: false, payLink: null, choices: [], cardSaved: false,
  upgrade: { price: "$145 a year" }, portal: true, ...over,
});
type Seed = [unknown[], unknown][];
const seed = (billing: BillingView | null = view()): Seed => [
  [["viewer"], { signedIn: true, member: true, admin: false, declined: false }],
  [["profile", "u1"], profile],
  ...(billing ? [[["billing", "u1"], billing] as [unknown[], unknown]] : []),
  [["notifications", "bell"], { items: [], unread: 0 }],
];
const assign = vi.fn();
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

beforeEach(() => {
  ask.confirm.mockReset().mockReturnValue(true);
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, hash: "" });
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.unstubAllGlobals();
});

describe("/account/billing", () => {
  it("says payments aren't open yet when they are off, with no action to press", () => {
    renderWithQueries(<Page />, seed({ ...view(), enabled: false, status: "none", tier: "guest", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false }));
    expect(screen.getByText("Membership payments aren’t open yet. Nothing is charged.")).toBeTruthy();
    for (const name of [/Card and invoices/, /Cancel membership/, /Keep my membership/, /Move to Business/, /Finish your payment details/]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
      expect(screen.queryByRole("link", { name })).toBeNull();
    }
    expect(fake.calls).toEqual([]);
  });

  it("offers 'Finish your payment details' with the pay link while a paid plan waits on a card", () => {
    renderWithQueries(<Page />, seed(view({ status: "none", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false, payLink: "/join/pay?t=abc" })));
    expect(screen.getByText("Your plan is waiting on your payment details.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Finish your payment details" }).getAttribute("href")).toBe("/join/pay?t=abc");
    expect(screen.queryByRole("button", { name: "Card and invoices" })).toBeNull();
  });

  const none = { status: "none", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false } as const;
  it.each([
    ["terms", "Confirm your new price"], ["failed", "Save your card again"], ["ended", "Start again"],
  ] as const)("says why nothing is being paid (%s), with the link that mends it", (why, label) => {
    renderWithQueries(<Page />, seed(view({ ...none, why, cardSaved: why !== "ended", payLink: "/join/pay?t=abc" })));
    expect(screen.getByRole("link", { name: label }).getAttribute("href")).toBe("/join/pay?t=abc");
    expect(screen.queryByText(/first payment is taken when you’re approved/)).toBeNull();
  });

  it("lets a member with no plan choose one, and leaves for step 5's page", async () => {
    fake.results = [{ url: "/join/pay?t=abc" }];
    renderWithQueries(<Page />, seed(view({ status: "none", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false,
      choices: [{ plan: "member", price: "$85 a year" }, { plan: "business", price: "$145 a year" }] })));
    expect(screen.getByText("Choose a plan to start your membership.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Choose Member, $85 a year" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose Business, $145 a year" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/join/pay?t=abc"));
    expect(fake.calls).toEqual([["choosePlanFn", { plan: "business" }]]);
  });

  it("shows a saved card's standing before approval", () => {
    renderWithQueries(<Page />, seed(view({ status: "none", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false, cardSaved: true })));
    expect(screen.getByText("Your card is saved. Your first payment is taken when you’re approved.")).toBeTruthy();
  });

  it("tells a founding member who waits on her approval when she first pays", () => {
    renderWithQueries(<Page />, seed(view({ status: "none", price: null, nextChargeAt: null, cancelFrom: null, upgrade: null, portal: false, cardSaved: true, freeUntil: Date.parse("2028-01-01T05:00:00Z") })));
    expect(screen.getByText("Your card is saved. Your membership starts when you’re approved, and your first payment is on January 1, 2028.")).toBeTruthy();
  });

  it("opens Stripe's portal with 'Card and invoices', shows the busy label while it opens, and leaves for its URL", async () => {
    let resolve!: (v: unknown) => void;
    fake.results = [new Promise((r) => { resolve = r; })];
    renderWithQueries(<Page />, seed());
    const portal = screen.getByRole("button", { name: "Card and invoices" });
    fireEvent.click(portal);
    const busy = await screen.findByRole("button", { name: /Opening Stripe/ });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    expect((screen.getByRole("button", { name: "Cancel membership" }) as HTMLButtonElement).disabled).toBe(true);
    expect(fake.calls).toEqual([["billingPortalFn"]]);
    resolve({ url: "https://billing.stripe.test/p/session_1" });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://billing.stripe.test/p/session_1"));
  });

  it("shows the server's sentence when the portal can't be opened, and lets her try again", async () => {
    const sentence = "We couldn’t reach our payment provider just now. Please try again in a few minutes.";
    fake.results = [Object.assign(new Error(sentence), { status: 503, code: "PAYMENT_UNAVAILABLE" })];
    renderWithQueries(<Page />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Card and invoices" }));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    expect(assign).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Card and invoices" }) as HTMLButtonElement).getAttribute("aria-busy")).toBeNull();
  });

  it("asks before ending her membership, does nothing when she backs out, and calls the server once she confirms", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderWithQueries(<Page />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Cancel membership" }));
    await waitFor(() => expect(ask.confirm).toHaveBeenCalledTimes(1));
    expect(ask.confirm).toHaveBeenLastCalledWith(
      "End your membership on January 1, 2027? You keep everything until then. Nothing more is charged.",
      "End membership", true, "Keep it",
    );
    await settle();
    expect(fake.calls).toEqual([]);

    fake.results = [null, view({ endsAt: JAN1, cancelFrom: null, nextChargeAt: null, upgrade: null }), profile];
    fireEvent.click(screen.getByRole("button", { name: "Cancel membership" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["cancelMembershipFn"]));
    expect(await screen.findByRole("button", { name: "Keep my membership" })).toBeTruthy();
    expect(screen.getByText("Your membership ends on January 1, 2027.")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the server's sentence when ending her membership fails", async () => {
    const sentence = "There’s no membership payment to change here.";
    fake.results = [Object.assign(new Error(sentence), { status: 409, code: "NO_SUBSCRIPTION" }), view(), profile];
    renderWithQueries(<Page />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Cancel membership" }));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
  });

  it("keeps her membership again with one press, and shows a failure", async () => {
    const ended = view({ endsAt: JAN1, cancelFrom: null, nextChargeAt: null, upgrade: null });
    renderWithQueries(<Page />, seed(ended));
    expect(screen.getByText("Your membership ends on January 1, 2027.")).toBeTruthy();
    const sentence = "We couldn’t reach our payment provider just now. Please try again in a few minutes.";
    fake.results = [Object.assign(new Error(sentence), { status: 503, code: "PAYMENT_UNAVAILABLE" }), ended, profile];
    fireEvent.click(screen.getByRole("button", { name: "Keep my membership" }));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    expect(fake.calls[0]).toEqual(["keepMembershipFn"]);
    await waitFor(() => expect(fake.results).toEqual([]));

    fake.results = [null, view(), profile];
    fireEvent.click(screen.getByRole("button", { name: "Keep my membership" }));
    expect(await screen.findByRole("button", { name: "Cancel membership" })).toBeTruthy();
    expect(screen.getByText("Your membership is active. Your first payment is on January 1, 2027.")).toBeTruthy();
    expect(fake.calls.filter(([name]) => name === "keepMembershipFn")).toHaveLength(2);
  });

  it("moves to Business after asking, and shows a failure beside the page", async () => {
    const sentence = "We couldn’t reach our payment provider just now. Please try again in a few minutes.";
    fake.results = [Object.assign(new Error(sentence), { status: 503, code: "PAYMENT_UNAVAILABLE" }), view({ status: "active", tier: "business", price: "$145 a year", upgrade: null }), profile];
    renderWithQueries(<Page />, seed(view({ status: "active" })));
    fireEvent.click(screen.getByRole("button", { name: "Move to Business, $145 a year" }));
    await waitFor(() => expect(ask.confirm.mock.calls.at(-1)?.slice(0, 2)).toEqual([
      "Move to Business at $145 a year? The difference for the rest of this period is charged now, and isn’t refunded.",
      "Move to Business",
    ]));
    expect((await screen.findByRole("alert")).textContent).toBe(sentence);
    expect(fake.calls[0]).toEqual(["upgradeToBusinessFn"]);
    // Read again after a refusal: she had moved already, in another tab.
    expect(await screen.findByText("$145 a year")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Move to Business/ })).toBeNull();
  });

  it("promises no charge now for Business while she is in her trial", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderWithQueries(<Page />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Move to Business, $145 a year" }));
    await waitFor(() => expect(ask.confirm.mock.calls.at(-1)?.[0]).toBe(
      "Move to Business at $145 a year? Nothing is charged now. Your first payment, at the Business price, is on January 1, 2027.",
    ));
  });

  it("says a failed payment is still due when she ends her membership, and afterwards", async () => {
    ask.confirm.mockReturnValueOnce(false);
    const { unmount } = renderWithQueries(<Page />, seed(view({ status: "past_due" })));
    expect(screen.getByText("If you cancel, your membership ends on January 1, 2027, the end of this billing period; your last payment is still due, and if it never goes through your membership ends sooner.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel membership" }));
    await waitFor(() => expect(ask.confirm.mock.calls.at(-1)?.[0]).toBe(
      "End your membership on January 1, 2027? Your last payment is still due, and Stripe will try it again: if it never goes through, your membership ends sooner. Nothing else is charged.",
    ));
    unmount();
    renderWithQueries(<Page />, seed(view({ status: "past_due", endsAt: JAN1, cancelFrom: null, nextChargeAt: null, upgrade: null })));
    expect(screen.getByText("Your membership ends on January 1, 2027. Your last payment didn’t go through and is still due; Stripe will try it again. If it never goes through, your membership ends sooner.")).toBeTruthy();
  });

  it("shows a load error with the server's sentence and Try again, which reloads the page", async () => {
    const sentence = "We couldn’t reach the server just now. Please try again.";
    fake.results = [
      Object.assign(new Error(sentence), { status: 503 }),
      Object.assign(new Error(sentence), { status: 503 }),
      view(),
    ];
    renderWithQueries(<Page />, seed(null));
    const alert = await screen.findByRole("alert", {}, { timeout: 4000 });
    expect(alert.textContent).toBe(sentence);
    expect(screen.queryByRole("button", { name: "Card and invoices" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: "Card and invoices" })).toBeTruthy();
    expect(screen.getByText("$85 a year")).toBeTruthy();
    expect(fake.calls.filter(([name]) => name === "billingFn")).toHaveLength(3);
  });
});
