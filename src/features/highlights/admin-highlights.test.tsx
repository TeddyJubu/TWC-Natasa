// @vitest-environment jsdom
// /admin/highlights (SYE-84): who can be picked, the overdue flag, picking and her facts to copy.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const pickHighlightFn = vi.fn(async ({ data }: { data: { week: string; member: string } }) => ({ ...H, picks: [{ week: data.week, memberId: data.member, name: "Bea Gomez", pickedBy: "a", pickedAt: "x" }] }));
vi.mock("./fns", () => ({ pickHighlightFn: (input: { data: { week: string; member: string } }) => pickHighlightFn(input), clearHighlightFn: vi.fn(), adminHighlightsFn: vi.fn() }));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: vi.fn(async () => true) }));
import { HighlightsPanel } from "./AdminHighlights";

const star = { points: { cover: true, story: true, business: true, favorites: true, looking: true }, lit: 5, full: true };
const facts = (name: string) => ({
  name, role: "Ceramicist", business: "Clay Co", neighborhood: "Astoria", constellation: "Western Queens", website: "", currently: "",
  profileUrl: "https://twc.example/members/x-1", answers: [{ label: "What are you looking for right now?", text: "A studio", visibility: "members" as const }],
});
const H = {
  current: "2026-12-07",
  picks: [],
  candidates: [
    { id: "b", name: "Bea Gomez", catalogueNumber: 2, tier: "business", star, lastPicked: null, guaranteed: true, overdue: true, facts: facts("Bea Gomez") },
    { id: "a", name: "Ana Ruiz", catalogueNumber: 1, tier: "member", star, lastPicked: "2026-10-05", guaranteed: false, overdue: false, facts: facts("Ana Ruiz") },
  ],
};

afterEach(cleanup);

it("lists who can be picked, flags the overdue Business member and picks for the chosen Monday", async () => {
  renderWithQueries(<HighlightsPanel />, [[["highlights", "admin"], H]]);
  expect(screen.getByText("No one picked yet.")).toBeTruthy();
  const bea = screen.getByText("Bea Gomez", { selector: "span" }).closest("div")!;
  expect(within(bea).getByText("Overdue")).toBeTruthy();
  expect(screen.getByText(/Member · last picked October 5/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Pick Bea Gomez for December 7" }));
  await waitFor(() => expect(pickHighlightFn).toHaveBeenCalledWith({ data: { week: "2026-12-07", member: "b", was: null } }));
  await screen.findByText("Picked:");
  expect(screen.queryByRole("button", { name: "Pick Bea Gomez for December 7" })).toBeNull();
});

it("says a pick for a week still ahead is to come, not past", () => {
  renderWithQueries(<HighlightsPanel />, [[["highlights", "admin"], { ...H, candidates: [{ ...H.candidates[1], lastPicked: "2026-12-14" }] }]]);
  expect(screen.getByText(/Member · picked for December 14/)).toBeTruthy();
});

it("shows her stored facts, each answer with who may see it", () => {
  renderWithQueries(<HighlightsPanel />, [[["highlights", "admin"], H]]);
  expect(screen.getAllByText("Ceramicist, Clay Co")).toHaveLength(2);
  expect(screen.getAllByText(/seen by members/)).toHaveLength(2);
  expect(screen.getAllByRole("button", { name: "Copy her facts" })).toHaveLength(2);
});
