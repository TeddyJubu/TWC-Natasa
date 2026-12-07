// @vitest-environment jsdom
// /admin/question (SYE-76): a week's Edit and Remove are text buttons, each a 44px target.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("./fns", () => ({}));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));
vi.mock("@/app/layout/confirm", () => ({ askConfirm: vi.fn(async () => true) }));
import { WeeklyQuestionPanel } from "./AdminWeekly";

afterEach(cleanup);

it("makes each week's Edit and Remove a 44px target", () => {
  const week = { week: "2026-12-07", question: "Best bagel?", tab: "fun", choices: [], answers: 0, current: true, editable: true };
  renderWithQueries(<WeeklyQuestionPanel />, [[["weekly", "admin"], { current: "2026-12-07", weeks: [week] }]]);
  for (const name of [/^Edit the question/, /^Remove the question/]) {
    expect(screen.getByRole("button", { name }).className).toMatch(/\bmin-h-11\b/);
  }
});
