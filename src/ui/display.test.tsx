// @vitest-environment jsdom
// The display pieces that decide something: what changes is marked, a picture that fails steps aside, a wait is said
// once and late, and an error keeps the button she pressed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { Refusal } from "@/app/refusal";
import { Avatar, Button, Chip, Count, Empty, Flag, Img, Loading, LOADING_DELAY_MS, LoadError, Notice, Photo, Portrait, QueryGate, Skeleton, Stamp, Stat, Table } from "@/ui";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe("a change she is looking at", () => {
  it("a chip's words fade only when they change, never as it first shows", () => {
    const { container, rerender } = render(<Chip tone="pending">Waiting</Chip>);
    expect(container.querySelector(".ui-changing")).toBeNull();
    rerender(<Chip tone="ok">Waiting</Chip>);
    expect(container.querySelector(".ui-changing")).toBeNull();
    rerender(<Chip tone="ok">Accepted</Chip>);
    expect(container.querySelector(".ui-changing")?.textContent).toBe("Accepted");
  });
  it("a count rolls up as it grows and down as it falls, stops at 99+ and is nothing at 0", () => {
    const { container, rerender } = render(<Count value={2} />);
    const roll = () => container.querySelector(".ui-changing")?.getAttribute("data-roll");
    expect(roll()).toBeUndefined();
    rerender(<Count value={3} />);
    expect(roll()).toBe("up");
    rerender(<Count value={1} />);
    expect(roll()).toBe("down");
    rerender(<Count value={240} />);
    expect(container.textContent).toBe("99+");
    rerender(<Count value={0} />);
    expect(container.innerHTML).toBe("");
  });
  it("a number not known yet is a dash, and arrives without rolling up from nothing", () => {
    const { container, rerender } = render(<Stat value={null} label="Members" />);
    expect(container.textContent).toBe("–Members");
    rerender(<Stat value={0} label="Members" />);
    expect(container.textContent).toBe("0Members");
    expect(container.querySelector(".ui-changing")).toBeNull();
  });
});

describe("a picture", () => {
  it("waits unseen, arrives once loaded, and starts over for another address", () => {
    const { container, rerender } = render(<Img src="/a.jpg" alt="" />);
    const at = () => container.querySelector("img")?.getAttribute("data-photo");
    expect(at()).toBe("waiting");
    fireEvent.load(container.querySelector("img")!);
    expect(at()).toBe("arrived");
    rerender(<Img src="/b.jpg" alt="" />);
    expect(at()).toBe("waiting");
  });
  it("that fails leaves her initials, the fallback, or the film's bare mat", () => {
    const { container, rerender } = render(<Avatar name="Ada Example" src="/gone.jpg" />);
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("AE");
    rerender(<Photo src="/gone.jpg" alt="A table" fallback={<b>No photo</b>} />);
    fireEvent.error(screen.getByAltText("A table"));
    expect(container.innerHTML).toBe("<b>No photo</b>");
    rerender(<Photo src={null} alt="" />);
    expect(container.querySelector(".twc-film")?.childElementCount).toBe(0);
  });
});

describe("a member's card (Stamp)", () => {
  const rosa = { id: "r", name: "Rosa Silva", specialty: "Ceramics", neighborhood: "Greenpoint", area: "North Brooklyn", catalogueNumber: 3 } as Parameters<typeof Stamp>[0]["member"];
  // UX audit (axe label-content-name-mismatch, WCAG 2.5.3): an aria-label over the card hid the name she reads from the
  // name a voice command or a screen reader uses. The card is named by what it shows, her name first.
  it("is named by her name as it shows, the line under it its description, with no aria-label over them", () => {
    render(<Stamp member={rosa} />);
    const card = screen.getByRole("button", { name: "Rosa Silva", description: "Ceramics · North Brooklyn" });
    expect(card.hasAttribute("aria-label")).toBe(false);
    expect(card.querySelector("strong")!.closest("[aria-hidden]")).toBeNull();
    // The number on the portrait is for the eye; so are the initials, drawn by CSS rather than as text.
    expect(card.querySelector(".ui-portrait")!.getAttribute("aria-hidden")).toBe("true");
    expect(card.textContent).toBe("nº 03Rosa SilvaCeramics · North Brooklyn");
    cleanup();
    render(<Stamp member={{ ...rosa, specialty: "", area: undefined }} />);
    expect(screen.getByRole("button", { name: "Rosa Silva" }).hasAttribute("aria-describedby")).toBe(false);
  });
  it("draws a portrait's initials as a picture, not text", () => {
    const { container } = render(<Portrait name="Rosa Silva" />);
    expect(container.textContent).toBe("");
    expect(container.querySelector(".ui-portrait__initials")!.getAttribute("data-initials")).toBe("RS");
    expect(readFileSync(`${process.cwd()}/src/ui/avatar.css`, "utf8")).toMatch(/\.ui-portrait__initials::before \{ content: attr\(data-initials\); \}/);
  });
});

describe("waiting", () => {
  it("says nothing for a quick answer, then says it once", async () => {
    render(<><Loading>Loading members…</Loading><Skeleton count={4} label="Loading posts…" /></>);
    const said = () => screen.getAllByRole("status").map((s) => s.textContent);
    await pass(LOADING_DELAY_MS - 1);
    expect(said()).toEqual(["", ""]);
    await pass(1);
    expect(said()).toEqual(["Loading members…", "Loading posts…"]);
  });
});

describe("a read that failed", () => {
  it("answers each press until the read settles, even when it fails again, and alerts the words alone", async () => {
    let settle = () => {};
    const onRetry = vi.fn(() => new Promise<void>((_, no) => { settle = () => no(new Error("again")); }));
    render(<LoadError message="We couldn’t load your feed right now." onRetry={onRetry} />);
    expect(screen.getByRole("alert").textContent).toBe("We couldn’t load your feed right now.");
    const button = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(button.textContent).toContain("Trying…");
    await act(async () => settle());
    expect(button.textContent).toBe("Try again");
    fireEvent.click(button);
    expect(onRetry).toHaveBeenCalledTimes(2);
  });
  it("without a way to retry has no button", () => {
    cleanup();
    render(<LoadError message="We couldn’t load your feed right now." error={new Refusal("Please sign in.", 401, "UNAUTHENTICATED")} onRetry={() => undefined} />);
    expect(screen.getByRole("alert").textContent).toBe("You’ve been signed out.");
    expect(screen.getByRole("link", { name: "Log in" }).getAttribute("href")).toMatch(/^\/auth\?next=/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    cleanup();
    render(<LoadError message="No." />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("QueryGate", () => {
  type Read = { data: string[] | undefined; isError: boolean };
  const gate = (read: Read, rest: { problem?: string; rows?: number; shape?: "post" } = {}) => (
    <QueryGate query={{ ...read, refetch: () => new Promise(() => {}) }} what="your neighbors" {...rest}>{(names) => <p>{names.join(", ")}</p>}</QueryGate>
  );
  const pending: Read = { data: undefined, isError: false }, failed: Read = { data: undefined, isError: true };
  it("waits, then shows what came", async () => {
    const { container, rerender } = render(gate(pending, { rows: 2 }));
    expect(container.querySelectorAll(".ui-skel__row")).toHaveLength(2);
    await pass(LOADING_DELAY_MS);
    expect(screen.getByRole("status").textContent).toBe("Loading your neighbors…");
    rerender(gate({ data: ["Ada"], isError: false }, { rows: 2 }));
    expect(container.innerHTML).toBe("<p>Ada</p>");
  });
  it("draws its skeleton rows in the shape asked for: a feed post has a face, her name and line, two lines, a photo and its actions", () => {
    const { container } = render(gate(pending, { rows: 2, shape: "post" }));
    const posts = container.querySelectorAll(".ui-skel__post");
    expect(posts).toHaveLength(2);
    expect([...posts].map((p) => p.querySelectorAll("i").length)).toEqual([7, 7]);
    expect(container.querySelector(".ui-skel__row")).toBeNull();
  });

  it("keeps the button she pressed, and the focus, while a failed read is asked again", () => {
    const { rerender } = render(gate(pending));
    rerender(gate(failed));
    expect(screen.getByRole("alert").textContent).toBe("We couldn’t load your neighbors right now.");
    const button = screen.getByRole("button", { name: "Try again" });
    button.focus();
    fireEvent.click(button);
    rerender(gate(pending)); // the query is pending again
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole("status")).toBeNull();
    rerender(gate({ data: ["Ada"], isError: false }));
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(gate(pending)); // a later first read (a reset) is a wait again, not the old error
    expect(screen.queryByRole("alert")).toBeNull();
  });
  it("a refresh that fails keeps what is there and says so; a page's own sentence wins", () => {
    const { container, rerender } = render(gate({ data: ["Ada"], isError: true }));
    expect(screen.getByRole("alert").textContent).toBe("We couldn’t load the latest your neighbors right now.");
    expect(container.textContent).toContain("Ada");
    rerender(gate(failed, { problem: "Members only." }));
    expect(screen.getByRole("alert").textContent).toBe("Members only.");
  });
});

describe("a busy button", () => {
  it("keeps the room of the label it turns into, and its name is only the one on show", () => {
    const { rerender } = render(<Button busyLabel="Saving…">Save changes</Button>);
    const button = screen.getByRole("button", { name: "Save changes" });
    expect(button.querySelector("[data-alt]")?.getAttribute("data-alt")).toBe("Saving…");
    rerender(<Button busy busyLabel="Saving…">Save changes</Button>);
    expect(screen.getByRole("button", { name: "Saving…" }).querySelector("[data-busy]")?.getAttribute("data-alt")).toBe("Save changes");
    rerender(<Button busy>Save changes</Button>); // no busy words: the label stays, and nothing is reserved
    expect(screen.getByRole("button", { name: "Save changes" }).querySelector("[data-alt]")).toBeNull();
  });
});

describe("a flag", () => {
  it("is dashed unless it is asked to be solid, the one for a kind that must not be missed (Admin)", () => {
    render(<><Flag>Ask</Flag><Flag look="solid" className="here">Admin</Flag></>);
    expect(screen.getByText("Ask").className).toBe("twc-flag");
    expect(screen.getByText("Admin").className).toBe("twc-flag twc-flag--solid here");
  });
});

describe("Notice, Empty and Table", () => {
  it("a notice is announced by its tone, and closes when asked", () => {
    const close = vi.fn();
    const { rerender } = render(<Notice tone="ok" onDismiss={close}>Saved.</Notice>);
    expect(screen.getByRole("status").textContent).toContain("Saved.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(close).toHaveBeenCalledTimes(1);
    rerender(<Notice tone="danger">No.</Notice>);
    expect(screen.getByRole("alert").textContent).toBe("No.");
    rerender(<Notice>By the way.</Notice>);
    expect(screen.queryByRole("status") ?? screen.queryByRole("alert")).toBeNull();
  });
  it("a pending notice waits politely, and interrupts only when asked", () => {
    const { rerender } = render(<Notice tone="pending">A spot is open.</Notice>);
    expect(screen.getByRole("status").textContent).toBe("A spot is open.");
    rerender(<Notice tone="pending" role="alert">This event changed since you opened it.</Notice>);
    expect(screen.getByRole("alert").classList).toContain("twc-notice--pending");
  });
  it("an empty place says what to do next", () => {
    render(<Empty title="Nothing yet" action={<a href="/events">See events</a>}>They show here.</Empty>);
    expect(screen.getByText("They show here.").tagName).toBe("P");
    expect(screen.getByRole("link", { name: "See events" })).toBeTruthy();
  });
  it("a wide table is a named tab stop that the arrow keys scroll", () => {
    render(<Table label="Bookings" columns={["Who", { head: "Paid", num: true }, { head: "Actions", hidden: true }]}><tbody><tr><th scope="row">Ada</th><td data-num>$40</td><td /></tr></tbody></Table>);
    expect(screen.getByRole("region", { name: "Bookings" }).tabIndex).toBe(0);
    expect(screen.getByRole("table", { name: "Bookings" })).toBeTruthy();
    expect(screen.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Who", "Paid", "Actions"]);
  });
});
