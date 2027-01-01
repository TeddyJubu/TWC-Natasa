// @vitest-environment jsdom
// /events/propose and /events/host: the pages, their inline errors, the prefill for a signed-in member, and what is sent.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { INDEXED } from "@/app/seo";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

const sendEventRequest = vi.hoisted(() => vi.fn());
vi.mock("@/features/contact/event-mutation", () => ({ sendEventRequest }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Host } from "@/routes/events_.host";
import { Route as Propose } from "@/routes/events_.propose";

afterEach(() => {
  cleanup();
  sendEventRequest.mockReset();
});
type AnyRoute = { options: { component?: unknown; head?: unknown } };
const show = (route: AnyRoute, applicant: unknown = null) => {
  const Page = route.options.component as React.ComponentType;
  return renderWithQueries(<Page />, [[["applicant"], applicant]]);
};
const main = () => screen.getByRole("main");
const field = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(field(label), { target: { value } });
const pick = (group: string, option: string) => fireEvent.click(within(screen.getByRole("group", { name: group })).getByLabelText(option));
const consent = () => fireEvent.click(screen.getByRole("checkbox", { name: /hold these details/i }));

describe.each([["/events/propose", Propose, "Propose an event", "/events/host"], ["/events/host", Host, "Host an event", "/events/propose"]] as const)("%s", (path, route, title, other) => {
  it("is indexable, with its own title, one h1 a link to the other form and the consent’s to the privacy policy", () => {
    const { meta } = (route.options.head as unknown as () => { meta: Record<string, string>[] })();
    expect(INDEXED.has(path)).toBe(true);
    expect(meta).toContainEqual({ title: `${title} — The Women’s Collective` });
    show(route);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([title]);
    expect(within(main()).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/privacy", other]);
    expectNoSkippedHeadings();
  });

  it("names what is missing beside its field, focuses the first, and sends nothing", () => {
    show(route);
    fireEvent.click(within(main()).getByRole("button"));
    const name = field(/your name/i);
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toBe("Please tell us your name.");
    expect(document.activeElement).toBe(name);
    expect(main().textContent).toContain("Please choose a constellation.");
    expect(sendEventRequest).not.toHaveBeenCalled();
  });

  it("fills in a signed-in member's name and email, and asks a visitor for them", () => {
    show(route, { fullName: "Rosa Diaz", email: "rosa@x.test" });
    expect([field(/your name/i).value, field(/^email$/i).value]).toEqual(["Rosa Diaz", "rosa@x.test"]);
    cleanup();
    show(route);
    expect([field(/your name/i).value, field(/^email$/i).value]).toEqual(["", ""]);
  });

  // Devin on #288: a sign-out in another tab resets the query cache, and this page stays open.
  it("takes back what it filled in once she signs out, and keeps what she changed", async () => {
    const { queryClient } = show(route, { fullName: "Rosa Diaz", email: "rosa@x.test" });
    type(/^email$/i, "studio@x.test");
    act(() => { queryClient.setQueryData(["applicant"], null); });
    await waitFor(() => expect(field(/your name/i).value).toBe(""));
    expect(field(/^email$/i).value).toBe("studio@x.test");
    // Someone else signs in: her name fills the empty field, and the typed address still stands.
    act(() => { queryClient.setQueryData(["applicant"], { fullName: "Ana Ruiz", email: "ana@x.test" }); });
    await waitFor(() => expect(field(/your name/i).value).toBe("Ana Ruiz"));
    expect(field(/^email$/i).value).toBe("studio@x.test");
  });
});

it("sends an idea as the form asks it, then confirms with her email", async () => {
  sendEventRequest.mockResolvedValue(undefined);
  show(Propose, { fullName: "Rosa Diaz", email: "rosa@x.test" });
  pick("Constellation", "Western Queens");
  pick("Type of event", "Workshop");
  type(/your idea/i, "A pottery evening.");
  consent();
  fireEvent.click(screen.getByRole("button", { name: /send my idea/i }));
  // The button she pressed is gone with the form, so the focus goes to the confirmation.
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Thanks for the idea." })));
  expect(screen.getByRole("status").textContent).toContain("We’ll be in touch at rosa@x.test.");
  expect(sendEventRequest).toHaveBeenCalledWith({
    kind: "event_proposal", name: "Rosa Diaz", email: "rosa@x.test", constellation: "Western Queens", event_type: "Workshop",
    business: "", place: "", guests: "", message: "A pottery evening.", consent: true, honeypot: "",
  });
});

it("sends an offer to host without its optional answers, and keeps it when the send fails", async () => {
  sendEventRequest.mockRejectedValueOnce(new Error("Too many messages from here. Please try again later.")).mockResolvedValue(undefined);
  show(Host);
  // Its optional answers say so as every form does (Field's muted "Optional"), never "(optional)" in the label.
  for (const name of ["Address or neighborhood Optional", "How many guests fit? Optional", "Anything else? Optional"]) expect(screen.getByLabelText(name)).toBeTruthy();
  type(/your name/i, "Ana Ruiz");
  type(/^email$/i, "ana@x.test");
  pick("Constellation", "North Brooklyn");
  type(/venue or business/i, "Ruiz Bakery");
  pick("What would you like to host?", "Coffee Connection");
  consent();
  fireEvent.click(screen.getByRole("button", { name: /^send/i }));
  expect((await screen.findByRole("alert")).textContent).toContain("Too many messages from here");
  expect(field(/venue or business/i).value).toBe("Ruiz Bakery");
  await waitFor(() => expect((screen.getByRole("button", { name: /^send/i }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: /^send/i }));
  expect(await screen.findByRole("heading", { name: "Thanks for the offer." })).toBeTruthy();
  expect(sendEventRequest).toHaveBeenLastCalledWith(expect.objectContaining({ kind: "event_host", business: "Ruiz Bakery", event_type: "Coffee Connection", place: "", guests: "", message: "" }));
});
