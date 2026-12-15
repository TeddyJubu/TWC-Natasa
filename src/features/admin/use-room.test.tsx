// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useNarrowerThan } from "./use-room";

/** A card whose width the test sets, and the ResizeObserver that tells the hook it changed. */
let width = 0;
let changed: (() => void) | undefined;
class FakeObserver {
  constructor(callback: () => void) { changed = callback; }
  observe() {}
  disconnect() { changed = undefined; }
}

function Card() {
  const [ref, narrow] = useNarrowerThan<HTMLDivElement>(928);
  return <div ref={ref} data-testid="card">{narrow ? "rows" : "table"}</div>;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); changed = undefined; });

describe("useNarrowerThan", () => {
  it("follows the card's own width, not the window's", () => {
    vi.stubGlobal("ResizeObserver", FakeObserver);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width } as DOMRect));
    width = 872; // a 1280px window: the sidebar, the reading width and Eve's room leave the card this much
    render(<Card />);
    expect(screen.getByTestId("card").textContent).toBe("rows");
    width = 936;
    act(() => changed?.());
    expect(screen.getByTestId("card").textContent).toBe("table");
    width = 600;
    act(() => changed?.());
    expect(screen.getByTestId("card").textContent).toBe("rows");
  });

  it("falls back to the window rule where nothing can measure (the server, a test's window)", () => {
    vi.stubGlobal("ResizeObserver", undefined);
    render(<Card />);
    // No matchMedia here either, so the viewport rule says wide: the table, as before.
    expect(screen.getByTestId("card").textContent).toBe("table");
  });

  it("takes no width for no layout, and keeps its last answer", () => {
    vi.stubGlobal("ResizeObserver", FakeObserver);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width } as DOMRect));
    width = 0; // not laid out: the window rule (wide here) stands
    render(<Card />);
    expect(screen.getByTestId("card").textContent).toBe("table");
    width = 700;
    act(() => changed?.());
    expect(screen.getByTestId("card").textContent).toBe("rows");
    width = 0; // her tab hidden: still the rows she last saw
    act(() => changed?.());
    expect(screen.getByTestId("card").textContent).toBe("rows");
  });

  it("stops watching when the card goes", () => {
    vi.stubGlobal("ResizeObserver", FakeObserver);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ width: 1000 } as DOMRect));
    const { unmount } = render(<Card />);
    expect(changed).toBeDefined();
    unmount();
    expect(changed).toBeUndefined();
  });
});
