// @vitest-environment jsdom
// The logic in the library's overlays, with the browser's own part (focus, Escape, the page behind) left to ui-sdk: what
// a dialog shows while it leaves, what may close one, how long a message stays, and which buttons a save bar still has.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Button, ConfirmDialog, CopyButton, Dialog, DialogClose, DialogPresence, DialogShell, SaveBar, useToast, type SaveState } from "@/ui";

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("Dialog", () => {
  function Asking({ month }: { month: string | null }) {
    return <DialogPresence when={month}>{(m) => <Dialog title={`Zoom in ${m}`}><input aria-label="Topic" /></Dialog>}</DialogPresence>;
  }
  it("drawn only while there is something to show, starts afresh when it opens again", async () => {
    const view = render(<Asking month="May" />);
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "half a thought" } });
    view.rerender(<Asking month={null} />);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    view.rerender(<Asking month="June" />);
    expect(screen.getByRole("dialog", { name: "Zoom in June" })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>("Topic").value).toBe("");
  });
  it("keeps what was typed when only its value changes under it", () => {
    const view = render(<Asking month="May" />);
    fireEvent.change(screen.getByLabelText("Topic"), { target: { value: "half a thought" } });
    view.rerender(<Asking month="June" />);
    expect(screen.getByLabelText<HTMLInputElement>("Topic").value).toBe("half a thought");
  });
  it("is closed by nothing while its work runs", () => {
    const onClose = vi.fn();
    const view = render(<Dialog title="Coffee with Ines?" busy onClose={onClose} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(<Dialog title="Coffee with Ines?" onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("with no sheet, closes on a press beside the card and not on the card", () => {
    const onClose = vi.fn();
    render(<DialogShell size="bare" label="Her card" onClose={onClose}><p>The card</p></DialogShell>);
    fireEvent.click(screen.getByText("The card"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("The card").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("a confirm can't be answered twice, and says in its foot why it failed", () => {
    const onConfirm = vi.fn();
    const ask = (more: object) => <ConfirmDialog title="Cancel your spot?" confirmLabel="Cancel my spot" onConfirm={onConfirm} onClose={() => undefined} {...more} />;
    const view = render(ask({ busy: true }));
    fireEvent.click(screen.getByRole("button", { name: "Working…" }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Keep it" }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(ask({ error: "That didn’t work." }));
    expect(screen.getByRole("alert").textContent).toBe("That didn’t work.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel my spot" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});

describe("Toast", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const long = "We couldn’t save that photo: it is larger than the 8 MB this page can take, so try a smaller copy of it.";
  function Page() {
    const { toast, toastNode } = useToast();
    return <><button onClick={() => toast("Link copied")}>short</button><button onClick={() => toast(long)}>long</button>{toastNode}</>;
  }
  const up = () => document.querySelector(".twc-toast")!.hasAttribute("data-open");
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it("keeps its words until it is out of sight, then empties", () => {
    render(<Page />);
    fireEvent.click(screen.getByText("short"));
    expect(up()).toBe(true);
    wait(4000);
    expect(up()).toBe(false);
    expect(screen.getByRole("status").textContent).toBe("Link copied");
    wait(400);
    expect(screen.getByRole("status").textContent).toBe("");
  });
  it("gives a sentence longer, and a new message its own time", () => {
    render(<Page />);
    fireEvent.click(screen.getByText("long"));
    wait(5000);
    expect(up()).toBe(true);
    fireEvent.click(screen.getByText("short"));
    expect(screen.getByRole("status").textContent).toBe("Link copied");
    wait(3900);
    expect(up()).toBe(true);
    wait(100);
    expect(up()).toBe(false);
  });
  it("the same words said twice are read twice", () => {
    render(<Page />);
    fireEvent.click(screen.getByText("short"));
    const first = screen.getByText("Link copied");
    fireEvent.click(screen.getByText("short"));
    expect(screen.getByText("Link copied")).not.toBe(first);
  });
});

it("nothing in a dialog closes it while its work runs, its own Cancel included", () => {
  const dialog = (busy: boolean) => <Dialog open busy={busy} title="Add a photo" footer={<DialogClose>Cancel</DialogClose>}>words</Dialog>;
  const view = render(dialog(true));
  const cancel = () => screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement;
  expect(cancel().disabled).toBe(true);
  view.rerender(dialog(false));
  expect(cancel().disabled).toBe(false);
});

describe("CopyButton", () => {
  const clipboard = (writeText: () => Promise<void>) => vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  afterEach(() => { vi.unstubAllGlobals(); });
  const press = async () => { await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Copy link" })); }); };

  it("says Copied, then is itself again, its name the same throughout", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn(() => Promise.resolve());
    clipboard(writeText);
    render(<CopyButton value={() => "https://example.test/a"}>Copy link</CopyButton>);
    await press();
    expect(writeText).toHaveBeenCalledWith("https://example.test/a");
    expect(screen.getByRole("status").textContent).toBe("Copied");
    act(() => { vi.advanceTimersByTime(2400); });
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
  });
  it("says what to do instead when the browser refuses", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    render(<CopyButton value="x" failed="Copy it by hand.">Copy link</CopyButton>);
    await press();
    expect(screen.getByRole("status").textContent).toBe("Copy it by hand.");
  });
});

describe("SaveBar", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  const bar = (state: SaveState, place: "float" | "foot") => (
    <SaveBar place={place} state={state} status={state === "saved" ? "All changes saved" : "Unsaved changes"}><Button>Save</Button></SaveBar>
  );
  it("floating: once saved it is out of reach at once, and gone after it has sunk", () => {
    const view = render(bar("dirty", "float"));
    const pressed = screen.getByRole("button", { name: "Save" });
    view.rerender(bar("rest", "float"));
    expect(pressed.isConnected).toBe(false); // so focus doesn't stay on it
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(document.querySelector(".app-savebar")!.textContent).toContain("Unsaved changes");
    expect(screen.getByRole("status").textContent).toBe("");
    act(() => { vi.advanceTimersByTime(400); });
    expect(document.querySelector(".app-savebar .ui-savebar__acts")!.textContent).toBe("Save"); // rest's own buttons, still inert
    expect(document.querySelector(".app-savebar")!.hasAttribute("inert")).toBe(true);
    expect(document.querySelector(".app-savebar")!.hasAttribute("data-away")).toBe(true);
  });
  it("floating: hides by its own data-away, never by inert, which a dialog over the page sets on it too (ACC-05)", () => {
    // ui-sdk walls off the page behind a dialog but keeps live regions reachable, so the bar beside its status is made
    // inert on its own. Hidden by that, it would still be invisible as the dialog closed, and focus couldn't go back to it.
    const css = readFileSync(`${process.cwd()}/src/ui/save-bar.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).not.toMatch(/\[inert\]/);
    expect(css).toMatch(/\.app-savebar\[data-away\] \{ visibility: hidden;/);
    render(bar("dirty", "float"));
    const shown = document.querySelector(".app-savebar") as HTMLElement;
    shown.inert = true; // as an open dialog would
    expect(shown.hasAttribute("data-away")).toBe(false);
  });
  it("floating: two open at once stack, the later one in the page at the foot, and the page keeps clear of both", () => {
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ height: 60 } as DOMRect));
    const two = (first: SaveState, second: SaveState) => <>{bar(first, "float")}{bar(second, "float")}</>;
    const view = render(two("dirty", "rest"));
    const [upper, lower] = [...document.querySelectorAll<HTMLElement>(".ui-savebar-strip")];
    const below = (el: HTMLElement) => el.style.getPropertyValue("--ui-float-below");
    const clear = () => document.documentElement.style.getPropertyValue("--twc-savebar-h");
    expect([below(upper!), below(lower!), clear()]).toEqual(["0px", "", "84px"]);
    view.rerender(two("dirty", "dirty"));
    expect([below(upper!), below(lower!), clear()]).toEqual(["68px", "0px", "152px"]); // 60 + 8 apart; 60 + 8 + 60 + 24
    view.rerender(two("rest", "dirty"));
    expect([below(upper!), below(lower!), clear()]).toEqual(["", "0px", "84px"]);
    view.rerender(two("rest", "rest"));
    expect(clear()).toBe("");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  it("at a form's foot: floats with something to say, says Saved for a moment, then rests", () => {
    const floats = () => document.querySelector(".air-formbar")!.hasAttribute("data-floats");
    const view = render(bar("rest", "foot"));
    expect(floats()).toBe(false);
    view.rerender(bar("dirty", "foot"));
    expect(floats()).toBe(true);
    view.rerender(bar("saved", "foot"));
    expect(floats()).toBe(true);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(floats()).toBe(false);
    expect(screen.getByRole("status").textContent).toContain("All changes saved");
  });
});
