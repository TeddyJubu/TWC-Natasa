// @vitest-environment jsdom
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FilterPills } from "@/ui";

afterEach(cleanup);
const OPTIONS = [{ value: "a", label: "List" }, { value: "b", label: "Calendar" }] as const;

describe("arrow keys between choices", () => {
  it("a row takes ← and →, and leaves ↑ and ↓ to scroll the page", () => {
    render(React.createElement(FilterPills, { label: "View", options: OPTIONS, value: "a", onChange: () => {} }));
    const first = screen.getByRole("button", { name: "List" });
    first.focus();
    expect(fireEvent.keyDown(first, { key: "ArrowDown" })).toBe(true); // not cancelled
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Calendar" }));
  });

  it("a list that runs down takes ↑ and ↓", () => {
    render(React.createElement(FilterPills, { label: "Team", look: "list", options: OPTIONS, value: "a", onChange: () => {} }));
    const first = screen.getByRole("button", { name: "List" });
    first.focus();
    expect(fireEvent.keyDown(first, { key: "ArrowDown" })).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Calendar" }));
  });
});

describe("a row's disclosure mark", () => {
  it("has its own class, never OpenRow's, so it can't take the row's width", async () => {
    const { Disclosure } = await import("@/ui");
    const { container } = render(React.createElement(Disclosure, { look: "row", label: "Ada", children: "Answers" }));
    const mark = container.querySelector("summary svg")!;
    expect(mark.classList.contains("ui-disc")).toBe(true);
    expect(mark.classList.contains("ui-open")).toBe(false);
  });
});
