// @vitest-environment jsdom
import { PRICE, usd } from "@/features/membership/plans";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";

vi.mock("@/features/applications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));

import { Route } from "@/routes/join";
import { GUIDELINES } from "@/features/applications/schema";

const Page = Route.options.component as React.ComponentType;
const openState = { kind: "application" as const, open: true, closed: null as string | null };
beforeEach(() => {
  localStorage.clear();
  vi.spyOn(Route, "useLoaderData").mockReturnValue(openState as never);
  vi.spyOn(Route, "useSearch").mockReturnValue({ area: "north-brooklyn", plan: "member" } as never);
});
afterEach(() => {
  cleanup();
  fake.reset();
  navigate.mockReset();
});

function deferred() {
  let resolve!: (r: unknown) => void;
  const promise = new Promise<unknown>((r) => (resolve = r));
  return { promise, resolve };
}

const ok = null;
/**
 * The control a `<label>` names, like `getByLabelText` (exact string or regex on the label's text, and
 * more than one match is an error) but in one pass over the labels. `getByLabelText` costs ~0.4 s per call
 * on this ~110-label form under jsdom, so filling it took ~10 s idle and over 20 s under load, and a
 * timed-out test left an act() open that blanked the renders of the tests after it.
 * Controls named only by aria-label/aria-labelledby fall back to `getByLabelText`.
 */
function byLabel(label: RegExp | string): HTMLElement {
  const matches = [...document.querySelectorAll("label")].filter((l) => {
    const text = (l.textContent ?? "").replace(/\s+/g, " ").trim();
    return l.control && (typeof label === "string" ? text === label : label.test(text));
  });
  if (matches.length > 1) throw new Error(`More than one control is labelled ${label}`);
  return matches[0]?.control ?? screen.getByLabelText(label);
}
const field = (label: RegExp) => byLabel(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const check = (label: string) => fireEvent.click(byLabel(label));
const submitButton = () => screen.getByRole("button", { name: /submit application/i }) as HTMLButtonElement;
const inserts = () => fake.calls.filter(([name]) => name === "/api/applications");
/** The live /join moves on to its own thank-you page once the application is in. */
const thanks = () => (navigate.mock.calls.length ? navigate : null);
/** Her email rides along in the history state (for the thanks page's login button), never in the URL. */
const sentToThanks = () => waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/join/thanks", state: { applicantEmail: "rosa@x.test", applicantName: "Rosa Diaz" } }));
// Mutations call their server function asynchronously; let that settle.
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

/** Fills only the fields the form requires (the date starts on today, and the newsletter starts unanswered). */
function fillMinimum() {
  type(/^full name$/i, "Rosa Diaz");
  type(/^email address$/i, "rosa@x.test");
  type(/^phone number$/i, "718-555-0100");
  fireEvent.change(byLabel(/where are you based/i), { target: { value: "Williamsburg" } });
  check("I live here");
  type(/professional title or role/i, "Baker");
  type(/tell us about yourself and your work/i, "I bake bread for the block.");
  check("Food and hospitality");
  check("Referrals");
  type(/your ideal referral or connection/i, "Cafés that need a wholesale baker.");
  check("Give referrals");
  GUIDELINES.forEach(check);
  type(/electronic signature/i, "Rosa Diaz");
  fireEvent.click(byLabel(/by submitting, i confirm/i));
}

const renderSignedOut = () => renderWithQueries(<Page />, [[["applicant"], null]]);

describe("/join", () => {
  it("no longer says membership is free until a date", () => {
    renderSignedOut();
    expect(screen.queryByText(/Membership is free until|1 January 2027; nothing/)).toBeNull();
  });

  it("moves on to /join/thanks only after the insert resolves", async () => {
    const insert = deferred();
    fake.results = [insert.promise];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await settle();

    expect(inserts()).toEqual([["/api/applications", expect.objectContaining({ fullName: "Rosa Diaz", email: "rosa@x.test", neighborhood: "Williamsburg" }),
      { "Idempotency-Key": expect.stringMatching(/^[0-9a-f-]{32,36}$/) }]]);
    expect(thanks()).toBeNull();
    // aria-disabled, not disabled, so focus stays on the button while sending.
    expect(submitButton().getAttribute("aria-disabled")).toBe("true");
    expect(submitButton().disabled).toBe(false);

    await act(async () => insert.resolve(ok));
    await sentToThanks();
    expect(navigate.mock.calls[0]![0]).not.toHaveProperty("search"); // the address never goes in the URL
    // The login is offered on the thanks page, not on /join.
    expect(screen.queryByRole("link", { name: /create your login/i })).toBeNull();
  });

  describe("the thank-you page", () => {
    const showThanks = async () => {
      const { Route: Thanks } = await import("@/routes/join_.thanks");
      const ThanksPage = Thanks.options.component as React.ComponentType;
      return renderWithQueries(<ThanksPage />);
    };
    afterEach(() => window.history.replaceState(null, ""));

    it("says the application is in, then what happens next, true facts only", async () => {
      await showThanks();
      expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Thank you for applying.");
      expect(screen.getByText("We’ve received your application and we’ll be in touch.")).toBeTruthy();
      const next = screen.getByRole("region", { name: "What happens next" });
      expect(within(next).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        "01The collective reads every application and replies by email.",
        "02Once you’re approved, we send a welcome email, and your member card, events and the members’ directory open to you.",
        "03You can create your login now, with the email you applied with.",
      ]);
      // Nothing undecided: no review time, price or payment.
      expect(next.textContent).not.toMatch(/\bdays?\b|\bweeks?\b|\$|\bpa(y|id)|\bfees?\b|\bprices?\b|\bfree\b/i);
    });

    it("links only to Create account besides the site's chrome, with her email and name in the history state, not the URL", async () => {
      window.history.replaceState({ applicantEmail: "rosa@x.test", applicantName: "Rosa Diaz" }, "");
      await showThanks();
      const login = screen.getByRole("link", { name: /create your login/i });
      await waitFor(() => expect(login.getAttribute("data-state")).toBe(JSON.stringify({ applicantEmail: "rosa@x.test", applicantName: "Rosa Diaz" })));
      expect(login.getAttribute("href")).toBe("/auth?mode=signup");
      // The header and footer are the site's, their links loading from the server (app-layout.test.tsx "bare chrome").
      expect(screen.queryAllByRole("link").filter((a) => !a.closest(".twc-footer, .twc-header")).map((a) => a.getAttribute("href"))).toEqual(["#main", "/auth?mode=signup"]);
    });

    it("signed in, she has a login already: the last step is her account, never another sign-up", async () => {
      const { Route: Thanks } = await import("@/routes/join_.thanks");
      const ThanksPage = Thanks.options.component as React.ComponentType;
      renderWithQueries(<ThanksPage />, [[["applicant"], { fullName: "Rosa Diaz", email: "rosa@x.test" }]]);
      expect(screen.getByRole("link", { name: "Go to your account" }).getAttribute("href")).toBe("/account");
      expect(screen.queryByText(/create your login/i)).toBeNull();
    });

    it("without a handed-on email still offers Create account, with nothing to prefill", async () => {
      await showThanks();
      const login = screen.getByRole("link", { name: /create your login/i });
      expect(login.getAttribute("href")).toBe("/auth?mode=signup");
      expect(login.hasAttribute("data-state")).toBe(false);
    });
  });

  it("an insert error shows an alert, keeps the form and its values, and Retry resubmits", async () => {
    fake.results = [new Error("Some details aren’t valid."), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/couldn’t send your application/i);
    expect(thanks()).toBeNull();
    expect(field(/^full name$/i).value).toBe("Rosa Diaz");
    expect(field(/^email address$/i).value).toBe("rosa@x.test");
    expect(submitButton().disabled).toBe(false);

    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
    await sentToThanks();
    const [first, second] = inserts();
    expect(second).toEqual(first);
  });

  describe("a refusal (audit A-25): the server's sentence, and Retry only where sending again can work", () => {
    it.each([
      [410, "CLOSED", "Applications are closed right now."],
      [413, "TOO_LARGE", "That’s more than we can take in one application."],
      [429, "RATE_LIMITED", "Too many applications from here. Please try again later."],
      [400, "INVALID", "Some details aren’t valid."],
    ])("%i %s: says so, keeps her answers, and offers no Retry", async (status, code, sentence) => {
      fake.results = [new Refusal(sentence, status, code)];
      renderSignedOut();
      fillMinimum();
      fireEvent.click(submitButton());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(sentence);
      expect(alert.textContent).toMatch(/your answers are still here/i);
      expect(within(alert).queryByRole("button", { name: /retry/i })).toBeNull();
      expect(field(/^email address$/i).value).toBe("rosa@x.test");
      expect(submitButton().disabled).toBe(false); // she can change what was refused and send again
      expect(thanks()).toBeNull();
    });

    it.each([
      [0, "NETWORK", "We couldn’t reach the server. Check your connection and try again.", /couldn’t reach the server/i],
      [500, "INTERNAL", "Something went wrong. Please try again.", /couldn’t send your application/i],
      [502, "UNAVAILABLE", "Something went wrong. Please try again.", /couldn’t send your application/i],
    ])("%i %s: offers Retry, which sends again", async (status, code, sentence, shown) => {
      fake.results = [new Refusal(sentence, status, code), ok];
      renderSignedOut();
      fillMinimum();
      fireEvent.click(submitButton());
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toMatch(shown);
      fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
      await sentToThanks();
      expect(inserts()).toHaveLength(2);
    });
  });

  it("Retry re-reads the form, so an edit made after the failure is what gets sent", async () => {
    fake.results = [new Error("network"), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    const alert = await screen.findByRole("alert");
    type(/professional title or role/i, "Pastry chef");
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
    await sentToThanks();
    const [first, second] = inserts() as [string, { answers: { role: string } }, Record<string, string>][];
    expect(first[1].answers.role).toBe("Baker");
    expect(second[1].answers.role).toBe("Pastry chef");
    // Still the same send: if the first one was stored after all, the server answers this one as it did that.
    expect(second[2]["Idempotency-Key"]).toBe(first[2]["Idempotency-Key"]);
  });

  it("a reload after a lost answer sends again under the same key", async () => {
    fake.results = [new Error("network"), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await screen.findByRole("alert");
    cleanup();
    localStorage.removeItem("twc-join-draft"); // filled in again below, not restored: a box ticked twice is unticked
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    const [first, second] = inserts() as [string, unknown, Record<string, string>][];
    expect(second[2]["Idempotency-Key"]).toBe(first[2]["Idempotency-Key"]);
    expect(localStorage.getItem("twc-join-sends")).toBeNull();
  });

  it("a retry under another email is another application, under a new key, and /join/thanks gets that email", async () => {
    fake.results = [new Error("network"), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    const alert = await screen.findByRole("alert");
    type(/^email address$/i, "rosa.d@x.test");
    fireEvent.click(within(alert).getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/join/thanks", state: { applicantEmail: "rosa.d@x.test", applicantName: "Rosa Diaz" } }));
    const [first, second] = inserts() as [string, { email: string }, Record<string, string>][];
    expect(second[1].email).toBe("rosa.d@x.test");
    expect(second[2]["Idempotency-Key"]).not.toBe(first[2]["Idempotency-Key"]);
  });

  it("going back to an earlier email goes back to its key, so a send stored under it can't be stored again", async () => {
    fake.results = [new Error("network"), new Error("network"), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await screen.findByRole("alert");
    type(/^email address$/i, "rosa.d@x.test");
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(inserts()).toHaveLength(2));
    await waitFor(() => expect(submitButton().form!.getAttribute("aria-busy")).toBe("false"));
    type(/^email address$/i, "Rosa@x.test");
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: /retry/i }));
    await waitFor(() => expect(inserts()).toHaveLength(3));
    const [first, second, third] = inserts() as [string, unknown, Record<string, string>][];
    expect(second[2]["Idempotency-Key"]).not.toBe(first[2]["Idempotency-Key"]);
    expect(third[2]["Idempotency-Key"]).toBe(first[2]["Idempotency-Key"]);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ to: "/join/thanks" })));
  });

  it("stays closed after a stored send, so a click before the page moves on sends nothing (audit A-41)", async () => {
    fake.results = [ok, ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    // navigate is a stub here, so the form is still on the page, as it is when the router keeps it mounted.
    fireEvent.click(submitButton());
    fireEvent.submit(submitButton().form!);
    await settle();
    expect(inserts()).toHaveLength(1);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("a parser error is announced in a focused alert naming the field, and clears when the form changes", async () => {
    renderSignedOut();
    fillMinimum();
    type(/^phone number$/i, "   "); // passes native `required`, fails the parser
    fireEvent.click(submitButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/phone number/i);
    expect(document.activeElement).toBe(alert);
    expect(inserts()).toEqual([]);
    type(/^phone number$/i, "718-555-0100");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a second submit while the first is pending is ignored", async () => {
    const insert = deferred();
    fake.results = [insert.promise, ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(submitButton());
    fireEvent.submit(submitButton().form!);
    await settle();
    expect(inserts()).toHaveLength(1);
    await act(async () => insert.resolve(ok));
    await sentToThanks();
    expect(inserts()).toHaveLength(1);
  });

  it("prefills name and email for a signed-in applicant", async () => {
    fake.results = [{ email: "rosa@x.test", fullName: "Rosa Diaz" }];
    renderWithQueries(<Page />);
    await waitFor(() => expect(field(/^email address$/i).value).toBe("rosa@x.test"));
    expect(field(/^full name$/i).value).toBe("Rosa Diaz");
  });

  // Devin on #288: a sign-out in another tab resets the query cache, and this page stays open.
  it("takes back what it filled in once she signs out, and never keeps it in the draft on this device", async () => {
    const { queryClient } = renderWithQueries(<Page />, [[["applicant"], { email: "rosa@x.test", fullName: "Rosa Diaz" }]]);
    expect([field(/^full name$/i).value, field(/^email address$/i).value]).toEqual(["Rosa Diaz", "rosa@x.test"]);
    const draft = () => (JSON.parse(localStorage.getItem("twc-join-draft")!) as { values: Record<string, string[]> }).values;
    type(/professional title or role/i, "Baker");
    expect(draft()).not.toHaveProperty("full-name");
    expect(draft()).not.toHaveProperty("email");
    type(/^full name$/i, "Rosie Diaz"); // her own now
    expect(draft()["full-name"]).toEqual(["Rosie Diaz"]);
    act(() => { queryClient.setQueryData(["applicant"], null); });
    await waitFor(() => expect(field(/^email address$/i).value).toBe(""));
    expect(field(/^full name$/i).value).toBe("Rosie Diaz");
    expect(field(/professional title or role/i).value).toBe("Baker");
  });

  it("never overwrites what the applicant already typed", async () => {
    const session = deferred();
    fake.results = [session.promise];
    renderWithQueries(<Page />);
    type(/^full name$/i, "Rosie");
    await act(async () => session.resolve({ email: "rosa@x.test", fullName: "Rosa Diaz" }));
    await waitFor(() => expect(field(/^email address$/i).value).toBe("rosa@x.test"));
    expect(field(/^full name$/i).value).toBe("Rosie");
  });

  it("a filled honeypot is sent to the server, which decides; the page thanks her as usual", async () => {
    fake.results = [ok];
    renderSignedOut();
    fillMinimum();
    const trap = document.querySelector<HTMLInputElement>('input[name="fax-number"]')!;
    expect(trap.tabIndex).toBe(-1);
    expect(trap.autocomplete).toBe("off");
    expect(trap.closest("[aria-hidden='true']")).not.toBeNull();
    fireEvent.change(trap, { target: { value: "555-0199" } });
    fireEvent.click(submitButton());
    await sentToThanks();
    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]![1]).toMatchObject({ honeypot: "555-0199" });
    // Whoever filled it (a browser's autofill too) keeps her draft: the server stored nothing.
    expect(localStorage.getItem("twc-join-draft")).not.toBeNull();
  });

  it("an empty honeypot inserts as usual", async () => {
    fake.results = [ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    expect(inserts()).toHaveLength(1);
    expect(JSON.stringify(inserts())).not.toMatch(/fax-number/);
    expect(JSON.stringify(inserts())).not.toMatch(/honeypot/);
  });

  it("a required group left empty blocks submit with its error and never inserts", async () => {
    renderSignedOut();
    fillMinimum();
    check("Give referrals"); // unchecks the only member-support answer
    fireEvent.click(submitButton());
    await settle();

    const group = screen.getByRole("group", { name: /how would you like to support other members/i });
    expect(within(group).getByText(/choose at least one option/i)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(/how would you like to support other members/i);
    expect(inserts()).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("shows every error at once in a focused summary whose links reach each field", async () => {
    renderSignedOut();
    fireEvent.click(submitButton());
    const summary = await screen.findByRole("alert");
    expect(document.activeElement).toBe(summary);
    expect(summary.textContent).toMatch(/Please fix \d+ answers/);
    for (const question of [/^Full name/, /^Email address/, /^Industry/, /^Electronic signature/, /^I will treat members/, /^By submitting/]) {
      expect(within(summary).getByRole("link", { name: question })).toBeTruthy();
    }
    const name = field(/^full name$/i);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toMatch(/answer this question/i);
    fireEvent.click(within(summary).getByRole("link", { name: /^Electronic signature/ }));
    expect(document.activeElement).toBe(field(/electronic signature/i));

    type(/^full name$/i, "Rosa Diaz");
    expect(field(/^full name$/i).getAttribute("aria-invalid")).toBeNull();
    expect(within(screen.getByRole("alert")).queryByRole("link", { name: /^Full name/ })).toBeNull();
    expect(inserts()).toEqual([]);
  });

  it("starts the date on today and refuses an impossible one", async () => {
    renderSignedOut();
    const date = field(/^date$/i);
    const now = new Date();
    expect(date.value).toBe(new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10));
    expect(date.max).toBe(date.value);
    fillMinimum();
    fireEvent.change(date, { target: { value: "2020-01-01" } });
    fireEvent.click(submitButton());
    expect((await screen.findByRole("alert")).textContent).toMatch(/today’s date/);
    expect(inserts()).toEqual([]);
  });

  it("leaves the newsletter unanswered, and a sent application doesn't subscribe", async () => {
    fake.results = [ok];
    renderSignedOut();
    const group = screen.getByRole("group", { name: /receive news/i });
    expect(within(group).getAllByRole("radio").some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
    expect(screen.queryByLabelText(/I consent to receive collective email/)).toBeNull();
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    const [[, sent]] = inserts() as [string, { answers: { newsletter: unknown } }][];
    expect(sent.answers.newsletter).toEqual({ subscribe: false });
  });
});

describe("/join draft", () => {
  const saved = () => JSON.parse(localStorage.getItem("twc-join-draft") ?? "null") as { values: Record<string, string[]> } | null;

  it("survives a reload, follow-ups included, but never the signature, date, newsletter or a consent", async () => {
    renderSignedOut();
    fillMinimum();
    fireEvent.click(within(screen.getByRole("group", { name: /sponsor or community partner/i })).getByRole("radio", { name: "Yes" }));
    type(/describe your interest/i, "Hosting a bread class.");
    chooseValue(field(/how did you hear about us/i), "Word of mouth");
    fireEvent.click(within(screen.getByRole("group", { name: /receive news/i })).getByRole("radio", { name: "Yes" }));
    expect(Object.keys(saved()!.values)).not.toEqual(expect.arrayContaining(["signature"]));
    for (const name of ["signature", "date", "newsletter", "newsletter-consent", "guidelines", "final-confirmation", "fax-number", "area"]) {
      expect(saved()!.values[name]).toBeUndefined();
    }
    cleanup();

    renderSignedOut();
    await waitFor(() => expect(document.querySelector<HTMLInputElement>('input[name="full-name"]')!.value).toBe("Rosa Diaz"));
    expect(field(/describe your interest/i).value).toBe("Hosting a bread class.");
    expect(field(/how did you hear about us/i).textContent).toContain("Word of mouth");
    expect((byLabel("Food and hospitality") as HTMLInputElement).checked).toBe(true);
    expect(field(/electronic signature/i).value).toBe("");
    expect((byLabel(/by submitting, i confirm/i) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByLabelText(/I consent to receive collective email/)).toBeNull();
    expect(screen.getByText(/Your saved answers are back/)).toBeTruthy();
  }, 20_000); // Fills and re-renders the whole form twice.

  it("comes back under the other area, so switching area and reloading loses nothing", async () => {
    renderSignedOut();
    type(/^full name$/i, "Rosa Diaz");
    cleanup();
    vi.spyOn(Route, "useSearch").mockReturnValue({ area: "queens", plan: "member" } as never);
    renderSignedOut();
    await waitFor(() => expect(field(/^full name$/i).value).toBe("Rosa Diaz"));
    expect((document.querySelector("input[name=area]") as HTMLInputElement).value).toBe("queens");
  });

  it("clears on a second press, from the device and the form", async () => {
    renderSignedOut();
    type(/^full name$/i, "Rosa Diaz");
    fireEvent.click(screen.getByRole("button", { name: "Clear saved answers" }));
    expect(saved()).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /press again/i }));
    await waitFor(() => expect(field(/^full name$/i).value).toBe(""));
    expect(saved()).toBeNull();
    expect(document.activeElement).toBe(field(/^full name$/i));
  });

  it("Clear does nothing while a send is out, so the answers it sent stay on screen", async () => {
    const insert = deferred();
    fake.results = [insert.promise];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Clear saved answers" }));
    fireEvent.click(screen.getByRole("button", { name: /press again/i }));
    await settle();
    expect(field(/^full name$/i).value).toBe("Rosa Diaz");
    expect(saved()).not.toBeNull();
    await act(async () => insert.resolve(ok));
    await sentToThanks();
  });

  it("a cleared draft is a new application, sent under a new key", async () => {
    fake.results = [new Error("network"), ok];
    renderSignedOut();
    fillMinimum();
    fireEvent.click(submitButton());
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Clear saved answers" }));
    fireEvent.click(screen.getByRole("button", { name: /press again/i }));
    await waitFor(() => expect(field(/^full name$/i).value).toBe(""));
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    const [first, second] = inserts() as [string, unknown, Record<string, string>][];
    expect(second[2]["Idempotency-Key"]).not.toBe(first[2]["Idempotency-Key"]);
  }, 20_000); // Fills the whole form twice.

  it("is removed once the application is sent", async () => {
    fake.results = [ok];
    renderSignedOut();
    fillMinimum();
    expect(saved()).not.toBeNull();
    fireEvent.click(submitButton());
    await sentToThanks();
    expect(saved()).toBeNull();
  });

  it("keeps working when storage is unavailable, and says so", async () => {
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("denied", "SecurityError"); });
    fake.results = [ok];
    renderSignedOut();
    expect(await screen.findByText(/can’t save a draft/)).toBeTruthy();
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    blocked.mockRestore();
  });
});

describe("/join neighborhoods", () => {
  it("takes a typed neighborhood, and asks about North Brooklyn", () => {
    renderSignedOut();
    const input = byLabel(/where are you based/i) as HTMLInputElement;
    expect([input.tagName, input.required, input.maxLength]).toEqual(["INPUT", true, 60]);
    expect(screen.getByRole("group", { name: /connection to North Brooklyn/i })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /connection to Queens/i })).toBeNull();
  });
});

describe("plain /join", () => {
  it("asks for the area first: all five areas, no form and no assumed answer", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({} as never);
    renderSignedOut();
    expect(screen.getByRole("heading", { name: "Which area is yours?", level: 2 })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^North Brooklyn(?! Women)/ })).toBeTruthy(); // not the footer's constellations line
    expect(screen.getByRole("link", { name: /^Queens/ })).toBeTruthy();
    for (const name of ["Brownstone Brooklyn", "Uptown Manhattan", "Downtown Manhattan"]) {
      expect(screen.getByRole("link", { name: new RegExp(`^${name}(?! Women)`) }).getAttribute("href")).toContain("area=");
    }
    expect(document.querySelector("input[name=area]")).toBeNull();
    expect(screen.queryByRole("button", { name: /submit application/i })).toBeNull();
    expectNoSkippedHeadings();
  });

  it("shows the three steps, the one she is on marked, with what she has answered", () => {
    const steps = () => within(screen.getByRole("list", { name: "Steps to join" })).getAllByRole("listitem").filter((li) => li.parentElement!.classList.contains("twc-jsteps"));
    const on = () => steps().map((li) => li.getAttribute("aria-current"));
    for (const [search, current] of [[{}, 0], [{ area: "queens" }, 1], [{ area: "queens", plan: "member" }, 2]] as const) {
      vi.spyOn(Route, "useSearch").mockReturnValue(search as never);
      renderSignedOut();
      expect(on()).toEqual([0, 1, 2].map((i) => (i === current ? "step" : null)));
      if (current) expect(steps()[0]!.querySelector("b")!.textContent).toBe("Queens");
      cleanup();
    }
  });

  it("the progress bar's section names go to each section, focus and all", () => {
    renderSignedOut();
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole("link", { name: "Go to Community" }));
    expect(document.activeElement).toBe(screen.getByRole("group", { name: "Find your people." }));
  });

  it("names the chosen area above the form and offers the others", () => {
    renderSignedOut();
    expect(within(screen.getByRole("main")).getByText("North Brooklyn").tagName).toBe("B");
    expect(screen.getByRole("link", { name: "Switch to Queens" })).toBeTruthy();
  });
});

describe("/join?area=queens", () => {
  it("takes a typed neighborhood, asks about Queens and sends its area", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ area: "queens", plan: "member" } as never);
    renderSignedOut();
    expect(byLabel(/where are you based/i).tagName).toBe("INPUT");
    expect(screen.getByRole("group", { name: /connection to Queens/i })).toBeTruthy();
    expect((document.querySelector("input[name=area]") as HTMLInputElement).value).toBe("queens");
  });

  it.each([["brownstone-brooklyn", "Brownstone Brooklyn"], ["uptown-manhattan", "Uptown Manhattan"], ["downtown-manhattan", "Downtown Manhattan"]])(
    "/join?area=%s asks about %s and carries its area in the form (stored: application-alert.test.ts)",
    (id, name) => {
      vi.spyOn(Route, "useSearch").mockReturnValue({ area: id, plan: "member" } as never);
      renderSignedOut();
      expect(screen.getByRole("group", { name: new RegExp(`connection to ${name}`, "i") })).toBeTruthy();
      expect((document.querySelector("input[name=area]") as HTMLInputElement).value).toBe(id);
      expect((Route.options.validateSearch as (raw: Record<string, unknown>) => unknown)({ area: id })).toEqual({ area: id });
    },
  );

  it("drops an unknown area from the address", () => {
    const validate = Route.options.validateSearch as (raw: Record<string, unknown>) => unknown;
    expect(validate({ area: "queens" })).toEqual({ area: "queens" });
    expect(validate({ area: "mars" })).toEqual({});
  });
});

describe("/join's plan step (Tiers spec §7 step 2)", () => {
  const validate = Route.options.validateSearch as (raw: Record<string, unknown>) => unknown;

  it("comes after the constellation: Guest, Member and Business with price and terms, and no form yet", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ area: "uptown-manhattan" } as never);
    renderSignedOut();
    expect(screen.getByRole("heading", { name: "Choose your plan", level: 2 })).toBeTruthy();
    expect(screen.getByText(/your first payment is taken when you’re approved/i)).toBeTruthy();
    expect(screen.getByText(/an application is a request, not a confirmed place/i)).toBeTruthy();
    const plans = within(screen.getByRole("region", { name: "Choose your plan" }));
    for (const plan of ["guest", "member", "business"]) {
      expect(plans.getByRole("link", { name: new RegExp(`^${plan}`, "i") }).getAttribute("href")).toContain(`plan=${plan}`);
    }
    // Prices from plans.ts, the one place they live.
    expect(plans.getByRole("link", { name: /^member/i }).textContent).toContain(`${usd(PRICE.member.year)} a year. The whole directory, and your own constellation’s chat rooms and feed.`);
    expect(plans.getByRole("link", { name: /^business/i }).textContent).toContain(`${usd(PRICE.business.year)} a year`);
    expect(screen.getByRole("region", { name: "Choose your plan" }).textContent).not.toMatch(/a month|nonprofit/i);
    expect(screen.queryByRole("button", { name: /submit application/i })).toBeNull();
    expectNoSkippedHeadings();
  });

  it("a plan chosen first (a pricing column's button) is kept while she picks her constellation", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ plan: "business" } as never);
    renderSignedOut();
    expect(screen.getByRole("heading", { name: "Which area is yours?" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Queens/ }).getAttribute("href")).toMatch(/area=queens.*plan=business|plan=business.*area=queens/);
  });

  it("the area step finds her constellation from a zip code, keeping a plan chosen first", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ plan: "member" } as never);
    renderSignedOut();
    fireEvent.change(screen.getByLabelText("Your zip code"), { target: { value: "11222" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    expect(screen.getByRole("status").textContent).toMatch(/11222 is in North Brooklyn/);
    expect(screen.getByRole("link", { name: "Join North Brooklyn" }).getAttribute("href")).toMatch(/area=north-brooklyn.*plan=member|plan=member.*area=north-brooklyn/);
    expectNoSkippedHeadings();
  });

  it("Guest is no application: its own page with the newsletter sign-up, even while applications are paused", () => {
    vi.spyOn(Route, "useSearch").mockReturnValue({ area: "queens", plan: "guest" } as never);
    vi.spyOn(Route, "useLoaderData").mockReturnValue({ kind: "application", open: false, closed: "Paused until spring." } as never);
    renderSignedOut();
    expect(screen.getByRole("heading", { name: "Join as a guest.", level: 1 })).toBeTruthy();
    expect(screen.queryByText(/membership application/i)).toBeNull();
    expect(screen.getByRole("button", { name: /sign me up/i })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /submit application/i })).toBeNull();
    expect(document.querySelector("input[name=plan]")).toBeNull();
  });

  it("Business: names the plan above the form, offers Member, and sends the plan with her answers", async () => {
    fake.results = [ok];
    vi.spyOn(Route, "useSearch").mockReturnValue({ area: "north-brooklyn", plan: "business" } as never);
    renderSignedOut();
    expect(screen.getByText("Business").tagName).toBe("B");
    expect(screen.getByRole("link", { name: /^Switch to Member, / }).getAttribute("href")).toMatch(/area=north-brooklyn.*plan=member/);
    fillMinimum();
    fireEvent.click(submitButton());
    await sentToThanks();
    const [[, body]] = inserts() as [string, { answers: { plan?: string; area?: string } }][];
    expect(body.answers).toMatchObject({ plan: "business", area: "North Brooklyn" });
  });

  it("shuts the plan list once another plan is picked from it", () => {
    const search = vi.spyOn(Route, "useSearch").mockReturnValue({ area: "queens", plan: "member" } as never);
    const { rerender, queryClient } = renderSignedOut();
    const step = () => screen.getByRole("list", { name: "Steps to join" }).children[1]!.querySelector("details")!;
    step().open = true;
    search.mockReturnValue({ area: "queens", plan: "business" } as never);
    rerender(<QueryClientProvider client={queryClient}><Page /></QueryClientProvider>);
    expect(step().querySelector("summary")!.textContent).toContain("Business");
    expect(step().open).toBe(false);
  });

  it("keeps a known plan in the address and drops anything else", () => {
    expect(validate({ area: "queens", plan: "business" })).toEqual({ area: "queens", plan: "business" });
    expect(validate({ plan: "guest" })).toEqual({ plan: "guest" });
    expect(validate({ plan: "nonprofit" })).toEqual({});
  });
});

describe("/join structure", () => {
  it("never skips a heading level: h1, then h2 sections", () => {
    renderSignedOut();
    expectNoSkippedHeadings();
    expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Start with you.", level: 2 })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Start with you." })).toBeTruthy();
  });

  it("says how long it is, in true words, under the intro", () => {
    renderSignedOut();
    expect(screen.getByText("Seven short sections. Your answers save on this device as you go.")).toBeTruthy();
    expect(document.querySelectorAll("[data-step]")).toHaveLength(7);
  });

  it("the progress bar counts required answers as they are given, follow-ups included", async () => {
    renderSignedOut();
    const bar = document.querySelector(".twc-fprogress")!;
    const count = () => [...bar.querySelectorAll("p")].find((p) => p.textContent?.endsWith("required answered"))?.textContent;
    // 9 fields, 4 choice groups, 6 guidelines and the final confirmation; the date starts on today.
    await waitFor(() => expect(count()).toBe("1 of 20 required answered"));
    type(/^full name$/i, "Rosa Diaz");
    await waitFor(() => expect(count()).toBe("2 of 20 required answered"));
    type(/^email address$/i, "rosa@"); // not an address yet
    await waitFor(() => expect(count()).toBe("2 of 20 required answered"));
    type(/^email address$/i, "rosa@x.test");
    await waitFor(() => expect(count()).toBe("3 of 20 required answered"));
    fillMinimum();
    await waitFor(() => expect(count()).toBe("All 20 required answered"));
    fireEvent.click(within(screen.getByRole("group", { name: /sponsor or community partner/i })).getByRole("radio", { name: "Yes" }));
    await waitFor(() => expect(count()).toBe("20 of 21 required answered"));
  });

  it("the progress bar sits flush under the sticky header, full or compact, on every width", () => {
    const forms = readFileSync("src/ui/form.css", "utf8");
    const twc = readFileSync("src/app/twc.css", "utf8");
    // --twc-header-h is the header's height wherever it sticks (src/app/sticky-header.test.ts checks how it is made).
    expect(forms).toMatch(/\.twc-fprogress \{ position: sticky; top: var\(--twc-header-h\);/);
    expect(forms).not.toMatch(/\.twc-fprogress \{[^}]*top: \d/);
    expect(twc).not.toMatch(/\.twc-header \{[^}]*position: static/); // the header sticks on phones too (owner's decision, 2026-12-13)
  });

  it("shows closed words instead of the form when applications are closed", () => {
    vi.spyOn(Route, "useLoaderData").mockReturnValue({
      kind: "application", open: false, closed: "Paused until spring.",
    } as never);
    renderSignedOut();
    expect(screen.getByRole("heading", { name: "Applications are closed" })).toBeTruthy();
    expect(screen.getByText("Paused until spring.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /submit application/i })).toBeNull();
  });
});
