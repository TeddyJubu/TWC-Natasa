// @vitest-environment jsdom
// "Donate and support the Collective" on /membership (owner's request, 2026-12-21): who sees what, the amounts, what is sent,
// and what a member is told before donations open. The server decides every one of those; the page only draws its answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

vi.mock("@/features/donate/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import type { Viewer } from "@/features/members/queries";
import { AMOUNT_RULE } from "./donate";
import { Donate } from "./Donate";

const ME = "u1";
const visitor: Viewer = { signedIn: false, member: false, admin: false, declined: false };
const pending: Viewer = { signedIn: true, member: false, admin: false, declined: false };
const member: Viewer = { signedIn: true, member: true, admin: false, declined: false };
const admin: Viewer = { signedIn: true, member: false, admin: true, declined: false };
const open = (state: "open" | "soon" | "closed" = "open") => [[["donation", ME], { state }] as [unknown[], unknown]];
const section = () => screen.getByRole("region", { name: "Donate and support the Collective" });
const assign = vi.fn();

beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", { ...window.location, assign, hash: "" });
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.unstubAllGlobals();
});

describe("who may give", () => {
  it("tells a visitor that members can donate, with a way to join or log in, and no form, and asks the server nothing", () => {
    renderWithQueries(<Donate who={visitor} />);
    expect(section().textContent).toContain("Members can give to support The Women’s Collective, from $5 to $1,000. Donations are not tax-deductible.");
    expect(within(section()).getByRole("link", { name: "Join" }).getAttribute("href")).toBe("/join");
    expect(within(section()).getByRole("link", { name: "log in" }).getAttribute("href")).toBe("/auth?next=%2Fmembership");
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(within(section()).queryAllByRole("radio")).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("is a visitor's page too before the browser knows who is looking, and tells someone not yet approved what she waits for", () => {
    renderWithQueries(<Donate />);
    expect(section().textContent).toMatch(/Join or log in to donate\./);
    cleanup();
    renderWithQueries(<Donate who={pending} userId={ME} />);
    expect(section().textContent).toContain("Donations are for members. Once your application is approved, you can give here.");
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(section().textContent).not.toMatch(/log in to donate/);
    expect(fake.calls).toEqual([]);
  });

  it("gives a member and an admin the same form", () => {
    for (const who of [member, admin]) {
      renderWithQueries(<Donate who={who} userId={ME} />, open());
      expect(within(section()).getAllByRole("radio")).toHaveLength(4);
      cleanup();
    }
  });

  it("is one h2 in its own region, in place on the page's heading order", () => {
    renderWithQueries(<main><h1>Membership</h1><Donate who={member} userId={ME} /></main>, open());
    expect(screen.getByRole("heading", { level: 2, name: "Donate and support the Collective" })).toBeTruthy();
    expectNoSkippedHeadings();
  });
});

describe("the amounts", () => {
  it("offers $25, $50, $100 and Other, with $50 chosen, and a button that says what it will give", () => {
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    const radios = within(section()).getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => [r.labels?.[0]?.textContent, r.checked])).toEqual([["$25", false], ["$50", true], ["$100", false], ["Other", false]]);
    expect(within(section()).getByRole("button", { name: "Donate $50" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "$100" }));
    expect(within(section()).getByRole("button", { name: "Donate $100" })).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Amount in dollars/ })).toBeNull();
  });

  it("sends the chosen suggestion as whole dollars and goes to Stripe's page with the address the server gave", async () => {
    fake.results = [{ url: "https://checkout.stripe.test/c/pay_1" }];
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    fireEvent.click(screen.getByRole("radio", { name: "$25" }));
    fireEvent.click(screen.getByRole("button", { name: "Donate $25" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay_1"));
    expect(fake.calls).toEqual([["donationCheckoutFn", { amount: 25 }]]);
    // It stays busy while the browser leaves, so a second press can't open a second page.
    expect(screen.getByRole("button", { name: /Opening Stripe/ }).getAttribute("aria-busy")).toBe("true");
    // Back from Stripe's page to this one as she left it: it can be pressed again.
    fireEvent(window, Object.assign(new Event("pageshow"), { persisted: true }));
    expect(await screen.findByRole("button", { name: "Donate $25" })).toBeTruthy();
  });

  it("takes her own amount: refuses one that is not whole dollars from $5 to $1,000 beside the field, before anything is sent", async () => {
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    const field = screen.getByRole("textbox", { name: "Amount in dollars" }) as HTMLInputElement;
    expect(within(section()).getByRole("button", { name: "Donate" })).toBeTruthy();
    for (const typed of ["", "4", "1001", "12.50", "ten"]) {
      fireEvent.change(field, { target: { value: typed } });
      fireEvent.click(within(section()).getByRole("button", { name: "Donate" }));
      expect((await screen.findByText(AMOUNT_RULE)).textContent).toBe(AMOUNT_RULE);
      expect(document.activeElement).toBe(field);
      expect(field.getAttribute("aria-invalid")).toBe("true");
    }
    expect(fake.calls).toEqual([]);
    fireEvent.change(field, { target: { value: "$1,000" } });
    await waitFor(() => expect(screen.queryByText(AMOUNT_RULE)).toBeNull());
    expect(within(section()).getByRole("button", { name: "Donate $1,000" })).toBeTruthy();
  });

  it("sends her own amount", async () => {
    fake.results = [{ url: "https://checkout.stripe.test/c/pay_2" }];
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    fireEvent.click(screen.getByRole("radio", { name: "Other" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Amount in dollars" }), { target: { value: "40" } });
    fireEvent.click(within(section()).getByRole("button", { name: "Donate $40" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/c/pay_2"));
    expect(fake.calls).toEqual([["donationCheckoutFn", { amount: 40 }]]);
  });

  it("shows the server's own sentence when it refuses, and lets her send again", async () => {
    fake.results = [Object.assign(new Error("Donations open on 1 January 2027."), { status: 409, code: "NOT_OPEN" })];
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    fireEvent.click(screen.getByRole("button", { name: "Donate $50" }));
    expect(await screen.findByText("Donations open on 1 January 2027.")).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Donate $50" }) as HTMLButtonElement).getAttribute("aria-busy")).toBeNull();
  });
});

describe("before donations open", () => {
  it("says when, and offers nothing to press, ahead of the first charge's day", () => {
    renderWithQueries(<Donate who={member} userId={ME} />, open("soon"));
    expect(section().textContent).toContain("Donations open on 1 January 2027.");
    expect(within(section()).queryByRole("button")).toBeNull();
    expect(within(section()).queryAllByRole("radio")).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("says they aren't open just now when the day has come and payments are still off", () => {
    renderWithQueries(<Donate who={member} userId={ME} />, open("closed"));
    expect(section().textContent).toContain("Donations aren’t open just now. Please check back soon.");
    expect(within(section()).queryByRole("button")).toBeNull();
  });

  it("asks the server, never the clock in the browser, and says so when it can't be read", async () => {
    fake.results = [Object.assign(new Error("no"), { status: 500 }), Object.assign(new Error("no"), { status: 500 })];
    renderWithQueries(<Donate who={member} userId={ME} />);
    expect(await screen.findByText(/We couldn’t load donations right now/)).toBeTruthy();
    expect(within(section()).queryByRole("button", { name: /Donate/ })).toBeNull();
    expect(fake.calls[0]).toEqual(["donationStateFn"]);
  });

  it("waits for her account before drawing a form, rather than showing a member the visitor's words", () => {
    renderWithQueries(<Donate who={member} />);
    expect(section().textContent).not.toMatch(/log in to donate/);
    expect(within(section()).queryByRole("button")).toBeNull();
  });
});

describe("back from Stripe", () => {
  it("thanks her once, promises nothing the webhook hasn't confirmed, and makes the address the section's own", () => {
    vi.unstubAllGlobals(); // the real address, which Stripe's return gave a fragment
    window.history.replaceState(null, "", "/membership#donate-thanks");
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    expect(screen.getByRole("status").textContent).toBe("Thank you for supporting The Women’s Collective. If your payment went through, a thank-you email is on its way, and Stripe sends your receipt.");
    expect(window.location.hash).toBe("#donate");
    window.history.replaceState(null, "", "/");
  });

  it("still thanks her when the page changes to the member frame, which draws the section again", () => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/membership#donate-thanks");
    renderWithQueries(<Donate who={member} userId={ME} />, open()).unmount();
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    expect(screen.getByRole("status").textContent).toContain("Thank you for supporting");
    window.history.replaceState(null, "", "/");
  });

  it("says nothing of thanks otherwise", () => {
    const later = Date.now() + 60_000;
    vi.spyOn(Date, "now").mockReturnValue(later);
    renderWithQueries(<Donate who={member} userId={ME} />, open());
    expect(screen.queryByRole("status")).toBeNull();
  });
});
