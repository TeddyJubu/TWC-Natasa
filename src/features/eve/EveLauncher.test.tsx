// @vitest-environment jsdom
// Eve's dock is removed a moment after the last admin page lets go of it. That timer can outlive the page (and, in a
// test run, the jsdom window itself): when it fires with no window left it does nothing, instead of throwing an
// error nobody can catch (the deploy gate on d3f7661 failed on exactly that).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { EveBarButton, EveLauncher } from "./EveLauncher";

vi.mock("@eve-chat", () => ({ default: ({ onClose }: { onClose: () => void }) => <button type="button" onClick={onClose}>Close chat</button> }));

// Unmounted while the timers are still fake, then the removal timer is run out, so none is left for a later test. The
// timer unmounts the dock's own React root: under act, so React's follow-up work is done before the window goes.
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  act(() => { vi.runOnlyPendingTimers(); });
  vi.useRealTimers();
});

/** What a phone's visual viewport reports, and a way to move it (its keyboard opening). */
function phoneScreen(height: number) {
  const screenOf = Object.assign(new EventTarget(), { height, offsetTop: 0, scale: 1 });
  vi.stubGlobal("visualViewport", screenOf);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }));
  return screenOf;
}

describe("the menu bar's Eve button", () => {
  it("opens the chat over a phone's screen: the page behind is inert, the panel follows the keyboard, and closing undoes both", async () => {
    window.history.replaceState(null, "", "/admin");
    const keyboard = phoneScreen(844);
    const { container } = renderWithQueries(<><EveBarButton /><EveLauncher /></>);
    const button = container.querySelector<HTMLButtonElement>("[data-eve-bar]")!;
    expect(button.getAttribute("aria-label")).toBe("Open Eve");
    const dock = await vi.waitFor(() => document.querySelector<HTMLElement>(".eve-dock") ?? Promise.reject(new Error("no dock yet")));
    vi.spyOn(button, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList); // it shows: below lg
    fireEvent.click(button);
    const close = await screen.findByRole("button", { name: "Close chat" });
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.contains(close)).toBe(true);
    expect(container.hasAttribute("inert")).toBe(true);
    expect(dock.closest("[inert]")).toBeNull();
    expect(dock.style.getPropertyValue("--eve-height")).toBe("844px");
    act(() => { Object.assign(keyboard, { height: 508, offsetTop: 12 }); keyboard.dispatchEvent(new Event("resize")); });
    expect(dock.style.getPropertyValue("--eve-height")).toBe("508px");
    expect(dock.style.getPropertyValue("--eve-top")).toBe("12px");
    fireEvent.click(close);
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    expect(container.hasAttribute("inert")).toBe(false);
    expect(dock.style.getPropertyValue("--eve-height")).toBe("");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    window.history.replaceState(null, "", "/");
    vi.useFakeTimers();
  });
});

describe("EveLauncher", () => {
  it("adds the dock while held and removes it once left outside the admin area", () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/admin");
    const view = renderWithQueries(<EveLauncher />);
    expect(document.querySelector(".eve-dock")).not.toBeNull();
    view.unmount();
    window.history.replaceState(null, "", "/");
    act(() => { vi.advanceTimersByTime(1000); });
    expect(document.querySelector(".eve-dock")).toBeNull();
  });

  it("a removal check that fires after the window is gone does nothing", () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/admin");
    const view = renderWithQueries(<EveLauncher />);
    view.unmount();
    vi.stubGlobal("window", undefined);
    expect(() => vi.advanceTimersByTime(1000)).not.toThrow();
    vi.unstubAllGlobals();
    // Back on a page outside the admin area, the next hold-and-release still tidies up.
    window.history.replaceState(null, "", "/");
    const again = renderWithQueries(<EveLauncher />);
    again.unmount();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(document.querySelector(".eve-dock")).toBeNull();
  });
});
