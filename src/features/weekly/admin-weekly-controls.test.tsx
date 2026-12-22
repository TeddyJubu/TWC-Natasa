// @vitest-environment jsdom
// /admin/question: the Clear button resets the draft, and switching weeks or pressing Edit asks before dropping unsaved changes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";

vi.mock("./fns", () => ({}));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string, danger?: boolean) => Promise<boolean>>());
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: confirm,
}));
import { WeeklyQuestionPanel } from "./AdminWeekly";

const week = (over: Record<string, unknown> = {}) => ({
  week: "2026-12-07", question: "Best bagel?", tab: "fun", choices: ["Plain", "Sesame"], answers: 0, current: true, editable: true, ...over,
});
const WEEKS = {
  current: "2026-12-07",
  weeks: [
    week(),
    week({ week: "2026-12-14", question: "Best soup?", choices: [], current: false }),
  ],
};

beforeEach(() => {
  confirm.mockReset();
  confirm.mockResolvedValue(true);
});
afterEach(cleanup);

const question = () => screen.getByLabelText("Question") as HTMLTextAreaElement;

describe("/admin/question", () => {
  it("Clear resets the question, choices and Save state", async () => {
    renderWithQueries(<WeeklyQuestionPanel />, [[["weekly", "admin"], WEEKS]]);
    await screen.findByLabelText("Question");
    expect(question().value).toBe("Best bagel?");
    expect((screen.getByLabelText("Choice 1") as HTMLInputElement).value).toBe("Plain");
    expect((screen.getByRole("button", { name: "Save question" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(question().value).toBe("");
    expect((screen.getByLabelText("Choice 1") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("Choice 2") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "Save question" }) as HTMLButtonElement).disabled).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before switching to another week or Edit drops unsaved changes, and keeps the draft on Cancel", async () => {
    renderWithQueries(<WeeklyQuestionPanel />, [[["weekly", "admin"], WEEKS]]);
    await screen.findByLabelText("Question");
    fireEvent.change(question(), { target: { value: "Changed bagel?" } });
    expect(question().value).toBe("Changed bagel?");

    confirm.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Edit the question for week of December 14" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm).toHaveBeenLastCalledWith("Discard your changes to the question?", "Discard changes", true);
    expect(question().value).toBe("Changed bagel?");

    confirm.mockResolvedValueOnce(false);
    chooseValue(screen.getByLabelText("Week"), "2026-12-14");
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
    expect(question().value).toBe("Changed bagel?");

    fireEvent.click(screen.getByRole("button", { name: "Edit the question for week of December 14" }));
    await waitFor(() => expect(question().value).toBe("Best soup?"));
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(confirm).toHaveBeenLastCalledWith("Discard your changes to the question?", "Discard changes", true);

    fireEvent.change(question(), { target: { value: "Another change" } });
    chooseValue(screen.getByLabelText("Week"), "2026-12-07");
    await waitFor(() => expect(question().value).toBe("Best bagel?"));
    expect(confirm).toHaveBeenCalledTimes(4);
  });
});
