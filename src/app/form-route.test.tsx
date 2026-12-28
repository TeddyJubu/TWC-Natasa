// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expectTied } from "@/test/field-errors";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));

import { Route } from "@/routes/f.$slug";
import { Route as Thanks } from "@/routes/f.$slug_.thanks";
import { DEMO_FORMS } from "@/features/forms/fixtures";
import type { PublicForm } from "@/features/forms/queries";
import type { Question } from "@/features/forms/schema";

afterEach(() => {
  cleanup();
  fake.reset();
  navigate.mockReset();
});

const rsvp: PublicForm = {
  slug: "salon-rsvp", name: "Salon RSVP (demo)", intro: "Made-up form for tests.\n\nTell us if you’re coming.", thanks: "Thank you — we’ve got your RSVP.",
  closed: null, questions: DEMO_FORMS[0]!.questions as Question[], version: 1, moved: false,
};
type Loader = (ctx: { params: { slug: string } }) => Promise<unknown>;
const load = (route: { options: { loader?: unknown } }, slug: string) => (route.options.loader as Loader)({ params: { slug } }).catch((e: unknown) => e);
const show = (form: PublicForm) => {
  vi.spyOn(Route, "useLoaderData").mockReturnValue(form as never);
  const Page = Route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};

describe("/f/$slug", () => {
  it("is a 404 for a name no form has, and 301s an old name to the current one", async () => {
    fake.results = [null];
    expect(isNotFound(await load(Route, "nope"))).toBe(true);
    fake.results = [{ ...rsvp, moved: true }];
    const moved = await load(Route, "salon-rsvp-old");
    expect(isRedirect(moved) && moved.options).toMatchObject({ to: "/f/$slug", params: { slug: "salon-rsvp" }, statusCode: 301 });
    fake.results = [{ ...rsvp, moved: true }];
    const thanks = await load(Thanks, "salon-rsvp-old");
    expect(isRedirect(thanks) && thanks.options).toMatchObject({ to: "/f/$slug/thanks", params: { slug: "salon-rsvp" } });
    expect(fake.calls).toEqual([["openFormFn", { slug: "nope" }], ["openFormFn", { slug: "salon-rsvp-old" }], ["openFormFn", { slug: "salon-rsvp-old" }]]);
  });

  const head = () => (Route.options.head as (c: { loaderData: PublicForm }) => {
    meta: Record<string, string>[];
    scripts: { async: boolean; src: string }[];
  })({ loaderData: rsvp });

  it("is noindex, titled with the form's name, and loads no third-party script", () => {
    vi.stubEnv("VITE_DOOP_SYNC", "");
    const { meta, scripts } = head();
    expect(meta).toEqual([{ title: "Salon RSVP (demo) — The Women’s Collective" }, { name: "robots", content: "noindex" }]);
    expect(scripts).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("loads the doop design sync only in a VITE_DOOP_SYNC=true build", () => {
    vi.stubEnv("VITE_DOOP_SYNC", "true");
    expect(head().scripts).toEqual([{ async: true, src: "https://doop.design/doop-sync.js?key=dk_43wWjXdIlAXKScXwf9wqhCzb" }]);
    vi.unstubAllEnvs();
  });

  it("shows a closed form's words and no questions", () => {
    show({ ...rsvp, closed: "This survey has closed.\n\nThank you to everyone.", questions: [] });
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Salon RSVP (demo)");
    expect(screen.getByText("This survey has closed.")).toBeTruthy();
    expect(screen.getByText("Thank you to everyone.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Send/ })).toBeNull();
  });

  it("gives a closed form no way into the unpublished site, and names an unknown one 'Page not found' in the tab", () => {
    show({ ...rsvp, closed: "Closed.", questions: [] });
    // The header and footer are the site's, their links behind the PIN (app-layout.test.tsx "bare chrome").
    expect(screen.queryAllByRole("link").filter((a) => !a.closest(".twc-footer, .twc-header")).map((a) => a.getAttribute("href"))).toEqual(["#main"]);
    const head = Route.options.head as (ctx: { loaderData?: unknown }) => { meta: { title?: string }[] };
    expect(head({}).meta[0]!.title).toBe("Page not found — The Women’s Collective");
  });

  it("reads an optional question as 'Label Optional' and asks a required pick-one for one option", () => {
    show(rsvp);
    expect(screen.getByLabelText("Anything else? Optional")).toBeTruthy();
    const coming = screen.getByRole("group", { name: "Are you coming?" });
    expect((coming.querySelector("input") as HTMLInputElement).validationMessage).toBe("Choose one option.");
    expect((screen.getByLabelText("Vegetarian") as HTMLInputElement).validationMessage).toBe("");
  });

  it("keeps a dropdown's answer when its choices change, and asks again when that answer was taken away", async () => {
    const day = (values: string[]): Question => ({ key: "day", type: "dropdown", label: "Which day?", required: true, choices: values.map((v) => ({ value: v.toLowerCase(), label: v })) });
    const form = { ...rsvp, questions: [day(["Friday", "Sunday"])] };
    show(form);
    const submit = () => fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    const select = () => screen.getByRole("combobox", { name: /Which day/ });
    chooseValue(select(), "sunday");
    fake.results = [new Refusal("Refused.", 400, "INVALID"), { ...form, questions: [day(["Friday", "Sunday", "Monday"])] }];
    submit();
    // Waits on the notice, never on the list: opening it changes the page, which would run the wait again without end.
    await screen.findByText(/This form has changed since you opened it/);
    expect(selectOptions(select()).map((o) => o.textContent)).toContain("Monday");
    expect(select().textContent).toContain("Sunday");
    fake.results = [new Refusal("Refused.", 400, "INVALID"), { ...form, questions: [day(["Friday", "Monday"])] }];
    submit();
    await waitFor(() => expect(select().textContent).toContain("Choose…"));
    expect(selectOptions(select()).map((o) => o.textContent)).not.toContain("Sunday");
  });

  it("shows her what she wrote for a question taken off meanwhile, to copy", async () => {
    const [name, story]: Question[] = [{ key: "name", type: "short", label: "Your name" }, { key: "story", type: "paragraph", label: "Your story" }];
    show({ ...rsvp, questions: [name, story] });
    fireEvent.change(screen.getByLabelText(/Your story/), { target: { value: "It began with clay." } });
    fake.results = [new Refusal("Changed.", 400, "BAD_REQUEST"), { ...rsvp, version: 2, questions: [name] }];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await screen.findByText(/This form has changed since you opened it/);
    expect(screen.queryByLabelText(/Your story/)).toBeNull();
    expect(screen.getByText(/It began with clay\./).textContent).toContain("Your story");
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await waitFor(() => expect(fake.calls.at(-1)).toMatchObject(["/api/forms/salon-rsvp", { version: 2 }]));
  });

  it("keeps what she typed when an admin made the question another kind meanwhile", async () => {
    const about = (type: Question["type"]): Question => ({ key: "about", type, label: "About you", required: true });
    show({ ...rsvp, questions: [about("short")] });
    fireEvent.change(screen.getByLabelText("About you"), { target: { value: "I make pots" } });
    fake.results = [new Refusal("Refused.", 400, "INVALID"), { ...rsvp, questions: [about("paragraph")] }];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await screen.findByText(/This form has changed since you opened it/);
    const field = screen.getByLabelText<HTMLTextAreaElement>("About you");
    expect([field.tagName, field.value]).toEqual(["TEXTAREA", "I make pots"]);
  });

  it("keeps the words of a choice she made, never its stored value, when the question now takes words", async () => {
    const day = (type: Question["type"]): Question => ({ key: "day", type, label: "Which day?", required: true, ...(type === "short" ? {} : { choices: [{ value: "c1", label: "Friday night" }, { value: "c2", label: "Sunday" }] }) });
    show({ ...rsvp, questions: [day("dropdown")] });
    chooseValue(screen.getByRole("combobox", { name: /Which day/ }), "c1");
    fake.results = [new Refusal("Refused.", 400, "INVALID"), { ...rsvp, questions: [day("short")] }];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await screen.findByText(/This form has changed since you opened it/);
    expect(screen.getByLabelText<HTMLInputElement>("Which day?").value).toBe("Friday night");
  });

  it("keeps a lone tick when the question now takes one answer, and asks again when she had ticked more", async () => {
    const day = (type: Question["type"]): Question => ({ key: "day", type, label: "Which day?", required: false, choices: [{ value: "c1", label: "Friday" }, { value: "c2", label: "Sunday" }] });
    const change = async (from: Question["type"], to: Question["type"], ticks: string[]) => {
      show({ ...rsvp, questions: [day(from)] });
      for (const t of ticks) fireEvent.click(screen.getByLabelText(t));
      fake.results = [new Refusal("Refused.", 400, "INVALID"), { ...rsvp, questions: [day(to)] }];
      fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
      await screen.findByText(/This form has changed since you opened it/);
      const on = to === "dropdown" ? screen.getByRole("combobox").textContent : [...document.querySelectorAll<HTMLInputElement>("input[name=day]:checked")].map((i) => `${i.type} ${i.value}`).join();
      cleanup();
      return on;
    };
    expect(await change("checkboxes", "radio", ["Friday"])).toBe("radio c1");
    expect(await change("checkboxes", "radio", ["Friday", "Sunday"])).toBe("");
    expect(await change("checkboxes", "dropdown", ["Sunday"])).toContain("Sunday");
    expect(await change("radio", "checkboxes", ["Sunday"])).toBe("checkbox c2");
  });

  it("draws a question an admin added meanwhile, keeping what she typed, when the answers are refused", async () => {
    show(rsvp);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Rosa Diaz" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "rosa@x.test" } });
    fireEvent.click(screen.getByLabelText("Maybe"));
    const added = { ...rsvp.questions[0]!, key: "city", label: "Your city" };
    fake.results = [new Refusal("Please answer “Your city”.", 400, "INVALID"), { ...rsvp, questions: [...rsvp.questions, added] }];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    fireEvent.change(await screen.findByLabelText("Your city"), { target: { value: "Queens" } });
    expect(screen.getByRole("alert").textContent).toContain("This form has changed since you opened it. What you wrote is still here");
    expect((screen.getByLabelText("Your name") as HTMLInputElement).value).toBe("Rosa Diaz");
    fake.results = [undefined];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(fake.calls.at(-1)).toMatchObject(["/api/forms/salon-rsvp", { answers: { name: "Rosa Diaz", city: "Queens", coming: "maybe" } }]);
  });

  it("labels every question, then sends only the answers and moves on to the thank-you page", async () => {
    show(rsvp);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
    expect(screen.getByText("Tell us if you’re coming.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: " Rosa Diaz " } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "Rosa@X.test" } });
    fireEvent.click(screen.getByLabelText("Maybe"));
    fireEvent.click(screen.getByLabelText("Vegan"));
    fireEvent.click(screen.getByLabelText("No nuts"));
    fake.results = [undefined];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/f/$slug/thanks", params: { slug: "salon-rsvp" } }));
    expect(fake.calls).toEqual([["/api/forms/salon-rsvp", {
      answers: { name: "Rosa Diaz", email: "Rosa@X.test", coming: "maybe", diet: ["vegan", "no-nuts"] }, honeypot: "", version: 1,
    }]]);
  });

  it("lists every problem at once, each tied to its question, and sends nothing", async () => {
    show(rsvp);
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "rosa@x" } });
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    const summary = await screen.findByRole("alert");
    expect(summary.textContent).toMatch(/Please fix 3 answers before sending/);
    expect(document.activeElement).toBe(summary);
    expectTied(screen.getByLabelText("Your name"), /Please answer this question/);
    expectTied(screen.getByLabelText("Email"), /Enter an email like name@example.com/);
    expectTied(screen.getByRole("group", { name: "Are you coming?" }), /Choose one option/);
    fireEvent.click(within(summary).getByRole("link", { name: "Email" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Email"));
    expect(fake.calls).toEqual([]);
  });

  it("shows the server's refusal and stays on the form", async () => {
    show(rsvp);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Rosa" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "rosa@x.test" } });
    fireEvent.click(screen.getByLabelText("Maybe"));
    fake.results = [new Error("We already have an answer from this email address for this form.")];
    fireEvent.submit(screen.getByRole("button", { name: /Send/ }).closest("form")!);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/already have an answer/));
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("/f/$slug/thanks", () => {
  it("shows the form's own thank-you words", () => {
    vi.spyOn(Thanks, "useLoaderData").mockReturnValue({ name: rsvp.name, thanks: "Thank you — we’ve got your RSVP.\n\nA person reads every answer." } as never);
    const Page = Thanks.options.component as React.ComponentType;
    renderWithQueries(<Page />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Salon RSVP (demo)");
    expect(screen.getByText("Thank you — we’ve got your RSVP.")).toBeTruthy();
    expect(screen.getByText("A person reads every answer.")).toBeTruthy();
  });
});
