// @vitest-environment jsdom
// /admin/forms/<formId>: the open switch's closed-message save/undo, the schedule's undo, and the answers search.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: () => undefined }));

import { CustomFormPanel } from "./FormPage";
import type { FormTab } from "./format";

const demoForm = (over: Record<string, unknown> = {}) => ({
  id: "demo0001", name: "Salon RSVP (demo)", slug: "salon-rsvp", old_slugs: [], open: true, closed_message: "", intro: "", thanks: "", one_per_email: false, version: 1,
  questions: [{ key: "name", type: "short", label: "Your name", required: true }], total: 0, newest_at: null, responses: [],
  opens_at: null, closes_at: null, max_responses: null, confirm: false, state: over.open === false ? "closed" : "open", ...over,
});
const card = (name: string) => screen.getByRole("region", { name });
const draw = (form: ReturnType<typeof demoForm>, tab: FormTab = "settings") =>
  renderWithQueries(<CustomFormPanel id={form.id} tab={tab} onTab={() => undefined} />, [[["admin", "form-responses"], [form]]]);

beforeEach(() => fake.reset());
afterEach(() => {
  cleanup();
  fake.reset();
});

describe("/admin/forms/<formId> controls", () => {
  it("OpenSwitch saves a changed closed message and Undo puts the saved words back", async () => {
    draw(demoForm({ closed_message: "We’re closed." }));
    const status = within(card("Open or closed"));
    const message = status.getByLabelText("Closed message") as HTMLTextAreaElement;
    expect(message.value).toBe("We’re closed.");
    expect(status.queryByRole("button", { name: "Save closed message" })).toBeNull();

    fireEvent.change(message, { target: { value: "Back soon." } });
    expect(status.getByRole("button", { name: "Save closed message" })).toBeTruthy();
    fireEvent.click(status.getByRole("button", { name: "Undo" }));
    expect(message.value).toBe("We’re closed.");
    expect(status.queryByRole("button", { name: "Save closed message" })).toBeNull();

    fireEvent.change(message, { target: { value: "Back soon." } });
    fake.results = [null, [demoForm({ closed_message: "Back soon." })]];
    fireEvent.click(status.getByRole("button", { name: "Save closed message" }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["setFormOpenFn", { id: "demo0001", message: "Back soon." }]));
    await waitFor(() => expect(within(card("Open or closed")).queryByRole("button", { name: "Save closed message" })).toBeNull());
    expect((within(card("Open or closed")).getByLabelText("Closed message") as HTMLTextAreaElement).value).toBe("Back soon.");
  });

  it("Schedule Undo restores the saved schedule and turns Save off", async () => {
    draw(demoForm());
    const schedule = within(screen.getByRole("form", { name: "Schedule and limit" }));
    const max = schedule.getByLabelText("Answer limit") as HTMLInputElement;
    const save = schedule.getByRole("button", { name: "Save schedule" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(max, { target: { value: "12" } });
    expect(save.disabled).toBe(false);
    expect(schedule.getByRole("button", { name: "Undo" })).toBeTruthy();
    fireEvent.click(schedule.getByRole("button", { name: "Undo" }));
    expect(max.value).toBe("");
    expect(save.disabled).toBe(true);
    expect(schedule.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("Search answers filters the list, says when nothing matches, and Clear search brings them back", () => {
    const responses = ["Rosa Diaz", "Ana Ruiz", "Lu Smith", "Bea Gomez", "Cy Hart", "Di Vane"].map((name, i) => ({
      id: `r${i}`, created_at: `2026-12-0${i + 1}T15:00:00Z`,
      entries: [{ key: "name", label: "Your name", value: name }, { key: "note", label: "Anything else", value: i === 0 ? "Loves pottery" : "See you" }],
    }));
    draw(demoForm({ total: 6, newest_at: "2026-12-06T15:00:00Z", responses }), "answers");
    const answers = within(card("Answers"));
    const rows = () => within(answers.getByRole("list", { name: "Answers" })).getAllByRole("listitem");
    expect(rows()).toHaveLength(6);
    const search = screen.getByRole("searchbox", { name: "Search answers" });

    fireEvent.change(search, { target: { value: "Rosa" } });
    expect(rows().map((li) => li.querySelector("summary")!.textContent)).toEqual([expect.stringContaining("Rosa Diaz")]);
    fireEvent.change(search, { target: { value: "pottery" } });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain("Rosa Diaz");

    fireEvent.change(search, { target: { value: "zzz" } });
    expect(answers.queryByRole("list", { name: "Answers" })).toBeNull();
    expect(answers.getByText("No answers match “zzz”.")).toBeTruthy();

    fireEvent.click(answers.getByRole("button", { name: "Clear search" }));
    expect(rows()).toHaveLength(6);
  });
});
