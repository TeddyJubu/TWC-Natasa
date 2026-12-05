// @vitest-environment jsdom
// The events search field owns its text (audit A-53): the URL catching up with what was typed a moment ago never
// rewrites what has been typed since, while a change from elsewhere (Back, a link, a cleared filter) still shows.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { EventsSearch } from "./events-ui";

afterEach(() => { cleanup(); vi.useRealTimers(); });

const field = () => screen.getByLabelText("Search") as HTMLInputElement;

describe("EventsSearch", () => {
  it("keeps what is typed after a pause when the URL catches up with the earlier text", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(<EventsSearch value={undefined} onChange={onChange} />);
    fireEvent.change(field(), { target: { value: "cof" } });
    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).toHaveBeenLastCalledWith("cof");
    fireEvent.change(field(), { target: { value: "coffee" } });
    rerender(<EventsSearch value="cof" onChange={onChange} />);
    expect(field().value).toBe("coffee");
    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).toHaveBeenLastCalledWith("coffee");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("sends nothing when the URL arrives at what was just typed before the pause ends", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(<EventsSearch value={undefined} onChange={onChange} />);
    fireEvent.change(field(), { target: { value: "coffee" } });
    rerender(<EventsSearch value="coffee" onChange={onChange} />);
    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).not.toHaveBeenCalled();
    expect(field().value).toBe("coffee");
  });

  it("shows a change from elsewhere: Back to another search, and a cleared filter", () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const { rerender } = render(<EventsSearch value="cof" onChange={onChange} />);
    expect(field().value).toBe("cof");
    rerender(<EventsSearch value="brunch" onChange={onChange} />);
    expect(field().value).toBe("brunch");
    rerender(<EventsSearch value={undefined} onChange={onChange} />);
    expect(field().value).toBe("");
    act(() => { vi.advanceTimersByTime(300); });
    expect(onChange).not.toHaveBeenCalled();
  });
});
