// @vitest-environment jsdom
// The Business extras' components (SYE-78): the profile's lead form, her stats and her messages on /account.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { LeadForm } from "./LeadForm";
import { LeadsSection } from "./LeadsSection";
import { ProfileStats } from "./ProfileStats";
import type { LeadForm as Form, OwnLeads, ProfileStats as Stats } from "./types";

const calls: { fn: string; data: unknown }[] = [];
let form: Form | null = null;
let own: OwnLeads = { open: true, leads: [] };
let stats: Stats = { open: false };
vi.mock("./fns", () => ({
  leadFormFn: async () => form,
  sendLeadFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "send", data }); return { sent: true }; },
  recordViewFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "view", data }); return { ok: true }; },
  ownLeadsFn: async () => own,
  profileStatsFn: async () => stats,
  markLeadFn: async ({ data }: { data: { id: number; read: boolean } }) => {
    calls.push({ fn: "mark", data });
    own = { ...own, leads: own.leads.map((l) => (l.id === data.id ? { ...l, read: data.read } : l)) };
    return own;
  },
  deleteLeadFn: async ({ data }: { data: { id: number } }) => {
    calls.push({ fn: "delete", data });
    own = { ...own, leads: own.leads.filter((l) => l.id !== data.id) };
    return own;
  },
}));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: async () => true }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
afterEach(() => { cleanup(); calls.length = 0; });
const settle = () => new Promise((r) => setTimeout(r, 20));

describe("LeadForm", () => {
  it("renders nothing when the server says this reader may not send one", async () => {
    form = null;
    const { container } = renderWithQueries(<LeadForm slug="bea-3" />);
    await settle();
    expect(container.textContent).toBe("");
    expect(calls).toEqual([{ fn: "view", data: { slug: "bea-3" } }]);
  });

  it("sends a message under her own name and says it went", async () => {
    form = { to: "Bea", from: "Rosa Reader" };
    renderWithQueries(<LeadForm slug="bea-3" />);
    fireEvent.change(await screen.findByLabelText("Your message to Bea"), { target: { value: "Could you cater our launch?" } });
    expect(screen.getByText(/Sent as Rosa Reader/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByRole("status")).toBeTruthy();
    const again = screen.getByRole("button", { name: "Write another" });
    expect(document.activeElement).toBe(again);
    expect(calls).toEqual([{ fn: "view", data: { slug: "bea-3" } }, { fn: "send", data: { slug: "bea-3", message: "Could you cater our launch?", attempt: expect.stringMatching(/^.{16,64}$/) } }]);
    fireEvent.click(again);
    expect(document.activeElement).toBe(screen.getByLabelText("Your message to Bea"));
  });
});

describe("ProfileStats", () => {
  it("shows weeks of views and messages, and nothing on a tier without them", async () => {
    stats = { open: false };
    const { container } = renderWithQueries(<ProfileStats userId="u1" />);
    await settle();
    expect(container.textContent).toBe("");
    cleanup();
    stats = { open: true, month: { views: 11, leads: 1 }, weeks: [{ week: "2027-03-08", views: 6, leads: 1 }, { week: "2027-03-01", views: 5, leads: 0 }] };
    renderWithQueries(<ProfileStats userId="u1" />);
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.getByText("Mar 8")).toBeTruthy();
    expect(screen.getByText(/views by members/).textContent).toContain("11 views by members · 1 message");
  });
});

describe("LeadsSection", () => {
  it("is nothing for a member without the lead form and no messages, or before approval", async () => {
    own = { open: false, leads: [] };
    const { container } = renderWithQueries(<LeadsSection userId="u1" approved />);
    await settle();
    expect(container.textContent).toBe("");
    cleanup();
    own = { open: true, leads: [] };
    const second = renderWithQueries(<LeadsSection userId="u1" approved={false} />);
    await settle();
    expect(second.container.textContent).toBe("");
  });

  it("lists her messages as plain text, marks them read and deletes them", async () => {
    stats = { open: true, month: { views: 0, leads: 0 }, weeks: [] };
    own = { open: true, leads: [{ id: 7, from: { name: "Rosa Reader", slug: "rosa-reader-12" }, message: "<b>Hello</b>", at: Date.parse("2027-03-10T17:00:00Z"), read: false }] };
    renderWithQueries(<LeadsSection userId="u1" approved />);
    expect(await screen.findByText("<b>Hello</b>")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Rosa Reader" }).getAttribute("href")).toContain("rosa-reader-12");
    expect(screen.getByText(/New/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark read: the message from Rosa Reader" }));
    expect(await screen.findByRole("button", { name: "Mark unread: the message from Rosa Reader" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete: the message from Rosa Reader" }));
    await waitFor(() => expect(screen.queryByText("<b>Hello</b>")).toBeNull());
    expect(calls).toEqual([{ fn: "mark", data: { id: 7, read: true } }, { fn: "delete", data: { id: 7 } }]);
  });
});
