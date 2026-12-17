// @vitest-environment jsdom
// /admin/automations' card list (AutomationsPanel): each automation as a card opening its builder, New automation,
// Duplicate, Delete through the confirm, and the empty state.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import type { AutomationSummary } from "./types";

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

import { AutomationsPanel } from "./AutomationsPanel";
import { RECIPES } from "./recipes";

const summary = (over: Partial<AutomationSummary> = {}): AutomationSummary => ({
  id: "a1", name: "Welcome", status: "on", trigger: "member.approved", active: 2, finished: 10, emails: 14, updatedAt: 1_765_000_000_000, ...over,
});
const LIST = [summary(), summary({ id: "a2", name: "Event reminder", status: "draft", trigger: null, active: 0, finished: 0, emails: 1 })];

beforeEach(() => { confirm.mockReturnValue(true); });
afterEach(() => { cleanup(); server.calls = []; server.answer = {}; navigate.mockReset(); confirm.mockReset(); });

const renderList = (list: AutomationSummary[] = LIST) => renderWithQueries(<AutomationsPanel />, [[["admin", "automations"], list]]);
const card = (name: string) => screen.getByRole("article", { name });

describe("the automations list", () => {
  it("shows each automation as a card that opens its builder: name, status, trigger in words and its counts", () => {
    renderList();
    const welcome = within(card("Welcome"));
    expect(welcome.getByRole("link", { name: "Welcome" }).getAttribute("href")).toBe("/admin/automations/a1");
    expect(welcome.getByText("On")).toBeTruthy();
    expect(welcome.getByText("A member is approved")).toBeTruthy();
    expect(card("Welcome").textContent).toContain("2 on their way · 10 finished · 14 emails sent");
    const draft = within(card("Event reminder"));
    expect(draft.getByText("Draft")).toBeTruthy();
    expect(draft.getByText("No trigger yet")).toBeTruthy();
    expect(card("Event reminder").textContent).toContain("0 on their way · 0 finished · 1 email sent");
    expect(screen.queryByText("No automations yet")).toBeNull();
  });

  it("says so honestly when there are none, and still offers New automation", () => {
    renderList([]);
    expect(screen.getByText("No automations yet")).toBeTruthy();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "New automation" })).toBeTruthy();
  });

  it("New automation offers ready-made ones, and the one pressed is made and opened in its builder", async () => {
    server.answer.createAutomationFn = () => ({ id: "new1" });
    server.answer.listAutomationsFn = () => LIST;
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "New automation" }));
    const dialog = await screen.findByRole("dialog", { name: "What should it do?" });
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(RECIPES.length);
    const welcome = RECIPES.find((r) => r.id === "welcome")!;
    fireEvent.click(within(dialog).getByRole("button", { name: new RegExp(`^${welcome.name}`) }));
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/admin/automations/$automationId", params: { automationId: "new1" } }));
    expect(server.calls[0]).toEqual(["createAutomationFn", { name: "Welcome new members", graph: welcome.graph }]);
  });

  it("a refused New automation is said in the dialog, which stays open to try again", async () => {
    server.answer.createAutomationFn = () => { throw Object.assign(new Error("Only admins can do that."), { status: 403 }); };
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "New automation" }));
    const dialog = await screen.findByRole("dialog", { name: "What should it do?" });
    fireEvent.click(within(dialog).getByRole("button", { name: /^Start from nothing/ }));
    expect((await within(dialog).findByRole("alert")).textContent).toBe("Only admins can do that.");
    expect(navigate).not.toHaveBeenCalled();
  });

  it("Delete asks first, naming the members part-way through, and only then deletes", async () => {
    server.answer.deleteAutomationFn = () => ({ id: "a1" });
    server.answer.listAutomationsFn = () => LIST.slice(1);
    renderList();
    confirm.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "Delete Welcome" }));
    await vi.waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0]).toEqual(["Delete “Welcome” for good? The 2 members part-way through stop, and emails not yet sent won’t go. Its history goes with it.", "Delete automation"]);
    await new Promise((r) => setTimeout(r, 20)); // proves nothing went out after Cancel
    expect(server.calls).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Delete Welcome" }));
    expect(await screen.findByText("Deleted “Welcome”.")).toBeTruthy();
    expect(server.calls[0]).toEqual(["deleteAutomationFn", { id: "a1" }]);
    await vi.waitFor(() => expect(screen.queryByRole("article", { name: "Welcome" })).toBeNull());
  });

  it("a draft with nobody in it is deleted with no word about members", async () => {
    server.answer.deleteAutomationFn = () => ({ id: "a2" });
    server.answer.listAutomationsFn = () => LIST.slice(0, 1);
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "Delete Event reminder" }));
    expect(await screen.findByText("Deleted “Event reminder”.")).toBeTruthy();
    expect(confirm.mock.calls[0]![0]).toBe("Delete “Event reminder” for good? Its history goes with it.");
  });

  it("Duplicate makes a draft copy and the list shows it", async () => {
    server.answer.duplicateAutomationFn = () => ({ id: "a3" });
    server.answer.listAutomationsFn = () => [summary({ id: "a3", name: "Welcome (copy)", status: "draft", active: 0, finished: 0, emails: 0 }), ...LIST];
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Welcome" }));
    expect(await screen.findByRole("article", { name: "Welcome (copy)" })).toBeTruthy();
    expect(screen.getByText("Made a copy of “Welcome” as a draft.")).toBeTruthy();
    expect(server.calls[0]).toEqual(["duplicateAutomationFn", { id: "a1" }]);
  });

  it("a refused delete is shown, never swallowed", async () => {
    server.answer.deleteAutomationFn = () => { throw Object.assign(new Error("Only admins can do that."), { status: 403 }); };
    renderList();
    fireEvent.click(screen.getByRole("button", { name: "Delete Welcome" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Only admins can do that.");
  });
});
