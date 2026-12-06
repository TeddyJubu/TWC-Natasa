// @vitest-environment jsdom
// Eve's dock is removed a moment after the last admin page lets go of it. That timer can outlive the page (and, in a
// test run, the jsdom window itself): when it fires with no window left it does nothing, instead of throwing an
// error nobody can catch (the deploy gate on d3f7661 failed on exactly that).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { EveLauncher } from "./EveLauncher";

// Unmounted while the timers are still fake, then the removal timer is run out, so none is left for a later test.
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("EveLauncher", () => {
  it("adds the dock while held and removes it once left outside the admin area", () => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", "/admin");
    const view = renderWithQueries(<EveLauncher />);
    expect(document.querySelector(".eve-dock")).not.toBeNull();
    view.unmount();
    window.history.replaceState(null, "", "/");
    vi.advanceTimersByTime(1000);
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
    vi.advanceTimersByTime(1000);
    expect(document.querySelector(".eve-dock")).toBeNull();
  });
});
