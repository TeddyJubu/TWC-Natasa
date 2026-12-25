// @vitest-environment jsdom
// /admin/highlights: Take back asks first and only then clears the week's pick.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string, danger?: boolean) => Promise<boolean>>());
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: confirm,
}));
import { HighlightsPanel } from "./AdminHighlights";

const star = { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true };
const facts = (name: string) => ({
  name, role: "Ceramicist", business: "Clay Co", neighborhood: "Astoria", constellation: "Western Queens", website: "", currently: "",
  profileUrl: "https://twc.example/members/x-1", answers: [{ label: "What are you looking for right now?", text: "A studio", visibility: "members" as const }],
});
const candidate = { id: "a", name: "Ana Ruiz", catalogueNumber: 1, tier: "member", star, lastPicked: null, guaranteed: false, overdue: false, facts: facts("Ana Ruiz") };
const H = {
  current: "2026-12-07",
  picks: [{ week: "2026-12-07", memberId: "a", name: "Ana Ruiz", pickedBy: "admin1", pickedAt: "2026-12-07T12:00:00Z" }],
  candidates: [candidate],
};
const AFTER = { ...H, picks: [] };

beforeEach(() => {
  confirm.mockReset();
  confirm.mockResolvedValue(true);
  fake.reset();
});
afterEach(() => {
  cleanup();
  fake.reset();
});

it("says when the picked member's card can't say Featured", () => {
  renderWithQueries(<HighlightsPanel />, [[["highlights", "admin"], { ...H, picks: [{ ...H.picks[0]!, unlisted: true }], candidates: [] }]]);
  expect(screen.getByText(/Ana Ruiz is no longer listed in the directory on a plan that can be picked/)).toBeTruthy();
});

describe("/admin/highlights Take back", () => {
  it("asks first, keeps the pick on Cancel, and clears it after confirming", async () => {
    renderWithQueries(<HighlightsPanel />, [[["highlights", "admin"], H]]);
    const takeBack = screen.getByRole("button", { name: "Take back" });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(takeBack);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith("Take back Ana Ruiz’s pick for December 7?", "Take back", true);
    expect(fake.calls.some((c) => c[0] === "clearHighlightFn")).toBe(false);
    expect(screen.getByText(/^Picked:/).textContent).toContain("Ana Ruiz");

    fake.results = [AFTER];
    fireEvent.click(takeBack);
    await waitFor(() => expect(fake.calls).toContainEqual(["clearHighlightFn", { week: "2026-12-07", member: H.picks[0]!.memberId }]));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("No one picked yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pick Ana Ruiz for December 7" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Take back" })).toBeNull();
  });
});
