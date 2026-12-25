// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { GuestbookTab } from "./GuestbookTab";
import type { GuestbookView } from "./types";

const calls: { fn: string; data: unknown }[] = [];
let view: GuestbookView | null = null;
let gone = false;
let lost = false;
vi.mock("./fns", () => ({
  guestbookFn: async () => view,
  writeGuestbookNoteFn: async ({ data }: { data: unknown }) => {
    calls.push({ fn: "write", data });
    view = { ...view!, canWrite: false, mine: { id: 9, body: (data as { body: string }).body, shown: false } };
    if (lost) throw new TypeError("Failed to fetch");
    return view;
  },
  deleteOwnGuestbookNoteFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "delete", data }); if (gone) throw new Error("We couldn’t find that note."); const { mine: _mine, ...rest } = view!; view = rest; return { ok: true }; },
  adminRemoveGuestbookNoteFn: async ({ data }: { data: unknown }) => { calls.push({ fn: "remove", data }); view = { ...view!, notes: [] }; return { ok: true }; },
  ownGuestbookFn: async () => null, decideGuestbookNoteFn: async () => null, setGuestbookVisibilityFn: async () => null,
}));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: async () => true }));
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

  it("shows her note when its answer was lost on the way back, instead of asking her to delete one she can't see", async () => {
    view = { notes: [], canWrite: true, canRemove: false, own: false };
    lost = true;
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    fireEvent.change(await screen.findByLabelText("Leave Olive a note"), { target: { value: "Thank you!" } });
    fireEvent.click(screen.getByRole("button", { name: "Send note" }));
    expect(await screen.findByRole("button", { name: "Delete my note" })).toBeTruthy();
    expect(screen.queryByLabelText("Leave Olive a note")).toBeNull();
    lost = false;
  });

  it("is a section with its own heading and the count of its notes, and its form alone says there are none yet", async () => {
    view = { notes: [note], canWrite: false, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    const book = await screen.findByRole("region", { name: "Guestbook" });
    expect(book.id).toBe("guestbook");
    expect(screen.getByRole("heading", { level: 2, name: "Guestbook" })).toBeTruthy();
    expect(screen.getByText("1 signature")).toBeTruthy();
    cleanup();
    view = { notes: [], canWrite: true, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    expect(await screen.findByText("No signatures yet")).toBeTruthy();
    expect(screen.getByLabelText("Leave Olive a note").getAttribute("placeholder")).toMatch(/Be the first to write a line\.$/);
    expect(screen.queryByText("No notes for Olive yet.")).toBeNull();
  });

  it("offers an admin Remove on each note, and no form to a reader who may not write", async () => {
    view = { notes: [note], canWrite: false, canRemove: true, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    expect(await screen.findByRole("button", { name: "Remove" })).toBeTruthy();
    expect(screen.queryByLabelText("Leave Olive a note")).toBeNull();
  });

  it("puts focus on its heading once a note is removed or deleted: the button pressed is gone", async () => {
    const heading = () => screen.getByRole("heading", { level: 2, name: "Guestbook" });
    view = { notes: [note], canWrite: false, canRemove: true, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    const removing = await screen.findByRole("button", { name: "Remove" });
    removing.focus();
    fireEvent.click(removing);
    await waitFor(() => expect(document.activeElement).toBe(heading()));
    cleanup();
    view = { notes: [note], mine: { id: note.id, body: note.body, shown: true }, canWrite: false, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    const deleting = await screen.findByRole("button", { name: "Delete my note" });
    deleting.focus();
    fireEvent.click(deleting);
    await waitFor(() => expect(document.activeElement).toBe(heading()));
  });

  it("takes away a note already removed elsewhere, and gives her the form back", async () => {
    view = { notes: [], mine: { id: 9, body: "Lovely to meet you", shown: false }, canWrite: false, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    const button = await screen.findByRole("button", { name: "Delete my note" });
    gone = true;
    view = { notes: [], canWrite: true, canRemove: false, own: false };
    fireEvent.click(button);
    expect(await screen.findByLabelText("Leave Olive a note")).toBeTruthy();
    expect(screen.queryByText("Lovely to meet you")).toBeNull();
    gone = false;
  });

  it("shows the reader's own approved note once, as hers", async () => {
    view = { notes: [note], mine: { id: note.id, body: note.body, shown: true }, canWrite: false, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    expect(await screen.findByText(/Olive approved it/)).toBeTruthy();
    expect(screen.getAllByText(note.body)).toHaveLength(1);
    expect(screen.getByText("No other notes for Olive yet.")).toBeTruthy();
  });

  it("counts a note in characters, emoji included, and holds one over the limit", async () => {
    view = { notes: [], canWrite: true, canRemove: false, own: false };
    renderWithQueries(<GuestbookTab slug="olive-3" name="Olive" />);
    const box = await screen.findByLabelText("Leave Olive a note");
    fireEvent.change(box, { target: { value: "🌟".repeat(280) } });
    expect(screen.getByText(/280 of 280 characters/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Send note" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(box, { target: { value: "🌟".repeat(281) } });
    expect((screen.getByRole("button", { name: "Send note" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
