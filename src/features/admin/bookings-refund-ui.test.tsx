// @vitest-environment jsdom
// /admin/bookings "Refund session" on a headshot booking: the reason form, validation, Cancel, the confirmation, the
// mutation's payload, the row after success, and the server's refusal alert.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

const ask = vi.hoisted(() => ({ confirm: vi.fn<(message: string, label: string, danger?: boolean, cancel?: string) => boolean>() }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: async (message: string, label: string, danger?: boolean, cancel?: string) => ask.confirm(message, label, danger, cancel),
}));

import { BookingsPanel } from "./BookingsPanel";
import { fake } from "@/test/fake-fns";

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));
const members = [{ id: "u1", full_name: "Rosa Diaz", email: "rosa@x.test" }];
const booking = (over: Record<string, unknown> = {}) => ({
  id: "b1", user_id: "u1", preferred_date: "2026-12-03", preferred_time: "Morning", notes: "",
  status: "requested", created_at: "", payment_id: "pay_1", payment_status: "seated", payment_cents: 7500, ...over,
});
const renderBookings = (bookings: unknown[] = [booking()]) =>
  renderWithQueries(<BookingsPanel />, [
    [["admin", "bookings"], bookings],
    [["admin", "members"], members],
    [["admin", "counts"], { inbox: 0, applications: 0, reviews: 0, bookings: bookings.length, zoom: 0 }],
  ]);
const card = () => screen.getByRole("region", { name: "Headshot bookings" });
const row = () => within(card()).getByRole("article");
const reasonField = () => within(row()).queryByRole("textbox", { name: "Reason (her email gives it)" }) as HTMLInputElement | null;

beforeEach(() => ask.confirm.mockReset().mockReturnValue(true));
afterEach(() => {
  cleanup();
  fake.reset();
});

describe("BookingsPanel Refund session", () => {
  it("offers Refund session on a paid or refund_failed booking, never on a refunded one", () => {
    renderBookings([booking({ id: "b1", payment_status: "seated" }), booking({ id: "b2", user_id: "u1", payment_status: "refund_failed", payment_cents: 5000 })]);
    const rows = within(card()).getAllByRole("article");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByText("$75 · Paid")).toBeTruthy();
    expect(within(rows[0]!).getByRole("button", { name: "Refund session" })).toBeTruthy();
    expect(within(rows[1]!).getByText("$50 · Refund failed: press Refund session to try again")).toBeTruthy();
    expect(within(rows[1]!).getByRole("button", { name: "Refund session" })).toBeTruthy();
    cleanup();
    renderBookings([booking({ payment_status: "refunded" })]);
    expect(within(row()).getByText("$75 · Refunded")).toBeTruthy();
    expect(within(row()).queryByRole("button", { name: "Refund session" })).toBeNull();
  });

  it("says what Stripe's dashboard already gave back, and asks to refund only the rest", async () => {
    renderBookings([booking({ payment_refunded_cents: 500 })]);
    expect(within(row()).getByText("$75 · Paid, $5 refunded already")).toBeTruthy();
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    fireEvent.change(reasonField()!, { target: { value: "Studio closed" } });
    ask.confirm.mockReturnValue(false);
    fireEvent.submit(reasonField()!.closest("form")!);
    await waitFor(() => expect(ask.confirm).toHaveBeenCalledWith("Refund the $70 left of Rosa Diaz’s $75 and decline her request? Her email gives your reason.", "Refund session", true, undefined));
  });

  it("opens the reason form, refuses an empty or blank reason before asking, and Cancel closes it without sending", async () => {
    renderBookings();
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    const field = reasonField()!;
    expect(field).toBeTruthy();
    expect(field.required).toBe(true);
    expect(within(row()).getByRole("button", { name: "Refund session" })).toBeTruthy();
    // Submitting the empty form focuses the reason field and asks nothing.
    fireEvent.submit(field.form!);
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.submit(field.form!);
    expect(document.activeElement).toBe(field);
    await settle();
    expect(ask.confirm).not.toHaveBeenCalled();
    expect(fake.calls).toEqual([]);
    // Cancel puts the plain button back.
    fireEvent.click(within(row()).getByRole("button", { name: "Cancel" }));
    expect(reasonField()).toBeNull();
    expect(within(row()).getByRole("button", { name: "Refund session" })).toBeTruthy();
  });

  it("asks with the amount and reason wording, does nothing if she backs out, and sends the reason once confirmed", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderBookings();
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    fireEvent.change(reasonField()!, { target: { value: " The studio is closed that week. " } });
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    await waitFor(() => expect(ask.confirm).toHaveBeenCalledTimes(1));
    expect(ask.confirm.mock.calls.at(-1)?.slice(0, 3)).toEqual([
      "Refund Rosa Diaz’s $75 in full and decline her request? Her email gives your reason.",
      "Refund session", true,
    ]);
    await settle();
    expect(fake.calls).toEqual([]);
    expect(reasonField()!.value).toBe(" The studio is closed that week. ");

    fake.results = [null, [booking({ status: "declined", payment_status: "refunding" })]];
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    await waitFor(() => expect(fake.calls).toContainEqual([
      "refundHeadshotFn", { id: "b1", payment: "pay_1", reason: "The studio is closed that week.", confirm: true },
    ]));
    expect(await within(row()).findByText("$75 · Refund under way")).toBeTruthy();
    expect(within(row()).getByText("Declined")).toBeTruthy();
    expect(reasonField()).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the server's sentence when the refund is refused and keeps the reason form open", async () => {
    const sentence = "That payment can’t be refunded now.";
    fake.results = [Object.assign(new Error(sentence), { status: 409, code: "STALE" })];
    renderBookings();
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    fireEvent.change(reasonField()!, { target: { value: "Studio closed" } });
    fireEvent.click(within(row()).getByRole("button", { name: "Refund session" }));
    expect((await within(row()).findByRole("alert")).textContent).toBe(sentence);
    expect(reasonField()!.value).toBe("Studio closed");
    expect(fake.calls).toEqual([["refundHeadshotFn", { id: "b1", payment: "pay_1", reason: "Studio closed", confirm: true }]]);
  });
});
