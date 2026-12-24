// @vitest-environment jsdom
// The automation builder (/admin/automations/<id>) beyond its Steps view (story-view.test.tsx): on the map, adding, joining, moving and deleting steps with the keyboard and
// the inspector, the live problems, Save, undo and redo, the On switch, the unsaved guard, the People tab and a test send,
// and that every control can be named by a screen reader. Dragging needs a real layout and is left to the browser; every
// drag has a keyboard way that is tested here.
import { readFileSync } from "node:fs";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { Refusal } from "@/app/refusal";
import { emptyGraph, type Graph } from "./graph";
import { NODE_H } from "./edit";
import { TOUCH } from "./touch";
import type { Automation, AutomationRun, RunsPage } from "./types";

/** The automation server functions, answered per name by `server.answer` (a throw rejects), each call recorded. */
const server = vi.hoisted(() => ({ calls: [] as [string, unknown][], answer: {} as Record<string, (data: unknown) => unknown> }));
vi.mock("@/features/automations/fns", async (orig) => {
  const { serverAnswer } = await import("@/test/fake-fns");
  const names = Object.keys(await orig<object>());
  return Object.fromEntries(names.map((name) => [name, async (opts?: { data?: unknown }) => {
    server.calls.push([name, opts?.data]);
    await serverAnswer();
    const answer = server.answer[name];
    if (!answer) throw new Error(`No answer for ${name}`);
    return answer(opts?.data);
  }]));
});
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));
const confirm = vi.hoisted(() => vi.fn<(message: string, label: string) => boolean>());
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: (message: string, label: string) => Promise.resolve(confirm(message, label)) }));
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));

import AutomationWorkspace from "./AutomationWorkspace";
import { Route as BuilderRoute } from "@/routes/_authenticated/_admin/admin_.automations.$automationId";

const HOODS = { neighborhoods: [{ value: "astoria", label: "Astoria" }, { value: "sunnyside", label: "Sunnyside" }] };

/** Trigger → a finished welcome email: a graph with no problems. */
const READY: Graph = {
  nodes: [
    { id: "trigger", kind: "trigger", x: 80, y: 80, config: { trigger: "member.approved" } },
    { id: "email-1", kind: "email", x: 80, y: 260, config: { subject: "Welcome, {{first_name}}", body: "We’re glad you’re here." } },
  ],
  edges: [{ from: "trigger", port: "next", to: "email-1" }],
};

const automation = (over: Partial<Automation> = {}): Automation => ({
  id: "a1", name: "Welcome", status: "draft", trigger: "member.approved", active: 0, finished: 0, emails: 0, updatedAt: 0, graph: emptyGraph(), version: 1, problems: [], ...over,
});

const run = (over: Partial<AutomationRun> = {}): AutomationRun => ({
  id: "r1", member: "Rosa Diaz", memberId: "u1", status: "waiting", node: "email-1", says: "Welcome, (her first name)", dueAt: Date.UTC(2026, 11, 20, 15), startedAt: Date.UTC(2026, 11, 14, 15),
  steps: [{ node: "trigger", says: "A member is approved", outcome: "started", at: Date.UTC(2026, 11, 14, 15) }], ...over,
});

const onTab = vi.fn();
function renderBuilder(a: Automation = automation(), runs: RunsPage = { runs: [], total: 0 }, tab: "build" | "runs" | "settings" = "build", view: "map" | "steps" = "map") {
  server.answer.getAutomationFn = () => a;
  server.answer.automationOptionsFn = () => HOODS;
  server.answer.automationRunsFn = () => runs;
  const out = renderWithQueries(<AutomationWorkspace id={a.id} tab={tab} onTab={onTab} />, [
    [["admin", "automations", a.id], a], [["admin", "automation-options"], HOODS], [["admin", "automation-runs", a.id, 1], runs],
  ]);
  // Build opens on the steps; a graph no story can tell is on the map already.
  const toMap = view === "map" && tab === "build" && screen.queryByRole("button", { name: "Map" });
  if (toMap) fireEvent.click(toMap);
  return out;
}

beforeEach(() => { confirm.mockReturnValue(true); });
afterEach(() => { cleanup(); server.calls = []; server.answer = {}; navigate.mockReset(); confirm.mockReset(); guard.mockReset(); onTab.mockReset(); });

const cards = () => [...document.querySelectorAll<HTMLButtonElement>("[data-node]")];
/** The one step card whose name matches (problems are buttons named after their step too, so search the cards only). */
const card = (name: string | RegExp) => {
  const found = cards().filter((c) => (typeof name === "string" ? c.getAttribute("aria-label") === name : name.test(c.getAttribute("aria-label") ?? "")));
  if (found.length !== 1) throw new Error(`${found.length} cards named ${String(name)}: ${cards().map((c) => c.getAttribute("aria-label")).join(" | ")}`);
  return found[0]!;
};
const findCard = (name: string | RegExp) => waitFor(() => card(name));
const live = () => screen.getAllByRole("status").find((el) => el.getAttribute("aria-live") === "polite")!;
const problemsList = () => screen.queryByRole("list", { name: "Problems" });
const problemTexts = () => (problemsList() ? within(problemsList()!).getAllByRole("listitem").map((li) => li.textContent) : []);
const savedGraph = () => (server.calls.find(([name]) => name === "saveAutomationFn")?.[1] as { graph: Graph } | undefined)?.graph;

describe("the builder's canvas", () => {
  it("adds a step from the palette: a card named in reading order, focused, marked while it has problems, and announced", async () => {
    renderBuilder();
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual(["Trigger: A member is approved, step 1 of 1"]);
    fireEvent.click(screen.getByRole("button", { name: "Add Send an email" }));
    const added = await findCard("Send an email: No subject yet, step 2 of 2, needs attention");
    await waitFor(() => expect(document.activeElement).toBe(added));
    expect(added.getAttribute("aria-pressed")).toBe("true");
    expect(live().textContent).toContain("Send an email step added.");
    // Nothing was chosen, so it waits on its own until it is joined.
    expect(problemTexts()).toContain("Send an email: No subject yet (step 2): Nothing leads to this step. Join it to the others or remove it.");
  });

  it("with a step chosen, a new one goes after it and is joined from its open way out", async () => {
    renderBuilder();
    fireEvent.click(card(/^Trigger/));
    fireEvent.click(screen.getByRole("button", { name: "Add Wait" }));
    expect(await findCard("Wait: Wait 1 day, step 2 of 2")).toBeTruthy();
    expect(live().textContent).toContain("Wait step added after Trigger: A member is approved.");
    expect(screen.getByRole("region", { name: "Outline", hidden: true }).textContent).toContain("Step 1. Trigger: A member is approved. Then: go to step 2, Wait: Wait 1 day.");
  });

  it("joins steps through the inspector's “Then go to”, listing only the steps an arrow may lead to", async () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Add Send an email" }));
    await findCard(/^Send an email/);
    fireEvent.click(card(/^Trigger/));
    const goTo = screen.getByLabelText("Then go to");
    expect(selectOptions(goTo).map((o) => o.textContent)).toEqual(["Nothing: the run ends here", "step 2, Send an email: No subject yet"]);
    chooseValue(goTo, "email-1");
    await waitFor(() => expect(live().textContent).toContain("Joined Trigger: A member is approved to Send an email: No subject yet."));
    expect(problemTexts().some((t) => t?.includes("Nothing leads to this step"))).toBe(false);
    // The email may lead nowhere back: neither to the trigger nor to itself.
    fireEvent.click(card(/^Send an email/));
    expect(selectOptions(screen.getByLabelText("Then go to")).map((o) => o.textContent)).toEqual(["Nothing: the run ends here"]);
    // And the arrow can be taken away again.
    fireEvent.click(card(/^Trigger/));
    chooseValue(screen.getByLabelText("Then go to"), "");
    await waitFor(() => expect(live().textContent).toContain("Removed the arrow from Trigger: A member is approved. The run ends there."));
  });

  it("moves the focused card with the arrow keys (Shift for bigger steps), and a run of moves undoes as one", async () => {
    renderBuilder();
    const trigger = card(/^Trigger/);
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    fireEvent.keyDown(trigger, { key: "ArrowRight" });
    fireEvent.keyDown(trigger, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect([trigger.style.getPropertyValue("--x"), trigger.style.getPropertyValue("--y")]).toEqual(["96px", "120px"]));
    fireEvent.keyDown(trigger, { key: "ArrowLeft" });
    fireEvent.keyDown(trigger, { key: "ArrowUp" });
    await waitFor(() => expect(trigger.style.getPropertyValue("--x")).toBe("88px"));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect([trigger.style.getPropertyValue("--x"), trigger.style.getPropertyValue("--y")]).toEqual(["80px", "80px"]));
    expect((screen.getByRole("button", { name: "Undo" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("Delete removes the focused step with its arrows and lands on the step before; the trigger stays", async () => {
    renderBuilder(automation({ graph: READY }));
    const email = card(/^Send an email: Welcome/);
    email.focus();
    fireEvent.keyDown(email, { key: "Delete" });
    await waitFor(() => expect(cards().some((c) => c.getAttribute("aria-label")!.startsWith("Send an email"))).toBe(false));
    expect(live().textContent).toContain("Send an email step removed.");
    const trigger = card(/^Trigger/);
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.keyDown(trigger, { key: "Backspace" });
    await waitFor(() => expect(live().textContent).toContain("The trigger can’t be removed"));
    expect(cards()).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Delete step" })).toBeNull();
  });

  it("the inspector's Delete step removes the chosen step", async () => {
    renderBuilder(automation({ graph: READY }));
    fireEvent.click(card(/^Send an email: Welcome/));
    fireEvent.click(screen.getByRole("button", { name: "Delete step" }));
    await waitFor(() => expect(cards()).toHaveLength(1));
  });

  it("undoes and redoes with the buttons and with Ctrl+Z / Ctrl+Shift+Z, but leaves a field's own undo alone", async () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Add Wait" }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(cards()).toHaveLength(1));
    expect(live().textContent).toContain("Undone.");
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    await waitFor(() => expect(cards()).toHaveLength(2));
    const trigger = card(/^Trigger/);
    fireEvent.keyDown(trigger, { key: "z", ctrlKey: true });
    await waitFor(() => expect(cards()).toHaveLength(1));
    fireEvent.keyDown(trigger, { key: "Z", ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(cards()).toHaveLength(2));
    // In a field, Ctrl+Z is the field's.
    fireEvent.click(card(/^Wait/));
    fireEvent.keyDown(screen.getByLabelText("Wait for"), { key: "z", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 20)); // proves the canvas did not undo
    expect(cards()).toHaveLength(2);
  });

  it("lists problems live as she edits, and choosing one takes her to its step", async () => {
    renderBuilder();
    expect(problemTexts()).toEqual(["Add at least one email."]);
    fireEvent.click(card(/^Trigger/));
    fireEvent.click(screen.getByRole("button", { name: "Add Send an email" }));
    await waitFor(() => expect(problemTexts()).toEqual([
      "Send an email: No subject yet (step 2): This email needs a subject.",
      "Send an email: No subject yet (step 2): This email needs its words.",
    ]));
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hello {{nickname}}" } });
    await waitFor(() => expect(problemTexts()).toContain("Send an email: Hello {{nickname}} (step 2): This email uses a tag that doesn’t exist: {{nickname}}."));
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Hello {{first_name}}" } });
    fireEvent.change(screen.getByLabelText("Words"), { target: { value: "Welcome in." } });
    await waitFor(() => expect(screen.getByRole("heading", { name: "No problems" })).toBeTruthy());
    // A wait too long, chosen from the list.
    fireEvent.click(screen.getByRole("button", { name: "Add Wait" }));
    await findCard(/^Wait: Wait 1 day/);
    fireEvent.change(screen.getByLabelText("Wait for"), { target: { value: "91" } });
    const problem = await screen.findByRole("button", { name: "Wait: Wait 91 days (step 3): A wait is between 1 minute and 90 days." });
    fireEvent.click(card(/^Trigger/));
    fireEvent.click(problem);
    await waitFor(() => expect(document.activeElement).toBe(card(/^Wait: Wait 91 days/)));
    expect(screen.getByRole("heading", { level: 2, name: "Wait" })).toBeTruthy();
  });

  it("a condition asks by field, with a number or a neighborhood as its field wants", async () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Add Yes or no" }));
    await findCard(/^Yes or no: She has a portrait/);
    fireEvent.click(screen.getByRole("radio", { name: "Does she live in a certain neighborhood?" }));
    await waitFor(() => expect(problemTexts()).toContain("Yes or no: Her neighborhood is … (step 2): Choose a neighborhood."));
    chooseValue(screen.getByLabelText("Neighborhood"), "sunnyside");
    expect(await findCard(/^Yes or no: Her neighborhood is Sunnyside/)).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Has she been a member for a while?" }));
    fireEvent.change(await screen.findByLabelText("Days"), { target: { value: "30" } });
    expect(await findCard(/^Yes or no: She has been a member for at least 30 days/)).toBeTruthy();
    // Two ways out, each with its own "then go to".
    expect(screen.getByLabelText("Yes: then go to")).toBeTruthy();
    expect(screen.getByLabelText("No: then go to")).toBeTruthy();
  });

  it("merge tags go in where the cursor was", async () => {
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Add Send an email" }));
    await findCard(/^Send an email/);
    const words = screen.getByLabelText("Words") as HTMLTextAreaElement;
    fireEvent.change(words, { target: { value: "Hello , welcome." } });
    words.focus();
    words.setSelectionRange(6, 6);
    fireEvent.click(screen.getByRole("button", { name: "Insert her first name" }));
    await waitFor(() => expect(words.value).toBe("Hello {{first_name}}, welcome."));
  });
});

describe("saving", () => {
  it("Save sends the name and the graph exactly as drawn, and the guard holds only while something is unsaved", async () => {
    let saved: Automation | null = null;
    server.answer.saveAutomationFn = (data) => {
      const { version, ...rest } = data as { name: string; graph: Graph; version: number };
      return (saved = { ...automation(), ...rest, version: version + 1 });
    };
    server.answer.listAutomationsFn = () => [];
    renderBuilder();
    expect(guard).toHaveBeenLastCalledWith(false, "this automation");
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.click(card(/^Trigger/));
    fireEvent.click(screen.getByRole("button", { name: "Add Send an email" }));
    fireEvent.change(await screen.findByLabelText("Subject"), { target: { value: "Welcome" } });
    fireEvent.change(screen.getByLabelText("Words"), { target: { value: "Glad you’re here.\nYour account: {{account_link}}" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Name", hidden: true }), { target: { value: "Welcome series " } });
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(true, "this automation"));
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
    fireEvent.click(save);
    expect(await screen.findByText("All changes saved.")).toBeTruthy();
    const graph = savedGraph()!;
    expect(server.calls.find(([n]) => n === "saveAutomationFn")![1]).toEqual({ id: "a1", name: "Welcome series", graph, version: 1, was: "draft" });
    expect(graph.edges).toEqual([{ from: "trigger", port: "next", to: "email-1" }]);
    expect(graph.nodes[1]).toMatchObject({ id: "email-1", kind: "email", config: { subject: "Welcome", body: "Glad you’re here.\nYour account: {{account_link}}" } });
    expect(graph.nodes[0]).toEqual({ id: "trigger", kind: "trigger", x: 80, y: 80, config: { trigger: "member.approved" } });
    expect(saved).not.toBeNull();
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(false, "this automation"));
    expect(save.disabled).toBe(true);
  });

  it("a refused save is shown, and the draft stays unsaved", async () => {
    server.answer.saveAutomationFn = () => { throw new Refusal("That graph can’t be saved.", 400, "INVALID"); };
    renderBuilder();
    fireEvent.click(screen.getByRole("button", { name: "Add Wait" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That graph can’t be saved.");
    expect(guard).toHaveBeenLastCalledWith(true, "this automation");
  });

  it("a live automation can't be saved into problems: Save waits and says to fix them or switch it off first", async () => {
    renderBuilder(automation({ graph: READY, status: "on" }));
    fireEvent.click(card(/^Send an email/));
    fireEvent.change(await screen.findByLabelText("Subject"), { target: { value: "" } });
    const save = screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;
    const why = "It’s on, so it can’t be saved while something is missing. Finish it, or switch it off first.";
    await waitFor(() => expect(save.disabled).toBe(true));
    expect(screen.getByText(why)).toBeTruthy();
    expect(document.getElementById(save.getAttribute("aria-describedby")!)!.textContent).toBe(why);
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Welcome back" } });
    await waitFor(() => expect(save.disabled).toBe(false));
    // On a live automation the bar says what a save does to the runs already in it.
    expect(screen.getByText("You have unsaved changes. It’s on: members already part-way through keep the version they started on; only members who start after you save get the new one.")).toBeTruthy();
  });

  it("an edit made while a save is on its way is kept, and stays unsaved", async () => {
    let answer: ((a: Automation) => void) | undefined;
    server.answer.saveAutomationFn = () => new Promise<Automation>((resolve) => { answer = resolve; });
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY }));
    fireEvent.click(card(/^Send an email/));
    const subject = await screen.findByLabelText("Subject");
    fireEvent.change(subject, { target: { value: "Sent subject" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(answer).toBeDefined());
    const sent = server.calls.find(([n]) => n === "saveAutomationFn")![1] as { name: string; graph: Graph };
    fireEvent.change(subject, { target: { value: "Typed while saving" } });
    answer!({ ...automation(), name: sent.name, graph: sent.graph });
    await waitFor(() => expect(live().textContent).toMatch(/^Saved\./));
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Typed while saving");
    expect(screen.getByText("You have unsaved changes.")).toBeTruthy();
    expect(guard).toHaveBeenLastCalledWith(true, "this automation");
  });

  it("each save names the version its draft was written over, and a save that lands moves it on", async () => {
    server.answer.saveAutomationFn = (data) => {
      const { version, ...rest } = data as { name: string; graph: Graph; version: number };
      return { ...automation(), ...rest, version: version + 1 };
    };
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY, version: 4 }));
    fireEvent.click(card(/^Send an email/));
    fireEvent.change(await screen.findByLabelText("Subject"), { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("All changes saved.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Second" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.calls.filter(([n]) => n === "saveAutomationFn")).toHaveLength(2));
    expect(server.calls.filter(([n]) => n === "saveAutomationFn").map(([, d]) => (d as { version: number }).version)).toEqual([4, 5]);
  });

  it("a save another save beat is refused in the server's words, and her draft stays as she left it, unsaved", async () => {
    const words = "Someone saved this automation since you opened it, so your changes weren’t saved over theirs. Copy anything you want to keep, then reload the page to see the saved version.";
    server.answer.saveAutomationFn = () => { throw new Refusal(words, 409, "AUTOMATION_CHANGED"); };
    renderBuilder(automation({ graph: READY }));
    fireEvent.click(card(/^Send an email/));
    fireEvent.change(await screen.findByLabelText("Subject"), { target: { value: "Mine" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe(words);
    expect((screen.getByLabelText("Subject") as HTMLInputElement).value).toBe("Mine");
    expect(guard).toHaveBeenLastCalledWith(true, "this automation");
  });

  it("the server's HAS_PROBLEMS refusal is shown in its own words", async () => {
    const words = "This automation has steps to fix first; the builder marks each one. Nothing was switched on or saved.";
    server.answer.saveAutomationFn = () => { throw new Refusal(words, 409, "HAS_PROBLEMS"); };
    renderBuilder(automation({ graph: READY, status: "on" }));
    fireEvent.click(card(/^Send an email/));
    fireEvent.change(await screen.findByLabelText("Subject"), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toBe(words);
  });
});

describe("switching on", () => {
  const onSwitch = () => screen.getByRole("switch", { name: /^Send these emails/ });
  const disabled = (el: HTMLElement) => el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true" || el.hasAttribute("data-disabled");

  it("is disabled, with the reason, until nothing is left to do, and says what is left", () => {
    renderBuilder(automation(), undefined, "build", "steps");
    expect(disabled(onSwitch())).toBe(true);
    expect(onSwitch().closest("label")!.textContent).toContain("You can switch it on when the one thing left to do is done.");
    expect(within(screen.getByRole("list", { name: "Left to do" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Add at least one email."]);
    cleanup();
    renderBuilder(automation({ graph: READY }), undefined, "build", "steps");
    expect(disabled(onSwitch())).toBe(false);
    expect(screen.queryByRole("list", { name: "Left to do" })).toBeNull();
  });

  it("with unsaved changes it saves first, says so, and switches on only what was saved", async () => {
    const saved = automation({ graph: READY, name: "Renamed", version: 2 });
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY }), undefined, "settings");
    server.answer.saveAutomationFn = () => { server.answer.getAutomationFn = () => saved; return saved; };
    server.answer.setAutomationStatusFn = () => { server.answer.getAutomationFn = () => ({ ...saved, status: "on" }); return { ...saved, status: "on" }; };
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Renamed" } });
    fireEvent.click(onSwitch());
    await waitFor(() => expect(server.calls.some(([n]) => n === "setAutomationStatusFn")).toBe(true));
    expect(confirm).toHaveBeenCalledWith("Switch on “Renamed”? Your changes are saved first. Each member approved from now on will get these emails. Members approved before now won’t.", "Save and switch on");
    expect(server.calls.map(([n]) => n).filter((n) => /^(save|set)/.test(n))).toEqual(["saveAutomationFn", "setAutomationStatusFn"]);
    // It names the version it saved, so a save by someone else in between can't be the one switched on.
    expect(server.calls.find(([n]) => n === "setAutomationStatusFn")![1]).toEqual({ id: "a1", on: true, version: 2 });
    await waitFor(() => expect(onSwitch().getAttribute("aria-checked")).toBe("true"));
  });

  it("a save that is refused on the way switches nothing on", async () => {
    server.answer.saveAutomationFn = () => { throw new Refusal("That can’t be saved.", 400, "INVALID"); };
    renderBuilder(automation({ graph: READY }), undefined, "settings");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Renamed" } });
    fireEvent.click(onSwitch());
    expect((await screen.findByRole("alert")).textContent).toBe("That can’t be saved.");
    await new Promise((r) => setTimeout(r, 20)); // proves nothing went out after the refusal
    expect(server.calls.some(([n]) => n === "setAutomationStatusFn")).toBe(false);
    expect(onSwitch().getAttribute("aria-checked")).toBe("false");
  });

  it("asks in plain words what will happen, then switches on", async () => {
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY }), undefined, "settings");
    server.answer.setAutomationStatusFn = () => {
      server.answer.getAutomationFn = () => automation({ graph: READY, status: "on" });
      return automation({ graph: READY, status: "on" });
    };
    fireEvent.click(onSwitch());
    await waitFor(() => expect(screen.getAllByText("Emails go out on their own. Switch it off to pause everyone.").length).toBeGreaterThan(0));
    expect(confirm).toHaveBeenCalledWith("Switch on “Welcome”? Each member approved from now on will get these emails. Members approved before now won’t.", "Switch on");
    expect(server.calls.find(([n]) => n === "setAutomationStatusFn")![1]).toEqual({ id: "a1", on: true, version: 1 });
  });

  it("names who the saved trigger reaches, and that waiting runs pick up where they stopped when it comes back on", async () => {
    confirm.mockReturnValue(false);
    const going: Graph = { ...READY, nodes: [{ ...READY.nodes[0]!, config: { trigger: "event.going" } } as Graph["nodes"][number], READY.nodes[1]!] };
    renderBuilder(automation({ graph: going, trigger: "event.going", status: "off", active: 3 }), undefined, "settings");
    fireEvent.click(onSwitch());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0]![0]).toBe("Switch on “Welcome”? Each member who answers Going to an event from now on will get these emails. Answers given before now don’t count. The 3 members already part-way through pick up where they stopped; any wait they were on is moved on by the time it was off.");
    cleanup();
    confirm.mockClear();
    const manual: Graph = { ...READY, nodes: [{ ...READY.nodes[0]!, config: { trigger: "manual" } } as Graph["nodes"][number], READY.nodes[1]!] };
    renderBuilder(automation({ graph: manual, trigger: "manual" }), undefined, "settings");
    fireEvent.click(onSwitch());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(confirm.mock.calls[0]![0]).toBe("Switch on “Welcome”? Only the members you add on the People tab will get these emails. Nobody gets them until you add her.");
  });

  it("Cancel switches nothing on", async () => {
    confirm.mockReturnValue(false);
    renderBuilder(automation({ graph: READY }), undefined, "settings");
    fireEvent.click(onSwitch());
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20)); // proves nothing went out after Cancel
    expect(server.calls.some(([n]) => n === "setAutomationStatusFn")).toBe(false);
  });

  it("shows the server's 409, never swallows it", async () => {
    server.answer.setAutomationStatusFn = () => { throw new Refusal("This automation has steps to fix first; the builder marks each one. Nothing was switched on or saved.", 409, "CONFLICT"); };
    renderBuilder(automation({ graph: READY }), undefined, "settings");
    fireEvent.click(onSwitch());
    expect((await screen.findByRole("alert")).textContent).toBe("This automation has steps to fix first; the builder marks each one. Nothing was switched on or saved.");
  });
});

describe("the People tab", () => {
  it("says a switched off automation's people are paused, not when they move on", () => {
    renderBuilder(automation({ graph: READY, status: "off", active: 1 }), { runs: [run()], total: 1 }, "runs");
    const rosa = within(screen.getByRole("list", { name: "Who’s in it" })).getAllByRole("listitem")[0]!;
    expect(rosa.textContent).toContain("Paused until this is switched on");
    expect(rosa.textContent).not.toContain("Moves on");
  });

  it("lists each run with where she is, when she moves on and her steps, and stops a waiting one after asking", async () => {
    const page: RunsPage = { runs: [run(), run({ id: "r2", member: "Lu Smith", status: "done", node: null, dueAt: null, steps: [] })], total: 2 };
    let stopped = false;
    server.answer.stopRunFn = () => { stopped = true; return { id: "r1" }; };
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY, status: "on", active: 1 }), page, "runs");
    const runs = screen.getByRole("list", { name: "Who’s in it" });
    const rosa = within(runs).getAllByRole("listitem")[0]!;
    expect(rosa.textContent).toContain("Rosa Diaz");
    expect(rosa.textContent).toContain("At “Welcome, (her first name)”");
    expect(rosa.textContent).toContain("Moves on Dec 20, 10:00 AM");
    expect(within(rosa).getByRole("list", { name: "Rosa Diaz’s steps" }).textContent).toContain("Started: A member is approved");
    expect(within(runs).queryByRole("button", { name: "Stop the emails for Lu Smith" })).toBeNull();
    server.answer.automationRunsFn = () => (stopped ? { runs: [run({ status: "stopped" }), page.runs[1]], total: 2 } : page);
    fireEvent.click(within(rosa).getByRole("button", { name: "Stop the emails for Rosa Diaz" }));
    await waitFor(() => expect(within(screen.getByRole("list", { name: "Who’s in it" })).getAllByRole("listitem")[0]!.textContent).toContain("Stopped"));
    expect(confirm.mock.calls[0]![0]).toBe("Stop these emails for Rosa Diaz? She gets none of the ones still ahead of her. This can’t be undone.");
    expect(server.calls.find(([n]) => n === "stopRunFn")![1]).toEqual({ runId: "r1" });
  });

  it("a Stop refused because the run has finished reads the list again", async () => {
    const page: RunsPage = { runs: [run()], total: 1 };
    let asked = false;
    server.answer.stopRunFn = () => { asked = true; throw new Error("That run has already finished."); };
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ graph: READY, status: "on", active: 1 }), page, "runs");
    server.answer.automationRunsFn = () => (asked ? { runs: [run({ status: "done", node: null, dueAt: null })], total: 1 } : page);
    fireEvent.click(screen.getByRole("button", { name: "Stop the emails for Rosa Diaz" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop the emails for Rosa Diaz" })).toBeNull());
  });

  it("names every step outcome the engine writes, stopped and failed included", async () => {
    const at = Date.UTC(2026, 11, 14, 15);
    const steps = (["started", "sent", "skipped", "waited", "yes", "no", "stopped", "failed"] as const).map((outcome) => ({ node: "email-1", says: "Welcome, (her first name)", outcome, at }));
    renderBuilder(automation({ graph: READY, status: "on" }), { runs: [run({ status: "failed", node: null, dueAt: null, steps })], total: 1 }, "runs");
    const items = within(screen.getByRole("list", { name: "Rosa Diaz’s steps" })).getAllByRole("listitem").map((li) => li.textContent!.replace(/^.*?(AM|PM)/, ""));
    expect(items).toEqual([
      "Started", "Email sent", "Not sent (her emails are off)", "Waited", "Answered yes", "Answered no", "Stopped", "Couldn’t run",
    ].map((w) => `${w}: Welcome, (her first name)`));
  });

  it("tells a run in the words of the version it started on, not of a new step with the same id", async () => {
    const old = run({ says: "Welcome to spring", steps: [
      { node: "email-1", says: "Welcome to spring", outcome: "sent", at: Date.UTC(2026, 11, 14, 15) }, { node: "wait-9", says: null, outcome: "waited", at: Date.UTC(2026, 11, 14, 16) }] });
    renderBuilder(automation({ graph: READY, status: "on", version: 2 }), { runs: [old], total: 1 }, "runs");
    const row = within(screen.getByRole("list", { name: "Who’s in it" })).getAllByRole("listitem")[0]!;
    expect(row.textContent).toContain("At “Welcome to spring”");
    expect(row.textContent).toContain("Email sent: Welcome to spring");
    expect(row.textContent).toContain("Waited: a step since changed");
    expect(row.textContent).not.toContain("her first name");
  });

  it("pages through runs 25 at a time", async () => {
    renderBuilder(automation({ graph: READY, status: "on" }), { runs: [run()], total: 30 }, "runs");
    server.answer.automationRunsFn = (data) => ((data as { page: number }).page === 2 ? { runs: [run({ id: "r9", member: "Page Two" })], total: 30 } : { runs: [run()], total: 30 });
    expect(screen.getByRole("navigation", { name: "Pages of members" }).textContent).toContain("Page 1 of 2");
    fireEvent.click(screen.getByRole("button", { name: "Older" }));
    expect(await screen.findByText("Page Two")).toBeTruthy();
    expect(server.calls.find(([n]) => n === "automationRunsFn")![1]).toEqual({ id: "a1", page: 2 });
  });

  it("a manual automation that is on adds members found by name", async () => {
    server.answer.memberChoicesFn = () => [{ id: "u1", name: "Rosa Diaz" }, { id: "u2", name: "Rosa Park" }];
    server.answer.enrollMembersFn = () => ({ started: 2 });
    server.answer.listAutomationsFn = () => [];
    const manual = automation({ trigger: "manual", status: "on", graph: { ...READY, nodes: [{ ...READY.nodes[0]!, config: { trigger: "manual" } } as Graph["nodes"][number], READY.nodes[1]!] } });
    renderBuilder(manual, undefined, "runs");
    const panel = screen.getByRole("region", { name: "Add members" });
    fireEvent.change(within(panel).getByLabelText("Name"), { target: { value: "rosa" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Search" }));
    fireEvent.click(await within(panel).findByRole("checkbox", { name: "Rosa Diaz" }));
    fireEvent.click(within(panel).getByRole("checkbox", { name: "Rosa Park" }));
    fireEvent.click(within(panel).getByRole("button", { name: "Add 2 members" }));
    expect(await within(panel).findByText("Started 2 members.")).toBeTruthy();
    expect(confirm).toHaveBeenCalledWith("Add 2 members to “Welcome”? They start at step 1 now, and their first emails can go out right away.", "Add 2 members");
    expect(server.calls.find(([n]) => n === "memberChoicesFn")![1]).toEqual({ q: "rosa" });
    expect(server.calls.find(([n]) => n === "enrollMembersFn")![1]).toEqual({ id: "a1", memberIds: ["u1", "u2"] });
  });

  it("adds nobody when the admin cancels, and holds the choice at 50 with a plain sentence", async () => {
    confirm.mockReturnValue(false);
    server.answer.memberChoicesFn = () => Array.from({ length: 51 }, (_, i) => ({ id: `u${i}`, name: `Member ${i}` }));
    const manual = automation({ trigger: "manual", status: "on", graph: { ...READY, nodes: [{ ...READY.nodes[0]!, config: { trigger: "manual" } } as Graph["nodes"][number], READY.nodes[1]!] } });
    renderBuilder(manual, undefined, "runs");
    const panel = screen.getByRole("region", { name: "Add members" });
    fireEvent.change(within(panel).getByLabelText("Name"), { target: { value: "member" } });
    fireEvent.click(within(panel).getByRole("button", { name: "Search" }));
    await within(panel).findByRole("checkbox", { name: "Member 0" });
    // Found once and clicked in order (a role query per click over 51 boxes is slow enough to time out under load).
    const boxes = [...panel.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes.map((b) => b.closest("label")!.textContent)).toEqual(Array.from({ length: 51 }, (_, i) => `Member ${i}`));
    for (const box of boxes.slice(0, 50)) fireEvent.click(box);
    const last = boxes[50]!;
    expect(last.disabled).toBe(true);
    expect(within(panel).getByText("You can add at most 50 members at a time. Add these, then search for more.")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("button", { name: "Add 50 members" }));
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20)); // proves nothing went out after Cancel
    expect(server.calls.some(([n]) => n === "enrollMembersFn")).toBe(false);
  });

  it("a manual automation that is off says to switch it on first", () => {
    renderBuilder(automation({ trigger: "manual" }), undefined, "runs");
    expect(screen.queryByRole("region", { name: "Add members" })).toBeNull();
    expect(screen.getByText(/Switch it on at the top to add them/)).toBeTruthy();
  });
});

describe("sending a test", () => {
  it("sends the email as drawn, saved or not, to the admin", async () => {
    server.answer.sendTestEmailFn = () => ({ sent: true });
    renderBuilder(automation({ graph: READY }));
    fireEvent.click(card(/^Send an email/));
    fireEvent.change(screen.getByLabelText("Subject"), { target: { value: "Unsaved subject" } });
    fireEvent.click(screen.getByRole("button", { name: "Send me a test" }));
    expect(await screen.findByText("Sent to your own address, with your details in the tags.")).toBeTruthy();
    expect(server.calls.find(([n]) => n === "sendTestEmailFn")![1]).toEqual({ subject: "Unsaved subject", body: "We’re glad you’re here." });
  });

  it("can't send without a subject and words, and a refusal is shown", async () => {
    server.answer.sendTestEmailFn = () => { throw new Refusal("Too many test emails. Try again in a few minutes.", 429, "TOO_MANY"); };
    renderBuilder(automation({ graph: READY }));
    fireEvent.click(card(/^Send an email/));
    const words = screen.getByLabelText("Words");
    fireEvent.change(words, { target: { value: "" } });
    const send = screen.getByRole("button", { name: "Send me a test" }) as HTMLButtonElement;
    await waitFor(() => expect(send.disabled).toBe(true));
    fireEvent.change(words, { target: { value: "Back." } });
    await waitFor(() => expect(send.disabled).toBe(false));
    fireEvent.click(send);
    expect((await screen.findByRole("alert")).textContent).toBe("Too many test emails. Try again in a few minutes.");
  });
});

describe("settings", () => {
  it("Delete asks naming the active runs, then leaves for the list without the unsaved question", async () => {
    server.answer.deleteAutomationFn = () => ({ id: "a1" });
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation({ active: 3 }), undefined, "settings");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Changed" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete automation" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/admin/$section", params: { section: "automations" } }));
    expect(confirm.mock.calls[0]![0]).toBe("Delete “Welcome” for good? The 3 members part-way through stop, and emails not yet sent won’t go. Its history goes with it.");
    expect(guard).toHaveBeenLastCalledWith(false, "this automation");
  });

  it("Duplicate opens the copy's builder", async () => {
    server.answer.duplicateAutomationFn = () => ({ id: "a2" });
    server.answer.listAutomationsFn = () => [];
    renderBuilder(automation(), undefined, "settings");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/admin/automations/$automationId", params: { automationId: "a2" } }));
  });

  it("Duplicate with unsaved changes saves them first, and copies nothing when she backs out", async () => {
    server.answer.duplicateAutomationFn = () => ({ id: "a2" });
    server.answer.listAutomationsFn = () => [];
    server.answer.saveAutomationFn = () => automation({ name: "Changed", version: 2 });
    renderBuilder(automation(), undefined, "settings");
    fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "Changed" } });
    confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith("Duplicate “Changed”? Your changes are saved first.", "Save and duplicate"));
    expect(server.calls.some(([n]) => n === "duplicateAutomationFn")).toBe(false);
    confirm.mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/admin/automations/$automationId", params: { automationId: "a2" } }));
    const names = server.calls.map(([n]) => n);
    expect(names.indexOf("saveAutomationFn")).toBeGreaterThan(-1);
    expect(names.indexOf("saveAutomationFn")).toBeLessThan(names.indexOf("duplicateAutomationFn"));
  });

  it("a deleted or unknown automation is “not found”", async () => {
    server.answer.getAutomationFn = () => { throw new Refusal("Not found.", 404, "NOT_FOUND"); };
    server.answer.automationOptionsFn = () => HOODS;
    renderWithQueries(<AutomationWorkspace id="gone" tab="build" onTab={onTab} />);
    expect(await screen.findByRole("heading", { name: "Automation not found" })).toBeTruthy();
  });
});

describe("access", () => {
  /** Every visible control (buttons, fields, selects, switches, tabs, links) has a name a screen reader can say. */
  const ROLES = ["button", "textbox", "spinbutton", "combobox", "listbox", "checkbox", "switch", "tab", "link"] as const;
  const unnamed = () => ROLES.flatMap((role) => screen.queryAllByRole(role, { name: (n) => !n.trim() }).map((el) => `${role}: ${el.outerHTML.slice(0, 120)}`));

  it("every card, port-free control, arrow and field on every tab has an accessible name", async () => {
    const graph: Graph = {
      nodes: [...READY.nodes, { id: "wait-1", kind: "wait", x: 80, y: 440, config: { amount: 2, unit: "days" } }, { id: "condition-1", kind: "condition", x: 80, y: 620, config: { field: "has_photo", value: "" } }],
      edges: [...READY.edges, { from: "email-1", port: "next", to: "wait-1" }, { from: "wait-1", port: "next", to: "condition-1" }],
    };
    renderBuilder(automation({ graph }), { runs: [run()], total: 1 });
    expect(cards().map((c) => c.getAttribute("aria-label"))).toEqual([
      "Trigger: A member is approved, step 1 of 4",
      "Send an email: Welcome, {{first_name}}, step 2 of 4",
      "Wait: Wait 2 days, step 3 of 4",
      "Yes or no: She has a portrait, step 4 of 4",
    ]);
    // The ways out are drawn for the pointer and hidden from screen readers, whose way is "Then go to".
    for (const port of document.querySelectorAll("[data-port]")) expect(port.getAttribute("aria-hidden")).toBe("true");
    expect([...document.querySelectorAll("[data-wire]")].map((w) => w.getAttribute("aria-label"))).toEqual([
      "Arrow from Trigger: A member is approved to Send an email: Welcome, {{first_name}}",
      "Arrow from Send an email: Welcome, {{first_name}} to Wait: Wait 2 days",
      "Arrow from Wait: Wait 2 days to Yes or no: She has a portrait",
    ]);
    for (const c of cards()) {
      fireEvent.click(c);
      expect(unnamed(), c.getAttribute("aria-label")!).toEqual([]);
    }
    for (const tab of ["People", "Settings"]) {
      fireEvent.click(screen.getByRole("tab", { name: tab }));
      await waitFor(() => expect(screen.getByRole("tab", { name: tab }).getAttribute("aria-selected")).toBe("true"));
      expect(unnamed(), tab).toEqual([]);
    }
    expect(onTab).toHaveBeenLastCalledWith("settings");
  });

  it("the outline reads the whole flow in order, and the toolbar's Outline shows it", async () => {
    renderBuilder(automation({ graph: READY }));
    const outline = screen.getByRole("region", { name: "Outline", hidden: true });
    expect(within(outline).getAllByRole("listitem", { hidden: true }).map((li) => li.textContent)).toEqual([
      "Step 1. Trigger: A member is approved. Then: go to step 2, Send an email: Welcome, {{first_name}}.",
      "Step 2. Send an email: Welcome, {{first_name}}. Then: the run ends here.",
    ]);
    expect(outline.className).toContain("sr-only");
    fireEvent.click(screen.getByRole("button", { name: "Outline" }));
    await waitFor(() => expect(outline.className).not.toContain("sr-only"));
  });
});

describe("on a phone", () => {
  const css = readFileSync(`${process.cwd()}/src/app/twc-automations.css`, "utf8");
  /** A pointer event with its kind and id, which jsdom's may leave out. */
  class Pointer extends MouseEvent {
    pointerId: number; pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; this.pointerType = init.pointerType ?? ""; }
  }
  beforeEach(() => { vi.stubGlobal("matchMedia", (media: string) => ({ matches: media === TOUCH || media.includes("40rem"), media, addEventListener() {}, removeEventListener() {} })); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("the stylesheet draws a finger's canvas for the same screens the code does", () => {
    expect(css).toContain(`@media ${TOUCH} {`);
  });

  it("the line above the canvas says what is chosen, with its one action: Edit step goes to its settings, and they lead back", async () => {
    renderBuilder(automation({ graph: READY }));
    expect(screen.getByText("2 of 40 steps. Tap one to change it.")).toBeTruthy();
    fireEvent.click(card(/^Send an email/));
    expect(screen.getByText("Step 2: Send an email")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Edit step" }));
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Send an email" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the map" }));
    await waitFor(() => expect(document.activeElement).toBe(card(/^Send an email/)));
    fireEvent.click(screen.getByRole("button", { name: /^Arrow from Trigger/ }));
    expect(screen.getByText("Arrow from step 1 to step 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Remove arrow/ }));
    await waitFor(() => expect(screen.queryByRole("button", { name: /^Arrow from/ })).toBeNull());
  });

  it("a finger on a card that isn't chosen never moves it; the chosen one follows the finger at the canvas's zoom", async () => {
    renderBuilder(automation({ graph: READY }));
    const trigger = card(/^Trigger/);
    const at = () => [trigger.style.getPropertyValue("--x"), trigger.style.getPropertyValue("--y")];
    const drag = () => {
      for (const [type, clientX] of [["pointerdown", 100], ["pointermove", 164], ["pointerup", 164]] as const) {
        fireEvent(trigger, new Pointer(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "touch", clientX, clientY: 100 }));
      }
    };
    const was = at();
    drag();
    expect(at()).toEqual(was);
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(live().textContent).toContain("Zoom 80%.");
    drag();
    await waitFor(() => expect(at()).toEqual([`${parseFloat(was[0]!) + 80}px`, was[1]]));
  });

  const touchOn = (el: Element, ...steps: [type: string, clientX: number, clientY: number][]) => {
    for (const [type, clientX, clientY] of steps) fireEvent(el, new Pointer(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, pointerType: "touch", clientX, clientY }));
  };

  /** The trigger's way out, with the canvas at its corner, so a pointer's place is the canvas's own. */
  const dotOfTrigger = () => {
    const viewport = card(/^Trigger/).closest(".aut-viewport")!;
    viewport.scrollLeft = viewport.scrollTop = 0;
    return card(/^Trigger/).parentElement!.querySelector(".aut-port--out")!;
  };

  it("a tap on a dot joins nothing, however near another card is; a drag from it does", async () => {
    const loose: Graph = { ...READY, edges: [] };
    renderBuilder(automation({ graph: loose }));
    const dot = dotOfTrigger();
    const email = loose.nodes[1]!;
    const [x, y] = [email.x + 120, email.y - 10];
    touchOn(dot, ["pointerdown", x, y], ["pointermove", x + 2, y], ["pointerup", x + 2, y]);
    expect(screen.queryByRole("button", { name: /^Arrow from/ })).toBeNull();
    touchOn(dot, ["pointerdown", x, y - 60], ["pointermove", x, y], ["pointerup", x, y]);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Arrow from Trigger/ })).toBeTruthy());
  });

  it("an arrow let go just short of a card joins it, though the card it left is nearer; let go on that card or its dot it joins nothing", async () => {
    // 30px apart, as close as zooming out brings them.
    const close: Graph = { nodes: [READY.nodes[0]!, { ...READY.nodes[1]!, y: 80 + NODE_H + 30 }], edges: [] };
    renderBuilder(automation({ graph: close }));
    const dot = dotOfTrigger();
    const foot = 80 + NODE_H;
    for (const back of [foot - 4, foot + 7]) {
      touchOn(dot, ["pointerdown", 200, foot], ["pointermove", 240, foot + 20], ["pointermove", 200, back], ["pointerup", 200, back]);
      expect(screen.queryByRole("button", { name: /^Arrow from/ })).toBeNull();
    }
    touchOn(dot, ["pointerdown", 200, foot], ["pointermove", 200, foot + 13], ["pointerup", 200, foot + 13]);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Arrow from Trigger/ })).toBeTruthy());
  });

  it("between a dot and a card almost touching it, the nearer takes the arrow", async () => {
    const foot = 80 + NODE_H;
    const touching: Graph = { nodes: [READY.nodes[0]!, { ...READY.nodes[1]!, y: foot + 12 }], edges: [] };
    renderBuilder(automation({ graph: touching }));
    const dot = dotOfTrigger();
    touchOn(dot, ["pointerdown", 200, foot], ["pointermove", 240, foot + 5], ["pointermove", 200, foot + 4], ["pointerup", 200, foot + 4]);
    expect(screen.queryByRole("button", { name: /^Arrow from/ })).toBeNull();
    touchOn(dot, ["pointerdown", 200, foot], ["pointermove", 200, foot + 8], ["pointerup", 200, foot + 8]);
    await waitFor(() => expect(screen.getByRole("button", { name: /^Arrow from Trigger/ })).toBeTruthy());
  });

  it("a card held in a corner of the canvas stays under the finger while both ways scroll", async () => {
    renderBuilder(automation({ graph: READY }));
    const trigger = card(/^Trigger/);
    const viewport = trigger.closest<HTMLElement>(".aut-viewport")!;
    viewport.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300);
    viewport.scrollTop = 500;
    fireEvent.click(trigger);
    const [left, top] = [viewport.scrollLeft, viewport.scrollTop];
    const x = parseFloat(trigger.style.getPropertyValue("--x"));
    touchOn(trigger, ["pointerdown", 150, 10], ["pointermove", 290, 10]);
    await waitFor(() => expect(viewport.scrollLeft - left).toBeGreaterThanOrEqual(21));
    expect(viewport.scrollTop).toBeLessThan(top);
    await waitFor(() => expect(parseFloat(trigger.style.getPropertyValue("--x"))).toBeGreaterThan(x + 140 + 14));
    touchOn(trigger, ["pointerup", 290, 10]);
  });

  it("Save is the shared bar at the page's end, floating once there is something to save; what a live save does is said above", async () => {
    renderBuilder(automation({ graph: READY, status: "on" }));
    const bar = screen.getByRole("button", { name: "Save" }).closest(".air-formbar")!;
    expect(bar.nextElementSibling).toBeNull();
    expect(bar.hasAttribute("data-floats")).toBe(false);
    expect(screen.getByText(/^It’s on: members already part-way through/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Wait" }));
    await waitFor(() => expect(bar.hasAttribute("data-floats")).toBe(true));
    expect(within(bar as HTMLElement).getByText(/^It’s on, so it can’t be saved while/).textContent).not.toContain("below");
  });
});

describe("the builder page", () => {
  it("is the automation's name as the h1 over a way back, and loads the builder on its own", async () => {
    vi.spyOn(BuilderRoute, "useRouteContext").mockReturnValue({ user: { id: "admin1", email: "natasa@x.test", name: "Natasa Admin" } } as never);
    vi.spyOn(BuilderRoute, "useParams").mockReturnValue({ automationId: "a1" } as never);
    vi.spyOn(BuilderRoute, "useSearch").mockReturnValue({} as never);
    const Page = BuilderRoute.options.component as React.ComponentType;
    const a = automation({ graph: READY });
    server.answer.adminCountsFn = () => ({});
    renderWithQueries(<Page />, [[["admin", "automations", "a1"], a], [["admin", "automation-options"], HOODS], [["admin", "automation-runs", "a1", 1], { runs: [], total: 0 }], [["admin", "counts"], {}]]);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Welcome"]);
    expect(screen.getByRole("link", { name: "Back to automations" }).getAttribute("href")).toBe("/admin/automations");
    expect(await screen.findByRole("tab", { name: "Build" })).toBeTruthy();
    expect(screen.getByRole("main").id).toBe("main");
    const nav = screen.getAllByRole("navigation", { name: "Main" })[0]!;
    expect(within(nav).getByRole("link", { name: "Automations" }).getAttribute("aria-current")).toBe("page");
    await act(async () => {});
  });

  it("reads ?tab= and drops anything else", () => {
    const validate = BuilderRoute.options.validateSearch as (s: Record<string, unknown>) => { tab?: string };
    expect(validate({ tab: "runs" })).toEqual({ tab: "runs" });
    expect(validate({ tab: "nope" })).toEqual({ tab: undefined });
  });
});
