// @vitest-environment jsdom
// The showcase's application form is a specimen (audit A-54): it cannot submit, so it never ends on "Application
// received" for an application that went nowhere.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
// These checks read the older sections under the library, never its specimens: each wave adds thousands of elements
// that every label and role lookup would walk, so the page is drawn here without them (each has its own test).
vi.mock("@/showcase/library", async (orig) => ({ ...(await orig<typeof import("@/showcase/library")>()), library: [] }));
// The WebGL engine can't run in jsdom.
vi.mock("@/index", async (orig) => ({ ...(await orig<object>()), CurvedGallery: () => <div data-testid="gallery" /> }));

import { Route } from "@/routes/components";

const Page = Route.options.component as React.ComponentType;
afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("says it sends nothing, and a submit never reaches the form", () => {
  renderWithQueries(<Page />);
  const specimen = within(screen.getByRole("region", { name: "Application form specimen" }));
  expect(specimen.getByText(/this copy of the form sends nothing/i)).toBeTruthy();
  fireEvent.submit(specimen.getByRole("button", { name: /submit application/i }).closest("form")!);
  // The form's own handler would answer an empty submit with its "One more thing" alert, and a good one with
  // "Application received"; neither appears.
  expect(specimen.queryByRole("alert")).toBeNull();
  expect(specimen.queryByText(/application received/i)).toBeNull();
  expect(specimen.getByRole("button", { name: /submit application/i })).toBeTruthy();
});


it("leaves the visitor's saved application alone: it neither loads it nor writes over it", () => {
  const saved = JSON.stringify({ savedAt: Date.now(), values: { "full-name": ["Maya Chen"] } });
  localStorage.setItem("twc-join-draft", saved);
  renderWithQueries(<Page />);
  const specimen = within(screen.getByRole("region", { name: "Application form specimen" }));
  const name = specimen.getByRole("textbox", { name: /full name/i }) as HTMLInputElement;
  expect(name.value).toBe("");
  fireEvent.change(name, { target: { value: "Demo Visitor" } });
  fireEvent.input(name, { target: { value: "Demo Visitor" } });
  expect(specimen.queryByRole("button", { name: /clear saved answers/i })).toBeNull();
  expect(localStorage.getItem("twc-join-draft")).toBe(saved);
});
