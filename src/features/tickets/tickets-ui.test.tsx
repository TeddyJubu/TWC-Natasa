// @vitest-environment jsdom
// Tickets' UI: the return page's refunded, unknown, error and late states, and the admin event's TicketsCard refund
// flow (why select, confirm, cancel, success and refusal).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";

vi.mock("@/features/tickets/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

const ask = vi.hoisted(() => ({ confirm: vi.fn<(message: string, label: string, danger?: boolean, cancel?: string) => boolean>() }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: async (message: string, label: string, danger?: boolean, cancel?: string) => ask.confirm(message, label, danger, cancel),
}));

import { TicketsCard } from "./AdminTickets";
import { TicketReturn } from "./GetTickets";
import { TICKET_POLL_FOR_MS } from "./client";
import { fake } from "@/test/fake-fns";

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

describe("TicketReturn", () => {
  const asked: string[] = [];
  const answer = (body: unknown, status = 200) => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(url);
      return Response.json(body, { status });
    }));
  };
  beforeEach(() => asked.length = 0);
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("says a ticket was refunded in full, in a danger notice, after asking the server", async () => {
    answer({ status: "refunded" });
    renderWithQueries(<TicketReturn ticket="t-0000000000000009" />);
    const notice = await screen.findByText("Your ticket was refunded in full, so you don’t have a seat. Our email says why.");
    expect(notice.closest("[role=status]")!.className).toMatch(/twc-notice--danger/);
    expect(asked).toEqual(["/api/tickets/t-0000000000000009"]);
  });

  it("says it couldn't find the payment for an unknown status", async () => {
    answer({ status: "something-else" });
    renderWithQueries(<TicketReturn ticket="t-0000000000000010" />);
    expect(await screen.findByText("We couldn’t find that payment. If you paid, your ticket email is on its way; if it doesn’t come, write to us.")).toBeTruthy();
  });

  it("says it couldn't check just now when the server refuses the read, after its retries", async () => {
    answer({ error: "down" }, 503);
    renderWithQueries(<TicketReturn ticket="t-0000000000000011" />);
    expect(await screen.findByText("We couldn’t check your ticket just now. Your ticket email is on its way.")).toBeTruthy();
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.every((u) => u === "/api/tickets/t-0000000000000011")).toBe(true);
  });

  it("says saving her seat is taking longer than usual once polling's window has passed", async () => {
    answer({ status: "confirming" });
    let calls = 0;
    const now = () => (calls++ === 0 ? 0 : TICKET_POLL_FOR_MS);
    renderWithQueries(<TicketReturn ticket="t-0000000000000012" now={now} />);
    expect(await screen.findByText("Payment received. Saving your seat is taking longer than usual; we’ll email you as soon as it’s done.")).toBeTruthy();
  });
});

const ticket = (id: string, name: string, status: string, over: Record<string, unknown> = {}) => ({
  id, name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@x.test`, kind: "ticket", cents: 4500, refundedCents: 0, status,
  refundReason: null, paidAt: 1_790_000_000_000, ...over,
});
const list = [
  ticket("t1", "Rosa Diaz", "paid"),
  ticket("t2", "Bea Sample", "seated"),
  ticket("t3", "Cleo Sample", "refunded"),
  ticket("t4", "Dana Sample", "refunding"),
];

describe("TicketsCard refund flow", () => {
  beforeEach(() => ask.confirm.mockReset().mockReturnValue(true));
  afterEach(() => {
    cleanup();
    fake.reset();
  });
  const renderCard = (tickets: unknown[] = list) =>
    renderWithQueries(<TicketsCard uid="evt1" />, [[["cal", "admin", "tickets", "evt1"], tickets]]);
  const row = (name: string) => {
    const found = screen.getAllByRole("listitem").find((li) => li.textContent?.includes(name));
    if (!found) throw new Error(`No ticket row for ${name}`);
    return found;
  };

  it("renders nothing while the event has sold no tickets", () => {
    const { container } = renderCard([]);
    expect(container.textContent).toBe("");
    expect(fake.calls).toEqual([]);
  });

  it("offers refund controls only on paid and seated tickets, with the reason options and the button disabled until one is chosen", () => {
    renderCard();
    const paid = row("Rosa Diaz");
    const seated = row("Bea Sample");
    const refunded = row("Cleo Sample");
    const refunding = row("Dana Sample");
    expect(within(paid).getByText("Paid, seating")).toBeTruthy();
    expect(within(seated).getByText("Paid")).toBeTruthy();
    expect(within(refunded).getByText("Refunded")).toBeTruthy();
    expect(within(refunding).getByText("Refunding")).toBeTruthy();
    expect(within(refunded).queryByRole("button")).toBeNull();
    expect(within(refunding).queryByRole("button")).toBeNull();
    const trigger = within(paid).getByRole("combobox", { name: "Why refund Rosa Diaz’s ticket" });
    expect(selectOptions(trigger).map((o) => o.textContent)).toEqual([
      "Why refund it?", "She can’t come", "The club changed the event", "Paid by mistake", "Something else",
    ]);
    const button = within(paid).getByRole("button", { name: /^Refund ticket\s*: Rosa Diaz$/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    chooseValue(trigger, "host");
    expect(button.disabled).toBe(false);
  });

  it("offers a refund where one made in Stripe's dashboard failed, and none where ours did", () => {
    renderCard([ticket("t5", "Eve Sample", "refund_failed", { refundReason: "dashboard" }), ticket("t6", "Fay Sample", "refund_failed", { refundReason: "admin" })]);
    expect(within(row("Eve Sample")).getByRole("button", { name: /^Refund ticket/ })).toBeTruthy();
    expect(within(row("Fay Sample")).queryByRole("button")).toBeNull();
  });

  it("promises no RSVP change or email for a ticket whose account is gone", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderCard([{ ...list[0]!, name: null, email: null }]);
    chooseValue(screen.getByRole("combobox"), "host");
    fireEvent.click(screen.getByRole("button", { name: /^Refund ticket/ }));
    await waitFor(() => expect(ask.confirm).toHaveBeenCalledTimes(1));
    expect(ask.confirm.mock.calls[0]![0]).toMatch(/nobody is emailed: her account and address are gone/);
  });

  it("asks before refunding, sends nothing when she backs out, and sends the reason once she confirms", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderCard();
    const rosa = () => row("Rosa Diaz");
    chooseValue(within(rosa()).getByRole("combobox", { name: "Why refund Rosa Diaz’s ticket" }), "host");
    fireEvent.click(within(rosa()).getByRole("button", { name: /^Refund ticket\s*: Rosa Diaz$/ }));
    await waitFor(() => expect(ask.confirm).toHaveBeenCalledTimes(1));
    expect(ask.confirm.mock.calls.at(-1)?.slice(0, 3)).toEqual([
      "Refund Rosa Diaz’s $45 ticket? Stripe refunds it in full, her RSVP turns to Can’t go and she is emailed.",
      "Refund ticket", true,
    ]);
    await settle();
    expect(fake.calls).toEqual([]);

    fake.results = [null, [{ ...ticket("t1", "Rosa Diaz", "refunding") }, ...list.slice(1)]];
    fireEvent.click(within(rosa()).getByRole("button", { name: /^Refund ticket\s*: Rosa Diaz$/ }));
    await waitFor(() => expect(fake.calls).toContainEqual(["adminRefundTicketFn", { ticket: "t1", why: "host" }]));
    expect(await within(rosa()).findByText("Refunding")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    // The button went with the refund: focus is on her row, never the page's body (MEM-1).
    await waitFor(() => expect(document.activeElement).toBe(within(rosa()).getByText("Rosa Diaz")));
  });

  it("names what was refunded already and asks for only what is left", async () => {
    ask.confirm.mockReturnValueOnce(false);
    renderCard([ticket("t1", "Rosa Diaz", "seated", { refundedCents: 1000 })]);
    expect(row("Rosa Diaz").textContent).toContain("$45, $10 refunded");
    chooseValue(within(row("Rosa Diaz")).getByRole("combobox", { name: "Why refund Rosa Diaz’s ticket" }), "host");
    fireEvent.click(within(row("Rosa Diaz")).getByRole("button", { name: /^Refund ticket/ }));
    await waitFor(() => expect(ask.confirm.mock.calls.at(-1)?.[0]).toBe(
      "Refund Rosa Diaz’s $45 ticket? $10 was refunded already, so Stripe refunds the $35 left, her RSVP turns to Can’t go and she is emailed."));
  });

  it("shows the server's sentence when the refund is refused, and how the ticket stands now", async () => {
    const sentence = "That ticket can’t be refunded now.";
    fake.results = [Object.assign(new Error(sentence), { status: 409, code: "NOT_REFUNDABLE" }), [ticket("t1", "Rosa Diaz", "refunding"), ...list.slice(1)]];
    renderCard();
    const rosa = () => row("Rosa Diaz");
    chooseValue(within(rosa()).getByRole("combobox", { name: "Why refund Rosa Diaz’s ticket" }), "cant_come");
    fireEvent.click(within(rosa()).getByRole("button", { name: /^Refund ticket\s*: Rosa Diaz$/ }));
    expect((await within(rosa()).findByRole("alert")).textContent).toBe(sentence);
    expect(fake.calls[0]).toEqual(["adminRefundTicketFn", { ticket: "t1", why: "cant_come" }]);
    expect(await within(rosa()).findByText("Refunding")).toBeTruthy();
    expect(within(rosa()).queryByRole("button")).toBeNull();
  });
});
