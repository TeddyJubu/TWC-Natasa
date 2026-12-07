// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { GuestbookTab } from "./GuestbookTab";
import type { GuestbookView } from "./types";

const calls: { fn: string; data: unknown }[] = [];
let view: GuestbookView | null = null;
vi.mock("./fns", () => ({
  guestbookFn: async () => view,
  writeGuestbookNoteFn: async ({ data }: { data: unknown }) => {
    calls.push({ fn: "write", data });
    view = { ...view!, canWrite: false, mine: { id: 9, body: (data as { body: string }).body, shown: false } };
    return view;
  },
  deleteOwnGuestbookNoteFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "delete", data }); return { ok: true }; },
  adminRemoveGuestbookNoteFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "remove", data }); return { ok: true }; },
  ownGuestbookFn: async () => null, decideGuestbookNoteFn: async () => null, setGuestbookVisibilityFn: async () => null,
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
afterEach(() => { cleanup(); calls.length = 0; });

const note = { id: 1, body: "She found me a venue in a day.", at: "2026-12-01T12:00:00.000Z", writer: { name: "Wren", slug: "wren-12" } };

describe("GuestbookTab", () => {
  it("renders nothing when the server says the reader may not see it", async () => {
    view = null;
    const { container } = renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });

  it("shows approved notes as plain text with the writer's page, and sends a note that waits for her approval", async () => {
    view = { notes: [{ ...note, body: "<b>bold?</b>" }], canWrite: true, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    expect(await screen.findByText("<b>bold?</b>")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Wren" }).getAttribute("href")).toContain("wren-12");
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Leave Olive a note"), { target: { value: "Thank you!" } });
    fireEvent.click(screen.getByRole("button", { name: "Send note" }));
    await waitFor(() => expect(calls).toEqual([{ fn: "write", data: { slug: "olive-3", body: "Thank you!" } }]));
    expect(await screen.findByText(/Only you and Olive can see it until she approves it/)).toBeTruthy();
  });

  it("offers an admin Remove on each note, and no form to a reader who may not write", async () => {
    view = { notes: [note], canWrite: false, canRemove: true, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    expect(await screen.findByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.queryByLabelText("Leave Olive a note")).toBeNull();
  });
});
