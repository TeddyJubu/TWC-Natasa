// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { installDomStubs } from "@/test/dom";
import { Seeded } from "@/showcase/Seeded";
import { weeklyQuestions } from "@/showcase/community-fixtures";

const fns = vi.hoisted(() => ({ weeklyQuestionFn: vi.fn(async () => null) }));
vi.mock("./fns", async (orig) => ({ ...(await orig<object>()), weeklyQuestionFn: fns.weeklyQuestionFn }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
installDomStubs();
afterEach(cleanup);

const { WeeklySection } = await import("./WeeklyQuestion");

/** What a refused answer does (useAnswerWeekly's onError): marks the question stale, so an active read would go and ask. */
function Invalidate() {
  const qc = useQueryClient();
  React.useEffect(() => { void qc.invalidateQueries({ queryKey: ["weekly", "question"] }); }, [qc]);
  return null;
}

describe("WeeklySection", () => {
  it("never turns a read on by itself: on the workbench (reads off) it keeps the seeded question and asks the server nothing, even after a refresh", async () => {
    const q = weeklyQuestions.open;
    render(<Seeded data={[[["weekly", "question"], q], [["weekly", "email"], { offered: true, on: true }]]}><WeeklySection /><Invalidate /></Seeded>);
    expect(await screen.findByRole("heading", { name: "This week’s question" })).toBeTruthy();
    expect(screen.getByText(q.question)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(fns.weeklyQuestionFn).not.toHaveBeenCalled();
  });
});
