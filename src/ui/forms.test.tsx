// @vitest-environment jsdom
import * as React from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { installDomStubs } from "@/test/dom";
import { Checkbox, Choices, Counter, ErrorSummary, Field, FieldError, FileButton, FileDrop, FileRow, Input, PasswordField, SearchField, StepProgress, Toggle } from "@/ui";

beforeAll(installDomStubs);
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

/** What a screen reader reads after the control's name. */
const description = (el: HTMLElement) => (el.getAttribute("aria-describedby") ?? "").split(" ").filter(Boolean).map((id) => document.getElementById(id)?.textContent);
const file = (name: string) => new File(["x"], name, { type: "image/png" });

describe("Field", () => {
  it("names its control and describes it by the hint, the counter and the error, after the control's own description", () => {
    render(
      <>
        <p id="own">Own words</p>
        <Field label="About" hint="On your card." count={3} max={10} error="Too short."><Input aria-describedby="own" /></Field>
      </>,
    );
    const box = screen.getByRole("textbox", { name: "About" });
    expect(description(box)).toEqual(["Own words", "On your card.", "3 of 10 characters", "Too short."]);
    expect(box.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("Too short.");
  });
  it("is valid and undescribed without a hint or an error, and keeps the id its control came with", () => {
    render(<Field label="Email"><Input id="email" /></Field>);
    const box = screen.getByLabelText("Email");
    expect([box.id, box.getAttribute("aria-describedby"), box.getAttribute("aria-invalid")]).toEqual(["email", null, null]);
  });
  it("hands the same wiring to a function, for a control inside something", () => {
    render(<Field label="City" hint="Where you work." required>{(control) => <span><input {...control} /></span>}</Field>);
    const box = screen.getByRole("textbox", { name: "City" }) as HTMLInputElement; // its star isn't read
    expect(description(box)).toEqual(["Where you work."]);
    expect(box.required).toBe(true);
  });
});

describe("FieldError", () => {
  it("says nothing aloud where the form announces its errors itself", () => {
    render(<FieldError announce={false}>Add your name.</FieldError>);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Add your name.")).toBeTruthy();
  });
  it("keeps its words, hidden from a screen reader, until it has closed", async () => {
    let closed = () => {};
    const finished = new Promise<void>((done) => { closed = done; });
    vi.spyOn(Element.prototype, "getAnimations").mockReturnValue([{ finished } as unknown as Animation]);
    const { rerender } = render(<FieldError>Add your name.</FieldError>);
    rerender(<FieldError />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Add your name.").closest("[aria-hidden=true]")).not.toBeNull();
    await act(async () => { closed(); await finished; });
    expect(screen.queryByText("Add your name.")).toBeNull();
  });
  it("goes at once when nothing animates", () => {
    const { rerender, container } = render(<FieldError>Add your name.</FieldError>);
    rerender(<FieldError />);
    expect(container.textContent).toBe("");
  });
});

it("Counter tells a screen reader once as the limit comes near and is reached, not on every key", () => {
  const { rerender } = render(<Counter count={10} max={100} />);
  const said = () => screen.getByRole("status").textContent;
  expect(said()).toBe("");
  rerender(<Counter count={90} max={100} />);
  const near = said();
  expect(near).toMatch(/characters left/);
  rerender(<Counter count={95} max={100} />);
  expect(said()).toBe(near);
  rerender(<Counter count={100} max={100} />);
  expect(said()).toBe("No characters left.");
  rerender(<Counter count={101} max={100} />);
  expect(said()).toBe("Over the limit.");
});

describe("SearchField", () => {
  function Search({ outer }: { outer: () => void }) {
    const [value, setValue] = React.useState("ceramics");
    return <div onKeyDown={outer}><SearchField aria-label="Search" value={value} onValue={setValue} /></div>;
  }
  it("is emptied by its button, which then goes and leaves her in the box", () => {
    render(<Search outer={() => {}} />);
    const box = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(box.value).toBe("");
    expect(document.activeElement).toBe(box);
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("Escape empties it first, and only then reaches what it sits in", () => {
    const outer = vi.fn();
    render(<Search outer={outer} />);
    const box = screen.getByRole("searchbox") as HTMLInputElement;
    fireEvent.keyDown(box, { key: "Escape" });
    expect(box.value).toBe("");
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "Escape" });
    expect(outer).toHaveBeenCalledTimes(1);
  });
});

it("PasswordField takes its Field's wiring, shows the password on request and hides it as the form is sent", () => {
  render(
    <form onSubmit={(e) => e.preventDefault()}>
      <Field label="Password" error="Use at least 8 characters."><PasswordField name="password" defaultValue="seven77" /></Field>
      <button type="submit">Log in</button>
    </form>,
  );
  const box = screen.getByLabelText("Password") as HTMLInputElement;
  expect(box.getAttribute("aria-invalid")).toBe("true");
  expect(description(box)).toContain("Use at least 8 characters.");
  expect(box.type).toBe("password");
  fireEvent.click(screen.getByRole("button", { name: "Show password" }));
  expect(box.type).toBe("text");
  // ui-sdk's beta names this hide's reason "form-submit", which its own dev check doesn't list: in a dev browser that is a
  // console warning, under the tests' strict flag an error. The hide itself is what this test is about.
  const flags = globalThis as { __UI_SDK_STRICT__?: boolean };
  const strict = flags.__UI_SDK_STRICT__;
  flags.__UI_SDK_STRICT__ = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  try { fireEvent.submit(box.form!); } finally { flags.__UI_SDK_STRICT__ = strict; }
  expect(box.type).toBe("password");
});

describe("Choices", () => {
  const options = ["Queens", "Uptown"];
  it("a required group stops the form until one is checked, then lets it go", () => {
    render(<form><Choices legend="Area" name="area" options={options} required /></form>);
    const [first] = screen.getAllByRole("checkbox") as HTMLInputElement[];
    const form = first!.form!;
    act(() => { expect(form.checkValidity()).toBe(false); });
    expect(screen.getByRole("alert").textContent).toBe("Choose at least one option.");
    fireEvent.click(screen.getByRole("checkbox", { name: "Uptown" }));
    expect(form.checkValidity()).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("held by the page, shows the page's values and reports every checked one", () => {
    const change = vi.fn();
    render(<Choices legend="Area" name="area" options={options} value={["Queens"]} onValueChange={change} />);
    expect((screen.getByRole("checkbox", { name: "Queens" }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Uptown" }));
    expect(change).toHaveBeenCalledWith(["Queens", "Uptown"]);
  });
  it("as rows, an answer's second line describes it and stays out of its name", () => {
    render(<Choices legend="Coming?" name="rsvp" type="radio" look="rows" options={[{ value: "yes", label: "I’ll be there", description: "We’ll keep you a seat." }]} />);
    expect(description(screen.getByRole("radio", { name: "I’ll be there" }))).toEqual(["We’ll keep you a seat."]);
  });
});

it("Checkbox says it is partly checked, and stops when it isn't", () => {
  const { rerender } = render(<Checkbox label="Everything" indeterminate onChange={() => {}} checked={false} />);
  const box = screen.getByRole("checkbox", { name: "Everything" }) as HTMLInputElement;
  expect(box.indeterminate).toBe(true);
  rerender(<Checkbox label="Everything" onChange={() => {}} checked />);
  expect(box.indeterminate).toBe(false);
});

it("Toggle is switched by its words, and while its change is being saved it says so and stays as it is", () => {
  const change = vi.fn();
  const { rerender } = render(<Toggle label="On my card" checked={false} onCheckedChange={change} />);
  fireEvent.click(screen.getByText("On my card"));
  expect(change).toHaveBeenCalledTimes(1);
  rerender(<Toggle label="On my card" checked={false} onCheckedChange={change} busy />);
  const control = screen.getByRole("switch", { name: "On my card" });
  expect(control.getAttribute("aria-busy")).toBe("true");
  fireEvent.click(control);
  expect(change).toHaveBeenCalledTimes(1);
});

it("Toggle is named by its label and described by its line, so a screen reader hears a short name first (ACC-14)", () => {
  const change = vi.fn();
  render(<Toggle label="Show me in the member directory" description="Signed-in members can find you." checked={false} onCheckedChange={change} aria-describedby="also" />);
  const control = screen.getByRole("switch", { name: "Show me in the member directory" });
  const ids = control.getAttribute("aria-describedby")!.split(" ");
  expect(document.getElementById(ids[0]!)!.textContent).toBe("Signed-in members can find you.");
  expect(ids[1]).toBe("also");
  fireEvent.click(screen.getByText("Signed-in members can find you."));
  expect(change).toHaveBeenCalledTimes(1);
});

describe("files", () => {
  const drop = (el: Element, files: File[]) => fireEvent.drop(el, { dataTransfer: { files, types: ["Files"] } });
  it("FileButton gives what was chosen, and can't be opened twice while busy", () => {
    const got = vi.fn();
    const { rerender } = render(<FileButton label="Replace" of="Ana" onFiles={got} />);
    const input = screen.getByLabelText("Replace for Ana") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file("a.png")] } });
    expect(got.mock.calls[0]![0].map((f: File) => f.name)).toEqual(["a.png"]);
    rerender(<FileButton label="Replace" onFiles={got} busy busyLabel="Uploading…" />);
    expect((screen.getByLabelText("Uploading…") as HTMLInputElement).disabled).toBe(true);
  });
  it("a round FileButton is its icon alone, still named and still a file input", () => {
    const got = vi.fn();
    render(<FileButton round label="Attach picture" onFiles={got} />);
    const input = screen.getByLabelText("Attach picture") as HTMLInputElement;
    expect(input.closest("label")!.title).toBe("Attach picture");
    fireEvent.change(input, { target: { files: [file("a.png")] } });
    expect(got).toHaveBeenCalledTimes(1);
  });
  it("FileDrop stays lit while the file crosses its parts, takes one file unless told more, and none while busy", () => {
    const got = vi.fn();
    const { rerender, container } = render(<FileDrop onFiles={got} hint="JPG or PNG" />);
    const place = container.querySelector(".ui-drop")!;
    const over = { dataTransfer: { types: ["Files"] } };
    fireEvent.dragEnter(place, over);
    fireEvent.dragEnter(screen.getByText("JPG or PNG"), over);
    fireEvent.dragLeave(place, over);
    expect(place.hasAttribute("data-over")).toBe(true);
    drop(place, [file("a.png"), file("b.png")]);
    expect(place.hasAttribute("data-over")).toBe(false);
    expect(got.mock.calls[0]![0]).toHaveLength(1);
    rerender(<FileDrop onFiles={got} multiple />);
    drop(place, [file("a.png"), file("b.png")]);
    expect(got.mock.calls[1]![0]).toHaveLength(2);
    rerender(<FileDrop onFiles={got} busy />);
    drop(place, [file("a.png")]);
    expect(got).toHaveBeenCalledTimes(2);
  });
  it("FileDrop says why it refused a file, in place of what it takes", () => {
    const { container } = render(<FileDrop onFiles={() => {}} hint="JPG or PNG" error="That file is over 5 MB." />);
    const input = container.querySelector("input")!;
    expect(description(input)).toEqual(["That file is over 5 MB."]);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByText("JPG or PNG")).toBeNull();
  });
  it("FileRow says where the file is, and names it on its remove button", () => {
    const { rerender } = render(<FileRow name="ana.png" bytes={240_000} onRemove={() => {}} />);
    expect(screen.getByText("240 KB")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove ana.png" })).toBeTruthy();
    rerender(<FileRow name="ana.png" state="done" />);
    expect(screen.getByRole("status").textContent).toBe("Uploaded");
    rerender(<FileRow name="ana.png" state="refused" error="Not a photo." />);
    expect(screen.getByRole("alert").textContent).toBe("Not a photo.");
  });
});

it("ErrorSummary links an answer to its field, and an answer with no field is words", () => {
  const go = vi.fn();
  render(<ErrorSummary onGo={go} errors={[{ key: "a", question: "Email", message: "Add it.", targetId: "email" }, { key: "b", question: "Area", message: "Choose one." }]} />);
  const summary = within(screen.getByRole("alert"));
  expect(summary.getAllByRole("link")).toHaveLength(1);
  fireEvent.click(summary.getByRole("link", { name: "Email" }));
  expect(go).toHaveBeenCalledWith("email");
});

it("StepProgress marks the current step and says it as it changes", () => {
  const steps = ["About", "Work", "Review"];
  const { rerender } = render(<StepProgress steps={steps} step={1} label="Sections" />);
  rerender(<StepProgress steps={steps} step={2} label="Sections" />);
  expect(screen.getByText("Step 2 of 3: Work")).toBeTruthy();
  const items = within(screen.getByRole("list", { name: "Sections" })).getAllByRole("listitem");
  expect(items.map((li) => li.getAttribute("aria-current"))).toEqual([null, "step", null]);
});
