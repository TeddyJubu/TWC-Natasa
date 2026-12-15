// @vitest-environment jsdom
// The showcase's application form is a specimen (audit A-54): it cannot submit, so it never ends on "Application
// received" for an application that went nowhere.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
// These checks read the older sections, never the library's admin panels, which add thousands of elements that every
// label and role lookup would walk.
vi.mock("@/showcase/library", async (orig) => {
  const real = await orig<typeof import("@/showcase/library")>();
  return { ...real, library: real.library.filter((e) => e.group !== "Admin") };
});
// The WebGL engine can't run in jsdom.
vi.mock("@/index", async (orig) => ({ ...(await orig<object>()), CurvedGallery: () => <div data-testid="gallery" /> }));

import { Route } from "@/routes/components";

const Page = Route.options.component as React.ComponentType;
// By its attribute: a role query over the whole page computes every element's name, seconds on a page this size.
const region = () => document.querySelector<HTMLElement>('section[aria-label="Application form specimen"]')!;
const specimenRegion = () => within(region());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("says it sends nothing, and a submit never reaches the form", () => {
  renderWithQueries(<Page />);
  const specimen = specimenRegion();
  expect(specimen.getByText(/this copy of the form sends nothing/i)).toBeTruthy();
  fireEvent.submit(specimen.getByRole("button", { name: /submit application/i }).closest("form")!);
  // The form's own handler would answer an empty submit with its "One more thing" alert, and a good one with
  // "Application received"; neither appears.
  expect(specimen.queryByRole("alert")).toBeNull();
  expect(specimen.queryByText(/application received/i)).toBeNull();
  expect(specimen.getByRole("button", { name: /submit application/i })).toBeTruthy();
}, 20_000); // it draws the whole showcase page, every component in it


it("leaves the visitor's saved application alone: it neither loads it nor writes over it", () => {
  const saved = JSON.stringify({ savedAt: Date.now(), values: { "full-name": ["Maya Chen"] } });
  localStorage.setItem("twc-join-draft", saved);
  renderWithQueries(<Page />);
  const specimen = specimenRegion();
  // Its Full name box, by its name: a label or role query reads every label on the page.
  const name = region().querySelector<HTMLInputElement>('input[name="full-name"]')!;
  expect(name.value).toBe("");
  fireEvent.change(name, { target: { value: "Demo Visitor" } });
  fireEvent.input(name, { target: { value: "Demo Visitor" } });
  expect(specimen.queryByRole("button", { name: /clear saved answers/i })).toBeNull();
  expect(localStorage.getItem("twc-join-draft")).toBe(saved);
}, 45_000); // the whole showcase page again, and role queries by name across all of it: ~12 s alone, more under the full suite
