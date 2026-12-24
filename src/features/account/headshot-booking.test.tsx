// @vitest-environment jsdom
// The headshot card's way to Stripe's page and back: the button is busy while the browser leaves, and can be pressed
// again when Back shows the page as she left it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { fake } from "@/test/fake-fns";
import { HeadshotBooking } from "./HeadshotBooking";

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

it("can be pressed again when Back from Stripe's page shows it as she left it", async () => {
  fake.results = [{ url: "https://checkout.stripe.test/h" }];
  renderWithQueries(<HeadshotBooking userId="u1" />, [[["booking", "u1"], null], [["booking", "u1", "payment"], { cents: 2000, confirming: false }]]);
  fireEvent.change(await screen.findByLabelText("Date"), { target: { value: "2099-01-05" } });
  fireEvent.click(screen.getByRole("button", { name: /and request/ }));
  await waitFor(() => expect(assign).toHaveBeenCalledWith("https://checkout.stripe.test/h"));
  expect(screen.getByRole("button", { name: /Sending/ })).toBeTruthy();
  fireEvent(window, Object.assign(new Event("pageshow"), { persisted: true }));
  expect(await screen.findByRole("button", { name: /and request/ })).toBeTruthy();
});

it("says a payment just made is being confirmed beside an earlier session, and offers no second one meanwhile", async () => {
  const booking = { preferred_date: "2026-01-05", preferred_time: "Evening", notes: "", status: "confirmed" };
  vi.stubGlobal("location", { ...window.location, assign, hash: "#headshot-paid" });
  renderWithQueries(<HeadshotBooking userId="u1" />, [[["booking", "u1"], booking], [["booking", "u1", "payment"], { cents: 2000, confirming: true }]]);
  expect(await screen.findByText(/Your payment is being confirmed/)).toBeTruthy();
  expect(screen.getByText("Your last session")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Book another session" })).toBeNull();
});

it("a confirmed session whose day has gone is over: another starts from a blank form", async () => {
  const booking = { preferred_date: "2026-01-05", preferred_time: "Evening", notes: "Two of us", status: "confirmed" };
  renderWithQueries(<HeadshotBooking userId="u1" />, [[["booking", "u1"], booking], [["booking", "u1", "payment"], { cents: null, confirming: false }]]);
  expect(await screen.findByText("Your last session")).toBeTruthy();
  expect(screen.queryByText(/See you then/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Book another session" }));
  expect((await screen.findByLabelText<HTMLInputElement>("Date")).value).toBe("");
  expect(screen.queryByText("Choose today or a later day.")).toBeNull();
});
