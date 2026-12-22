// @vitest-environment jsdom
// /join: the optional answers and their follow-ups, as a member fills them in the UI, and the progress bar's
// error-jump link. The minimum form's own behaviour is covered in join-route.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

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

/** The control a `<label>` names, in one pass over the labels (as join-route.test.tsx does for this long form). */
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
const sentToThanks = () => waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/join/thanks", state: { applicantEmail: "rosa@x.test", applicantName: "Rosa Diaz" } }));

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

describe("/join optional answers", () => {
  it("sends every optional text, select and social answer under the key the server expects", async () => {
    fake.results = [null];
    renderSignedOut();
    fillMinimum();
    type(/^preferred name/i, "Rosie");
    type(/^pronouns/i, "she/her");
    type(/^business or organization name/i, "Diaz Bakery");
    type(/^business website/i, "https://diazbakery.example");
    type(/^instagram optional$/i, "@diazbakery");
    type(/^linkedin optional$/i, "https://linkedin.example/in/rosa");
    type(/^other social or professional profile/i, "https://portfolio.example/rosa");
    type(/^how can the community support you/i, "Introductions to café owners.");
    type(/^shout out a local business/i, "Kinship Coffee on Ditmars.");
    chooseValue(field(/^how did you hear about us/i), "A current member");
    type(/^name of the member who referred you/i, "Maya Morales");
    fireEvent.click(submitButton());
    await sentToThanks();
    const [[, body]] = inserts() as [string, { answers: Record<string, unknown> }][];
    expect(body.answers).toMatchObject({
      preferredName: "Rosie",
      pronouns: "she/her",
      business: "Diaz Bakery",
      website: "https://diazbakery.example",
      instagram: "@diazbakery",
      linkedin: "https://linkedin.example/in/rosa",
      otherProfile: "https://portfolio.example/rosa",
      communitySupport: "Introductions to café owners.",
      localShoutout: "Kinship Coffee on Ditmars.",
      heardAbout: "A current member",
      referrer: "Maya Morales",
    });
  });

  it("opens the Describe your industry follow-up when Other is ticked, requires it, and sends its answer", async () => {
    fake.results = [null];
    renderSignedOut();
    fillMinimum();
    const industry = screen.getByRole("group", { name: /^Industry/ });
    expect(screen.queryByLabelText(/describe your industry/i)).toBeNull();
    fireEvent.click(within(industry).getByLabelText("Other"));
    const other = (await screen.findByLabelText(/describe your industry/i)) as HTMLInputElement;
    expect(other.required).toBe(true);
    fireEvent.click(submitButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/Describe your industry/i);
    expect(inserts()).toEqual([]);
    fireEvent.change(other, { target: { value: "Ceramics and pottery" } });
    fireEvent.click(submitButton());
    await sentToThanks();
    const [[, body]] = inserts() as [string, { answers: { industry: string[]; otherIndustry?: string } }][];
    expect(body.answers.industry).toContain("Other");
    expect(body.answers.otherIndustry).toBe("Ceramics and pottery");
  });

  it("the progress bar's error-jump link focuses the error summary", async () => {
    renderSignedOut();
    fireEvent.click(submitButton());
    const summary = await screen.findByRole("alert");
    expect(summary.id).toBe("application-errors");
    expect(document.activeElement).toBe(summary);
    // Move focus away, then use the progress bar's own link to jump back to the answers to fix.
    field(/^full name$/i).focus();
    expect(document.activeElement).toBe(field(/^full name$/i));
    const fix = screen.getByRole("link", { name: /\d+ to fix/i });
    expect(fix.getAttribute("href")).toBe("#application-errors");
    fireEvent.click(fix);
    await waitFor(() => expect(document.activeElement).toBe(summary));
    expect(inserts()).toEqual([]);
  });
});
