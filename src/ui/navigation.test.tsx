// @vitest-environment jsdom
// What tabs, pills, pagers, disclosures and counts do, not how they look (docs/agents/components.md).
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { ArrowButton, Changing, Disclosure, FilterPills, Pager, ShowMore, SideLink, SideNav, Steps, Tab, TabLink, TabLinks, TabList, TabPanel, TabPanels, Tabs, useScrollEnds } from "@/ui";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const OPTIONS = [{ value: "all", label: "All", count: 4 }, { value: "jobs", label: "Jobs" }, { value: "old", label: "Old", disabled: true }] as const;

describe("FilterPills", () => {
  it("is buttons that say which is pressed, moved between with the arrow keys past a disabled one", () => {
    const pick = vi.fn();
    render(<FilterPills label="Posts" options={OPTIONS} value="all" onChange={pick} />);
    const [all, jobs, old] = screen.getAllByRole("button");
    expect([all, jobs, old].map((b) => b!.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    all!.focus();
    fireEvent.keyDown(all!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(jobs);
    fireEvent.keyDown(jobs!, { key: "ArrowRight" });
    expect(document.activeElement).toBe(all);
    expect(pick).not.toHaveBeenCalled(); // moving is not choosing
    fireEvent.click(jobs!);
    expect(pick).toHaveBeenCalledWith("jobs");
  });

  it("is native radios in a form, so the browser's own keys and the form's data hold", () => {
    const pick = vi.fn();
    render(<form data-testid="form"><FilterPills label="Billing" name="billing" look="words" options={[{ value: "month", label: "Monthly" }, { value: "year", label: "Yearly" }]} value="month" onChange={pick} /></form>);
    expect(screen.getByRole("group", { name: "Billing" }).tagName).toBe("FIELDSET");
    expect(new FormData(screen.getByTestId<HTMLFormElement>("form")).get("billing")).toBe("month");
    fireEvent.click(screen.getByRole("radio", { name: "Yearly" }));
    expect(pick).toHaveBeenCalledWith("year");
  });
});

describe("the mark that slides", () => {
  // jsdom lays nothing out: each choice is 40px wide, 50px on from the one before.
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(40);
    vi.spyOn(HTMLElement.prototype, "offsetLeft", "get").mockImplementation(function (this: HTMLElement) { return [...(this.parentElement?.children ?? [])].indexOf(this) * 50; });
  });
  const x = (el: HTMLElement) => [el.dataset.slide, el.style.getPropertyValue("--slide-x")];

  it("is simply there at first, then slides to the next choice", () => {
    const row = (value: "all" | "jobs") => <FilterPills label="Posts" options={OPTIONS} value={value} onChange={() => {}} />;
    const { rerender } = render(row("all"));
    expect(x(screen.getByRole("group"))).toEqual(["still", "0px"]);
    rerender(row("jobs"));
    expect(x(screen.getByRole("group"))).toEqual(["go", "50px"]);
    // The same choice, wider (a count, the window): the mark is on it at once, never trailing behind.
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(60);
    rerender(row("jobs"));
    expect([screen.getByRole("group").dataset.slide, screen.getByRole("group").style.getPropertyValue("--slide-w")]).toEqual(["still", "60px"]);
  });

  it("slides on from the page she left when the next page draws the same row, and not from another row or long after", () => {
    const at = vi.spyOn(performance, "now").mockReturnValue(1000);
    const row = (name: string, on: number) => <TabLinks label="People" name={name}>{["One", "Two"].map((t, i) => <TabLink key={t} to="/about" current={i === on}>{t}</TabLink>)}</TabLinks>;
    const draw = (name: string, on: number) => { const { unmount } = render(row(name, on)); const got = x(screen.getByRole("navigation")); unmount(); return got; };
    expect(draw("people", 0)).toEqual(["still", "0px"]);
    expect(draw("people", 1)).toEqual(["go", "50px"]);
    expect(draw("inbox", 0)).toEqual(["still", "0px"]);
    at.mockReturnValue(9000);
    expect(draw("people", 0)).toEqual(["still", "0px"]);
  });
});

describe("Tabs and links", () => {
  it("keeps a panel's unsaved words while another is looked at, and tells which is chosen", () => {
    function Demo() {
      const [tab, set] = React.useState("a");
      return <Tabs value={tab} onChange={set}><TabList label="Form"><Tab value="a">Answers</Tab><Tab value="b" label="Settings (2)">Settings (<Changing value={2} roll>2</Changing>)</Tab></TabList><TabPanels on={tab}><TabPanel value="a" keepMounted><input aria-label="Name" /></TabPanel><TabPanel value="b">Wording</TabPanel></TabPanels></Tabs>;
    }
    render(<Demo />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "half a name" } });
    fireEvent.click(screen.getByRole("tab", { name: "Settings (2)" }));
    expect(screen.getByRole("tabpanel").textContent).toBe("Wording");
    fireEvent.click(screen.getByRole("tab", { name: "Answers" }));
    expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("half a name");
  });

  it("the sidebar marks the one page, and says how much waits there after the name", () => {
    render(<SideNav><SideLink to="/admin" icon="house" label="Home" current /><SideLink to="/admin/$section" params={{ section: "inbox" }} icon="inbox" label="Inbox" current={false} badge={3} /></SideNav>);
    expect(screen.getAllByRole("link").map((a) => [a.textContent, a.getAttribute("aria-current")])).toEqual([["Home", "page"], ["Inbox3, 3 waiting", null]]);
  });
});

describe("Pager", () => {
  it("at the end of the list its arrow keeps the focus, says it is spent and does nothing", () => {
    function Demo() {
      const [page, set] = React.useState(1);
      return <Pager label="Pages" atStart={page === 1} atEnd={page === 2} onPrev={() => set(page - 1)} onNext={() => set(page + 1)}>Page {page} of 2</Pager>;
    }
    render(<Demo />);
    const next = screen.getByRole("button", { name: "Next page" });
    next.focus();
    fireEvent.click(next);
    expect(screen.getByRole("navigation").textContent).toContain("Page 2 of 2");
    expect([document.activeElement === next, next.getAttribute("aria-disabled")]).toEqual([true, "true"]);
    fireEvent.click(next);
    expect(screen.getByRole("navigation").textContent).toContain("Page 2 of 2");
  });

  it("a carousel's arrows know its ends", () => {
    const size = { clientWidth: 100, scrollWidth: 300, scrollLeft: 0 };
    for (const k of ["clientWidth", "scrollWidth", "scrollLeft"] as const) vi.spyOn(Element.prototype, k, "get").mockImplementation(() => size[k]);
    function Demo() {
      const row = React.useRef<HTMLDivElement>(null);
      const ends = useScrollEnds(row);
      return <><ArrowButton dir="prev" label="Back" end={ends.start} onClick={() => {}} /><ArrowButton dir="next" label="On" end={ends.end} onClick={() => {}} /><div ref={row} data-testid="row" /></>;
    }
    render(<Demo />);
    const spent = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-disabled"));
    expect(spent()).toEqual(["true", null]);
    size.scrollLeft = 199; // a pixel short: browsers round
    act(() => { fireEvent.scroll(screen.getByTestId("row")); });
    expect(spent()).toEqual([null, "true"]);
  });
});

describe("ShowMore, Count and Steps", () => {
  it("Show more does nothing while it loads, and keeps the focus", () => {
    const more = vi.fn();
    const { rerender } = render(<ShowMore onClick={more} />);
    const button = screen.getByRole("button", { name: "Show more" });
    button.focus();
    rerender(<ShowMore onClick={more} busy />);
    fireEvent.click(screen.getByRole("button"));
    expect(more).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole("button"));
  });

  it("the steps say which one she is on", () => {
    render(<Steps label="Your application" names={["You", "Work", "Community"]} step={1} />);
    expect(document.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
  });
});

// ACC-16: a fold names a section, so its words are a heading a screen reader can list, with the button inside it.
describe("Disclosure look=\"fold\"", () => {
  it("is a heading holding a button that says whether it is open, and the row's end describes it", () => {
    const { container } = render(
      <Disclosure look="fold" label="My story" headingClassName="font-serif" aside={<span>All members</span>}><p>Her answers.</p></Disclosure>,
    );
    const heading = screen.getByRole("heading", { level: 3, name: "My story" });
    const button = screen.getByRole("button", { name: "My story" });
    expect(heading.contains(button)).toBe(true);
    expect(heading.className).toBe("font-serif");
    expect(container.querySelector("summary h3, summary [role=heading]")).toBeNull();
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(document.getElementById(button.getAttribute("aria-describedby")!)!.textContent).toBe("All members");
    const body = document.getElementById(button.getAttribute("aria-controls")!) as HTMLDetailsElement;
    expect(body.tagName).toBe("DETAILS");
    expect(body.open).toBe(false);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(body.open).toBe(true);
    expect(container.querySelector(".ui-details--fold")!.hasAttribute("data-open")).toBe(true);
    fireEvent.click(button);
    expect(body.open).toBe(false);
  });

  it("opens as the page says, takes its level and id, and follows the browser opening it (find in page)", async () => {
    render(<Disclosure look="fold" open level={2} headingId="group-1" label="Wording"><p>Texts.</p></Disclosure>);
    const button = screen.getByRole("button", { name: "Wording" });
    expect(screen.getByRole("heading", { level: 2, name: "Wording" }).id).toBe("group-1");
    expect(button.getAttribute("aria-expanded")).toBe("true");
    const body = document.getElementById(button.getAttribute("aria-controls")!) as HTMLDetailsElement;
    body.open = false;
    fireEvent(body, new Event("toggle"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });
});
