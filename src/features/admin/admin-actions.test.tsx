// @vitest-environment jsdom
// Destructive admin actions and secondary controls: remove member/application, delete note, logged-actions
// remove/restore, and a successful neighborhood logo upload.
import type * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
// jsdom draws no images: what a pick is made smaller to is the test's (null: as it was).
const resize = vi.hoisted(() => ({ to: null as File | null, asked: 0 }));
vi.mock("@/app/resize-image", async (orig) => ({
  ...(await orig<typeof import("@/app/resize-image")>()),
  resizeImage: async (file: File) => { resize.asked++; return resize.to ?? file; },
}));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string, danger?: boolean) => Promise<boolean>>());
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: confirm,
}));

import { ApplicationsPanel, MembersPanel } from "./panels";
import { NeighborhoodsPanel } from "./NeighborhoodsPanel";

const member = (id: string, full_name: string, over: Record<string, unknown> = {}) => ({
  id, full_name, status: "approved", directory_visible: true, public_profile: false, directory_public: false, catalogue_number: 3,
  role_title: "", business: "", neighborhood: "Astoria", specialty: "", bio: "", looking_for: "", website: "",
  avatar_path: null, member_since: null, created_at: "", updated_at: "", email: null, applicationEmail: null, newsletter: null, applications: 0, waiting_photos: [], ...over,
});
const members = [member("admin-1", "Natasa Admin"), member("u1", "Rosa Diaz", { email: "rosa@x.test" })];
const application = (id: string, full_name: string, over: Record<string, unknown> = {}) => ({
  id, full_name, email: `${id}@x.test`, neighborhood: "Astoria", status: "pending", user_id: null,
  created_at: "2026-11-01T15:00:00Z", reviewed_at: null, reviewed_by: null, closed_as: null, closed_at: null, closed_by: null,
  answers: { industry: ["Food"] }, duplicate: null, ...over,
});
const note = { id: "n0", application_id: "a1", member_id: null, author_name: "Natasa", body: "First call done", created_at: "2026-11-02T10:00:00Z" };
const action = (over: Record<string, unknown> = {}) => ({
  id: "la1", application_id: "a1", member_id: null, kind: "call", action_date: "2026-11-01", note: "Intro",
  removed_at: null, author_name: "Natasa", created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z", ...over,
});
const STANDING = { tierSource: "admin", cohort: null, nonprofitVerifiedAt: null, confirmed: true, syncPending: false, registeredBy2026: { account: null, application: null }, tier: "member", payments: true, subscription: null, trial: null, price: null };
const counts = { inbox: 0, applications: 1, reviews: 0, bookings: 0, zoom: 0, mail: false };

function seed(over: Record<string, unknown> = {}): [readonly unknown[], unknown][] {
  const data: Record<string, unknown> = {
    applications: [], members, "imported-members": [], neighborhoods: [], bookings: [], "review-links": {}, "spotlight-links": {},
    notes: [], "logged-actions": [], "decision-mails": {}, standings: {}, "registered-2026": [], counts, "review-history": {}, ...over,
  };
  return Object.entries(data).map(([k, v]) => [k === "review-history" ? ["admin", "reviews", "history"] : ["admin", k], v]);
}
const renderPanel = (ui: React.ReactElement, over: Record<string, unknown> = {}) => renderWithQueries(ui, seed(over));
const card = (name: string) => screen.getByRole("region", { name });
const memberRow = (name: RegExp) => within(card("All members")).getByRole("rowheader", { name }).closest("tbody")!;

beforeEach(() => {
  confirm.mockReset();
  confirm.mockResolvedValue(true);
  fake.reset();
});
afterEach(() => {
  cleanup();
  fake.reset();
});

describe("destructive admin confirms", () => {
  it("Remove application asks first and sends confirm: true only after confirming", async () => {
    renderPanel(<ApplicationsPanel />, { applications: [application("a1", "Pia Baker")] });
    const remove = within(card("Applications")).getByRole("button", { name: "Remove Pia Baker’s application" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/^Remove Pia Baker’s application for good\?/), "Remove application", true);
    expect(fake.calls.some((c) => c[0] === "removeApplicationFn")).toBe(false);

    fake.results = [null];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["removeApplicationFn", { id: "a1", confirm: true }]));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("a removed application hands focus to the next one, not to nothing", async () => {
    renderPanel(<ApplicationsPanel />, { applications: [application("a1", "Pia Baker", { created_at: "2026-11-02T15:00:00Z" }), application("a2", "Lena Ortiz")] });
    const remove = within(card("Applications")).getByRole("button", { name: "Remove Pia Baker’s application" });
    remove.focus();
    fake.results = [null, [application("a2", "Lena Ortiz")]];
    fireEvent.click(remove);
    await waitFor(() => expect(screen.queryByText("Pia Baker")).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe("application-a2"));
  });

  it("Remove member names what she has paid for besides her membership, which isn't refunded", async () => {
    renderPanel(<MembersPanel />, { standings: { u1: { ...STANDING, bought: { tickets: 2, ticketCents: 6000, headshotCents: 2000 } } } });
    const details = within(memberRow(/Rosa Diaz/)).getByText("Details").closest("details")!;
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(within(details).getByRole("button", { name: "Remove member" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/also paid for 2 event tickets \(\$60\) and a headshot session \(\$20\)\. Removing her refunds nothing/), "Remove member", true));
  });

  it("Remove member asks first and sends confirm: true only after confirming", async () => {
    renderPanel(<MembersPanel />);
    const details = within(memberRow(/Rosa Diaz/)).getByText("Details").closest("details")!;
    const remove = within(details).getByRole("button", { name: "Remove member" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/^Remove Rosa Diaz for good\?/), "Remove member", true);
    expect(fake.calls.some((c) => c[0] === "removeMemberFn")).toBe(false);

    fake.results = [null];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["removeMemberFn", { id: "u1", confirm: true }]));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("Delete note asks first and deletes only after confirming", async () => {
    renderPanel(<ApplicationsPanel />, { applications: [application("a1", "Pia Baker")], notes: [note] });
    const row = within(card("Applications")).getByRole("article", { name: "Pia Baker" });
    const del = within(row).getByRole("button", { name: "Delete this note on Pia Baker" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(del);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith("Delete this note?", "Delete note", true);
    expect(fake.calls.some((c) => c[0] === "deleteNoteFn")).toBe(false);

    fake.results = [null];
    fireEvent.click(del);
    await waitFor(() => expect(fake.calls).toContainEqual(["deleteNoteFn", { id: "n0" }]));
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});

describe("logged actions remove and restore", () => {
  it("Remove asks first and removes the logged action", async () => {
    renderPanel(<ApplicationsPanel />, { applications: [application("a1", "Pia Baker")], "logged-actions": [action()] });
    const row = within(card("Applications")).getByRole("article", { name: "Pia Baker" });
    const remove = within(row).getByRole("button", { name: "Remove this Call for Pia Baker" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(remove);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith("Remove this logged action?", "Remove", true);
    expect(fake.calls.some((c) => c[0] === "removeLoggedActionFn")).toBe(false);

    fake.results = [null];
    fireEvent.click(remove);
    await waitFor(() => expect(fake.calls).toContainEqual(["removeLoggedActionFn", { id: "la1" }]));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it("Restore puts a removed logged action back", async () => {
    renderPanel(<ApplicationsPanel />, { applications: [application("a1", "Pia Baker")], "logged-actions": [action({ removed_at: "2026-11-03T10:00:00Z" })] });
    const row = within(card("Applications")).getByRole("article", { name: "Pia Baker" });
    expect(row.textContent).toContain("(removed)");
    fake.results = [null];
    fireEvent.click(within(row).getByRole("button", { name: "Restore this Call for Pia Baker" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["restoreLoggedActionFn", { id: "la1" }]));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe("a successful neighborhood logo upload", () => {
  it("judges a logo by the size it is sent at, never by the photo she picked", async () => {
    const hood = { slug: "astoria", name: "Astoria", color: "#ff9a1f", logo_path: null, logoUrl: null, active: true, sort_order: 1, created_at: "" };
    renderPanel(<NeighborhoodsPanel />, { neighborhoods: [hood] });
    const form = within(screen.getByRole("form", { name: "Add a neighborhood" }));
    const input = screen.getByLabelText(/Upload a logo/, { selector: "#hood-new-logo" });
    const big = new File([new Uint8Array(3_000_000)], "big.png", { type: "image/png" });
    resize.to = new File(["small"], "big.webp", { type: "image/webp" });
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(resize.asked).toBe(1));
    expect(form.getByText("Selected: big.png")).toBeTruthy();
    expect(form.queryByRole("alert")).toBeNull();
    // Too big even so (a browser that can't make it smaller): she hears of it on the pick.
    resize.to = null;
    fireEvent.change(input, { target: { files: [big] } });
    expect((await form.findByRole("alert")).textContent).toMatch(/2 MB/);
  });
  it("creates the neighborhood, posts the logo to /api/neighborhood-logos, and clears the form", async () => {
    const hood = { slug: "astoria", name: "Astoria", color: "#ff9a1f", logo_path: null, logoUrl: null, active: true, sort_order: 1, created_at: "" };
    renderPanel(<NeighborhoodsPanel />, { neighborhoods: [hood] });
    const form = screen.getByRole("form", { name: "Add a neighborhood" });
    fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Woodside" } });
    fireEvent.change(within(form).getByLabelText("Slug"), { target: { value: "woodside" } });
    const logo = new File([new Uint8Array([137, 80, 78, 71])], "logo.png", { type: "image/png" });
    const input = screen.getByLabelText(/Upload a logo/, { selector: "#hood-new-logo" });
    fireEvent.change(input, { target: { files: [logo] } });
    expect(within(form).getByText("Selected: logo.png")).toBeTruthy();

    fake.results = [null, "https://twc.example/media/neighborhood-logos/woodside.png"];
    fireEvent.submit(form);
    await waitFor(() => expect(fake.calls.some((c) => c[0] === "/api/neighborhood-logos")).toBe(true));
    expect(fake.calls[0]).toEqual(["createNeighborhoodFn", { name: "Woodside", slug: "woodside", color: "#2f9dff", sort_order: 2 }]);
    const [, body] = fake.calls.find((c) => c[0] === "/api/neighborhood-logos")!;
    expect(body).toBeInstanceOf(FormData);
    expect((body as FormData).get("slug")).toBe("woodside");
    expect(((body as FormData).get("file") as File).name).toBe("logo.png");
    await waitFor(() => expect(within(screen.getByRole("form", { name: "Add a neighborhood" })).queryByText("Selected: logo.png")).toBeNull());
    expect((within(screen.getByRole("form", { name: "Add a neighborhood" })).getByLabelText("Name") as HTMLInputElement).value).toBe("");
  });
});
