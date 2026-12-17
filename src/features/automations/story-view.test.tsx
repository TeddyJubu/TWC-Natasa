// @vitest-environment jsdom
// The builder's Steps view, where everyone starts: the automation read from top to bottom, + to add, a step's dialog with
// what she'll see, the step menu's Move, Copy and Delete, a question's two sides, and the way to the map and back.
// Dragging needs a real layout, so it is tested in the browser (e2e/automations.spec.ts); here each drag's button is.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { emptyGraph, type Graph } from "./graph";
import { RECIPES } from "./recipes";
import type { Automation } from "./types";

vi.mock("@/features/automations/fns", async (orig) => {
  const names = Object.keys(await orig<object>());
  return Object.fromEntries(names.map((name) => [name, () => new Promise(() => {})]));
});
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => vi.fn() }));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string) => boolean>());
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: (message: string, label: string) => Promise.resolve(confirm(message, label)) }));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => {} }));

import AutomationWorkspace from "./AutomationWorkspace";

const WELCOME = RECIPES.find((r) => r.id === "welcome")!.graph;
const HOODS = { neighborhoods: [{ value: "astoria", label: "Astoria" }] };
function renderSteps(graph: Graph = emptyGraph()) {
  const a: Automation = { id: "a1", name: "Welcome", status: "draft", trigger: "member.approved", active: 0, finished: 0, emails: 0, updatedAt: 0, graph, version: 1, problems: [] };
  return renderWithQueries(<AutomationWorkspace id="a1" tab="build" onTab={() => {}} />, [
    [["admin", "automations", "a1"], a], [["admin", "automation-options"], HOODS], [["admin", "automation-runs", "a1", 1], { runs: [], total: 0 }],
  ]);
}
beforeEach(() => { confirm.mockReturnValue(true); });
afterEach(() => { cleanup(); confirm.mockReset(); });

const steps = () => [...document.querySelectorAll<HTMLElement>(".aut-step-open")];
const names = () => steps().map((s) => s.getAttribute("aria-label"));
const step = (n: number) => steps().find((s) => s.getAttribute("aria-label")!.startsWith(`Step ${n},`))!;
const menu = async (n: number, item: string) => {
  fireEvent.click(screen.getByRole("button", { name: `More for step ${n}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
};
const add = async (where: string, what: string) => {
  fireEvent.click(screen.getByRole("button", { name: `Add a step ${where}` }));
  fireEvent.click(await screen.findByRole("menuitem", { name: what }));
};
const done = async () => { fireEvent.click(await screen.findByRole("button", { name: "Done" })); await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull()); };

describe("the steps", () => {
  it("reads top to bottom, numbered as it is read, each email with when it goes, under one sentence that says it all", () => {
    renderSteps(WELCOME);
    expect(names()).toEqual([
      "Step 1, Start: A member is approved",
      "Step 2, Send an email: Welcome, (her first name). Right away",
      "Step 3, Wait: Wait 3 days",
      "Step 4, Ask yes or no: Does she have a photo?",
      "Step 5, Send an email: Add a photo, so members know it’s you. After 3 days",
      "Step 6, Wait: Wait 4 days",
      "Step 7, Send an email: Come and meet the other members. After 7 days",
    ]);
    expect(screen.getByText("When a member is approved, she gets 2 to 3 emails over 7 days.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Yes side of step 4" })).getByText(/^Nothing extra\. She carries on below/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "No side of step 4" })).getByText(/^Then she carries on below/)).toBeTruthy();
  });

  it("+ adds a step there and opens it; its words show as she'll see them; Done goes back to its card", async () => {
    renderSteps();
    await add("after the start", "Send an email");
    const dialog = await screen.findByRole("dialog", { name: "Write the email" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Subject" }), { target: { value: "Hello {{first_name}}" } });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Words" }), { target: { value: "So glad you’re here." } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add a button that opens the events page" }));
    const seen = within(dialog).getByRole("figure", { name: "What she’ll see" });
    await waitFor(() => expect(seen.querySelector(".aut-mail-btn")!.textContent).toBe("See what’s coming up"));
    expect(seen.textContent).toContain("Hello Maya");
    expect(seen.textContent).not.toContain("{{");
    expect(seen.querySelector("a")).toBeNull();
    await done();
    expect(names()[1]).toBe("Step 2, Send an email: Hello (her first name). Right away");
    expect(screen.queryByRole("list", { name: "Left to do" })).toBeNull();
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
  });

  it("what is left to do opens the step it is about", async () => {
    renderSteps();
    fireEvent.click(screen.getByRole("button", { name: "Send an email: add at the end" }));
    await done();
    const todo = screen.getByRole("list", { name: "Left to do" });
    fireEvent.click(within(todo).getByRole("button", { name: "Step 2: This email needs a subject." }));
    expect(await screen.findByRole("dialog", { name: "Write the email" })).toBeTruthy();
  });

  it("a wait is picked with one press", async () => {
    renderSteps();
    await add("after the start", "Wait");
    fireEvent.click(await screen.findByRole("button", { name: "1 week" }));
    await done();
    expect(names()[1]).toBe("Step 2, Wait: Wait 7 days");
  });

  it("Move turns every place it may go into a button; Escape leaves it; the moved step keeps the focus", async () => {
    renderSteps(WELCOME);
    await menu(2, "Move");
    const places = await screen.findAllByRole("button", { name: /^Put it here/ });
    expect(places.map((p) => p.getAttribute("aria-label"))).not.toContain("Put it here, after step 2");
    expect(document.activeElement).toBe(places[0]);
    fireEvent.keyDown(places[0]!, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /^Put it here/ })).toBeNull();
    expect(document.activeElement).toBe(step(2));
    await menu(2, "Move");
    fireEvent.click(await screen.findByRole("button", { name: "Put it here, on the Yes side of step 4" }));
    await waitFor(() => expect(names()[3]).toBe("Step 4, Send an email: Welcome, (her first name). After 3 days"));
    await waitFor(() => expect(document.activeElement).toBe(step(4)));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(names()[1]).toBe("Step 2, Send an email: Welcome, (her first name). Right away"));
  });

  it("copies and deletes; a question with steps on its sides asks first", async () => {
    renderSteps(WELCOME);
    await menu(3, "Make a copy");
    await waitFor(() => expect(names()[3]).toBe("Step 4, Wait: Wait 3 days"));
    await menu(4, "Delete");
    await waitFor(() => expect(steps()).toHaveLength(7));
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockReturnValueOnce(false);
    await menu(4, "Delete");
    await waitFor(() => expect(confirm).toHaveBeenCalledWith("Delete this question and the step inside it? Undo brings it back.", "Delete"));
    expect(steps()).toHaveLength(7);
    await menu(4, "Delete");
    await waitFor(() => expect(steps()).toHaveLength(5));
  });

  it("a side can stop there, and the steps after the question are then the other side's", async () => {
    renderSteps(WELCOME);
    await add("on the Yes side of step 4", "Stop here: she gets nothing more");
    const yes = () => screen.getByRole("region", { name: "Yes side of step 4" });
    await waitFor(() => expect(within(yes()).getByText("Nothing happens")).toBeTruthy());
    const no = screen.getByRole("region", { name: "No side of step 4" });
    expect([...no.querySelectorAll(".aut-step-open")].map((s) => s.getAttribute("aria-label")!.split(",")[0])).toEqual(["Step 5", "Step 6", "Step 7"]);
    expect(within(no).getByText("Then it ends")).toBeTruthy();
    expect(screen.getByText(/^This side stops here\./)).toBeTruthy();
  });
});

describe("the steps and the map", () => {
  it("are two views of the same draft", async () => {
    renderSteps(WELCOME);
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(document.querySelectorAll("[data-node]")).toHaveLength(7);
    expect(steps()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Steps" }));
    expect(steps()).toHaveLength(7);
  });

  it("an automation with a loose step opens on the map, says why, and stays there once it is joined", async () => {
    const loose: Graph = { nodes: WELCOME.nodes.slice(0, 2), edges: [] };
    renderSteps(loose);
    expect(screen.getByText(/^This one is shown on the map/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Steps" })).toBeNull();
    fireEvent.click(document.querySelector<HTMLElement>('[data-node="trigger"]')!);
    const { chooseValue } = await import("@/test/dom");
    chooseValue(screen.getByLabelText("Then go to"), "welcome");
    fireEvent.click(await screen.findByRole("button", { name: "Steps" }));
    expect(names()).toHaveLength(2);
  });
});
