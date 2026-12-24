// @vitest-environment jsdom
// /join/pay (step 5): the incomplete/invalid link state, the price line and changed-price notice, the busy button and
// failure notice, "Do this later", and a successful post that opens Stripe's setup page.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { Refusal } from "@/app/refusal";

vi.mock("@/features/billing/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route } from "@/routes/join_.pay";
import { fake } from "@/test/fake-fns";

const Page = Route.options.component as React.ComponentType;
const assign = vi.fn();
const T = "app1.member.1799999999999.signature";
const seed = (quote?: unknown): [unknown[], unknown][] => [
  [["viewer"], { signedIn: false, member: false, admin: false, declined: false }],
  ...(quote ? [[["pay-quote", T], quote] as [unknown[], unknown]] : []),
];
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, hash: "" });
  vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("/join/pay", () => {
  it.each([
    ["no link at all", {}],
    ["a link whose plan isn't one the site sells", { t: "app1.monthly.1799999999999.signature" }],
  ])("says the link isn't complete for %s, with no form and no quote asked", (_why, search) => {
    vi.spyOn(Route, "useSearch").mockReturnValue(search as never);
    renderWithQueries(<Page />, seed());
    expect(screen.getByRole("heading", { level: 1, name: "This link isn’t complete." })).toBeTruthy();
    expect(screen.getByText("Open the payment link from your thank-you email again, or write to us at info@thewomenscollective.club.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("form")).toBeNull();
    expect(screen.queryByRole("link", { name: /Do this later/ })).toBeNull();
    expect(fake.calls).toEqual([]);
  });

  it("drops a link that is too long and keeps a real one", () => {
    const validate = Route.options.validateSearch as (raw: Record<string, unknown>) => { t?: string };
    expect(validate({ t: T })).toEqual({ t: T });
    expect(validate({ t: "x".repeat(201) })).toEqual({ t: undefined });
    expect(validate({ t: 42 })).toEqual({ t: undefined });
  });

  it("shows the plan, asks the server for her quote, and offers the Stripe button and Do this later", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    fake.results = [{ year: "$85 a year", changed: null }];
    renderWithQueries(<Page />, seed());
    expect(screen.getByRole("heading", { level: 1, name: "Save your card." })).toBeTruthy();
    expect(screen.getByText("Your plan: Member. Nothing is charged until you’re approved. If you’re already a member, your plan starts when you save your card.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save my card on Stripe" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Do this later: the link is in your thank-you email" }).getAttribute("href")).toBe("/join/thanks");
    expect(await screen.findByText("$85 a year")).toBeTruthy();
    expect(fake.calls).toEqual([["payQuoteFn", { t: T }]]);
    expect(screen.queryByText("Please confirm your new price.")).toBeNull();
  });

  it("leads a member back to her billing page, not to an application's email", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: true, admin: false, declined: false }], [["pay-quote", T], { year: null }]]);
    expect(screen.getByRole("link", { name: "Do this later: back to your billing page" }).getAttribute("href")).toBe("/account/billing");
    expect(screen.queryByRole("link", { name: /thank-you email/ })).toBeNull();
  });

  it("can be pressed again when Back from Stripe's page shows it as she left it", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    fake.results = [{ url: "https://checkout.stripe.test/s" }];
    renderWithQueries(<Page />, seed({ year: "$85 a year", changed: null }));
    fireEvent.click(screen.getByRole("button", { name: "Save my card on Stripe" }));
    await waitFor(() => expect(assign).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Save my card on Stripe" })).toBeNull();
    act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    expect(screen.getByRole("button", { name: "Save my card on Stripe" }).getAttribute("aria-busy")).toBeNull();
  });

  it("shows the Business plan and its yearly price", () => {
    const business = "app2.business.1799999999999.signature";
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: business } as never);
    renderWithQueries(<Page />, [[["pay-quote", business], { year: "$145 a year", changed: null }]]);
    expect(screen.getByText(/^Your plan: Business\./)).toBeTruthy();
    expect(screen.getByText("$145 a year")).toBeTruthy();
  });

  it("shows the new-price notice when the server says her price changed", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    const changed = "Your price changed from $85 a year to $145 a year.";
    renderWithQueries(<Page />, seed({ year: "$145 a year", changed }));
    expect(screen.getByRole("heading", { level: 3, name: "Please confirm your new price." })).toBeTruthy();
    expect(screen.getByText(changed)).toBeTruthy();
    expect(screen.getByText("We haven’t charged you, and your card stays saved. Save your card again to go on at the new price.")).toBeTruthy();
  });

  it("posts { t, period: 'year' } once, shows the busy label, and leaves for the URL Stripe's page is at", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    let resolve!: (v: unknown) => void;
    fake.results = [new Promise((r) => { resolve = r; })];
    renderWithQueries(<Page />, seed({ year: "$85 a year", changed: null }));
    const submit = screen.getByRole("button", { name: "Save my card on Stripe" });
    fireEvent.click(submit);
    const busy = await screen.findByRole("button", { name: /Opening Stripe/ });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(busy);
    expect(fake.calls).toEqual([["/api/billing/setup", { t: T, period: "year" }]]);
    resolve({ url: "https://checkout.stripe.test/c/setup_1" });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/setup_1"));
    expect(fake.calls).toHaveLength(1);
  });

  it("shows the refusal's sentence in a danger notice, clears busy, and lets her press again", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    const sentence = "This link has expired. Open the payment link from your thank-you email again.";
    let reject!: (e: unknown) => void;
    const failing = new Promise((_r, j) => { reject = j; });
    failing.catch(() => {}); // the slow server answers late; this tap keeps the rejection from counting as unhandled until then
    fake.results = [failing, { url: "https://checkout.stripe.test/c/setup_2" }];
    renderWithQueries(<Page />, seed({ year: "$85 a year", changed: null }));
    fireEvent.click(screen.getByRole("button", { name: "Save my card on Stripe" }));
    expect((await screen.findByRole("button", { name: /Opening Stripe/ })).getAttribute("aria-busy")).toBe("true");
    reject(new Refusal(sentence, 410, "EXPIRED"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("We couldn’t open the payment page.");
    expect(alert.textContent).toContain(sentence);
    expect(assign).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Save my card on Stripe" }) as HTMLButtonElement).getAttribute("aria-busy")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save my card on Stripe" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/setup_2"));
    expect(fake.calls.filter(([p]) => p === "/api/billing/setup")).toHaveLength(2);
  });

  it("falls back to the generic sentence for an unexpected error", async () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ t: T } as never);
    fake.results = [new Error("boom")];
    renderWithQueries(<Page />, seed({ year: "$85 a year", changed: null }));
    fireEvent.click(screen.getByRole("button", { name: "Save my card on Stripe" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Something went wrong. Please try again.");
    expect(assign).not.toHaveBeenCalled();
    await settle();
  });
});
