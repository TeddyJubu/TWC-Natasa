// @vitest-environment jsdom
// Custom forms (/f/<slug>): the dropdown, url, number, date and phone question kinds render working controls,
// check their answers in the UI, and send them through the form.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { expectTied } from "@/test/field-errors";
import { fake } from "@/test/fake-fns";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));

import { Route } from "@/routes/f.$slug";
import type { PublicForm } from "@/features/forms/queries";
import type { Question } from "@/features/forms/schema";

afterEach(() => {
  cleanup();
  fake.reset();
  navigate.mockReset();
});

const form: PublicForm = {
  slug: "kinds-check", name: "Kinds check", intro: "All kinds.", thanks: "Thanks!",
  closed: null, version: 1, moved: false,
  questions: [
    { key: "name", type: "short", label: "Your name", required: true },
    { key: "source", type: "dropdown", label: "How did you hear about us?", required: true, choices: [{ value: "friend", label: "A friend" }, { value: "press", label: "Press" }] },
    { key: "website", type: "url", label: "Your website", required: true },
    { key: "years", type: "number", label: "Years in business", required: true },
    { key: "birthday", type: "date", label: "Birthday", required: true },
    { key: "phone", type: "phone", label: "Phone", required: true },
  ] satisfies Question[],
};

const show = (f: PublicForm = form) => {
  vi.spyOn(Route, "useLoaderData").mockReturnValue(f as never);
  const Page = Route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};
const send = () => fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);

describe("custom form question kinds", () => {
  it("renders a working control for dropdown, url, number, date and phone", () => {
    show();
    const source = screen.getByRole("combobox", { name: "How did you hear about us?" });
    expect(selectOptions(source).map((o) => [o.dataset.value, o.textContent])).toEqual([["", "Choose…"], ["friend", "A friend"], ["press", "Press"]]);
    const website = screen.getByLabelText("Your website") as HTMLInputElement;
    expect([website.tagName, website.type]).toEqual(["INPUT", "url"]);
    const years = screen.getByLabelText("Years in business") as HTMLInputElement;
    expect([years.tagName, years.type, years.getAttribute("inputmode")]).toEqual(["INPUT", "text", "decimal"]);
    const birthday = screen.getByLabelText("Birthday") as HTMLInputElement;
    expect([birthday.tagName, birthday.type]).toEqual(["INPUT", "date"]);
    const phone = screen.getByLabelText("Phone") as HTMLInputElement;
    expect([phone.tagName, phone.type, phone.autocomplete]).toEqual(["INPUT", "tel", "tel"]);
  });

  it("checks every kind before sending and ties each problem to its field", async () => {
    show();
    send();
    const summary = await screen.findByRole("alert");
    expect(summary.textContent).toMatch(/Please fix 6 answers before sending/);
    expectTied(screen.getByLabelText("Your name"), /Please answer/);
    // The dropdown is a form control of its own, so the browser's own words come first for an empty one.
    expectTied(screen.getByRole("combobox", { name: "How did you hear about us?" }), /Please answer this question/);
    expectTied(screen.getByLabelText("Your website"), /Please answer/);
    expectTied(screen.getByLabelText("Years in business"), /Please answer/);
    expectTied(screen.getByLabelText("Birthday"), /Please answer/);
    expectTied(screen.getByLabelText("Phone"), /Please answer/);
    expect(fake.calls).toEqual([]);
  });

  it("explains a bad url, number and phone, then sends every answer to the thank-you page", async () => {
    show();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Rosa" } });
    chooseValue(screen.getByRole("combobox", { name: "How did you hear about us?" }), "friend");
    fireEvent.change(screen.getByLabelText("Your website"), { target: { value: "example.com" } });
    fireEvent.change(screen.getByLabelText("Years in business"), { target: { value: "three" } });
    fireEvent.change(screen.getByLabelText("Birthday"), { target: { value: "1990-04-01" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "call me" } });
    send();
    expectTied(screen.getByLabelText("Your website"), /Enter a full web address, starting with https:\/\//);
    expectTied(screen.getByLabelText("Years in business"), /should be a number/);
    expectTied(screen.getByLabelText("Phone"), /should be a phone number/);
    expect(fake.calls).toEqual([]);

    fireEvent.change(screen.getByLabelText("Your website"), { target: { value: "https://rosa.example" } });
    fireEvent.change(screen.getByLabelText("Years in business"), { target: { value: "3.5" } });
    fireEvent.change(screen.getByLabelText("Phone"), { target: { value: "+1 (718) 555-0100" } });
    fake.results = [undefined];
    send();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/f/$slug/thanks", params: { slug: "kinds-check" } }));
    expect(fake.calls).toEqual([["/api/forms/kinds-check", {
      answers: { name: "Rosa", source: "friend", website: "https://rosa.example", years: "3.5", birthday: "1990-04-01", phone: "+1 (718) 555-0100" },
      honeypot: "", version: 1,
    }]]);
  });
});
