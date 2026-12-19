// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { INDEXED } from "@/app/seo";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { INTERESTS } from "@/features/contact/partnership";

const sendPartnership = vi.hoisted(() => vi.fn());
vi.mock("@/features/contact/partnership-mutation", () => ({ sendPartnership }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Fellowship } from "@/routes/fellowship";
import { Route as Partnerships } from "@/routes/partnerships";

// The loader reads the page's editable wording; none saved means the defaults.
vi.spyOn(Partnerships, "useLoaderData").mockReturnValue({} as never);
afterEach(() => {
  cleanup();
  sendPartnership.mockReset();
});

type AnyRoute = { options: { component?: unknown; head?: unknown } };
type Head = { meta: Record<string, string>[] };
const head = (route: AnyRoute) => (route.options.head as () => Head)();
const show = (route: AnyRoute) => {
  const Page = route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};
const main = () => screen.getByRole("main");
const href = (name: string | RegExp) => within(main()).getByRole("link", { name }).getAttribute("href");

describe.each([["/fellowship", Fellowship], ["/partnerships", Partnerships]] as const)("%s", (path, route) => {
  it("is indexable, in INDEXED, with a real title and description", () => {
    const { meta } = head(route);
    expect(INDEXED.has(path)).toBe(true);
    expect(meta).not.toContainEqual({ name: "robots", content: "noindex" });
    expect(meta.find((m) => m.name === "description")?.content).toBeTruthy();
    expect(meta.find((m) => m.property === "og:title")?.content).toBe(meta.find((m) => m.title)?.title);
  });

  it("has one main, one h1, no skipped headings and no [bracket] placeholders", () => {
    show(route);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(main().id).toBe("main");
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expectNoSkippedHeadings();
    expect(main().textContent).not.toMatch(/[[\]]/);
  });

});

// One club (owner's decisions, 2026-11-23 and 2026-12-07): the fellowship speaks for the whole club, in all three boroughs.
it("/fellowship names the club's boroughs", () => {
  show(Fellowship);
  expect(main().textContent).toMatch(/Brooklyn, Queens and Manhattan/);
});

describe.each([
  ["/fellowship", Fellowship, "members-gathering", [800, 1080], 1600, "540px"],
] as const)("%s arch photo", (_path, route, name, widths, original, sizes) => {
  it("is the high-priority hero, with downscales and the drawn width as sizes", () => {
    show(route);
    const img = main().querySelector("img[fetchpriority=high]")!;
    const srcset = img.getAttribute("srcset")!;
    for (const w of widths) expect(srcset).toMatch(new RegExp(`${name}-${w}\\.webp ${w}w`));
    expect(srcset).toMatch(new RegExp(`${name}\\.webp ${original}w$`));
    expect(img.getAttribute("sizes")).toBe(sizes);
  });
});

describe("/fellowship", () => {
  it("links to the application, the questions, and the contact page", () => {
    show(Fellowship);
    expect(href(/^Join us/)).toBe("/join");
    expect(href("Come to something first")).toBe("/events");
    expect(href("Read the questions")).toBe("/faq");
    expect(href("Write to us")).toBe("/contact");
    expect(href("See how it works")).toBe("/about");
    expect(href("Who the collective is for")).toBe("/faq#membership");
  });

  it("states no eligibility rules, fees or review timelines the owner hasn't confirmed", () => {
    show(Fellowship);
    expect(main().textContent).not.toMatch(/you.ll fit here|probably isn.t for you|free to join|no dues|two weeks|fourteen days|six months/i);
  });
});

describe("/partnerships", () => {
  // The owner's prototype's partner page (2026-12-16): its three ways, its five packages with their prices, its questions.
  it("shows the prototype's ways and packages, and no invented partner stories or current-partners block", () => {
    show(Partnerships);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ways to partner");
    for (const way of ["Sponsor", "Collaborator", "Supporter"]) expect(screen.getByRole("heading", { level: 2, name: way })).toBeTruthy();
    const packages = [...document.querySelectorAll("#packages .twc-pkg")].map((p) => [p.querySelector("h3")!.textContent, p.querySelector(".twc-pkg__amt")!.textContent]);
    expect(packages).toEqual([["Newsletter sponsor", "$150 per issue or $400 for three"], ["Event sponsor", "$500–1,500"],
      ["Fund memberships", "$85 for one or $425 for five"], ["Constellation partner", "$3,000 a year"], ["Founding partner", "From $7,500 a year"]]);
    expect(main().textContent).toContain("$85 funds one membership. $425 funds five.");
    expect(screen.getByRole("heading", { name: "Talk to us" })).toBeTruthy();
    expect(main().textContent).not.toMatch(/in great company|who we work with|credit union|Partnership in action/i);
    expect(href(/Apply to be an ambassador/)).toBe("/contact?seat=Ambassador");
    expect(href("Ways to partner")).toBe("#packages");
  });

  const interests = (name = "I’m interested in") => screen.getByRole("combobox", { name });
  const picked = () => new FormData(screen.getByRole<HTMLFormElement>("form", { name: "Partnership inquiry" })).get("interest") || null;

  it("closes on the pair of panels, then the Star dictionary (owner's request, 2026-12-19)", () => {
    show(Partnerships);
    expect([...main().children].slice(-2).map((s) => s.getAttribute("aria-label") ?? s.getAttribute("aria-labelledby"))).toEqual(["Lead or partner", "dictionary-title"]);
  });

  it("asks name, email, business, interest, message and consent, the interest from one list of every choice", () => {
    show(Partnerships);
    const form = screen.getByRole<HTMLFormElement>("form", { name: "Partnership inquiry" });
    expect([...new Set([...form.elements].map((e) => (e as HTMLInputElement).name))].filter((n) => n && n !== "honeypot"))
      .toEqual(["name", "email", "business", "interest", "message", "consent"]);
    expect(interests().textContent).toContain("Choose one");
    expect(selectOptions(interests()).map((o) => o.dataset.value)).toEqual(["", ...INTERESTS]);
    expect(screen.queryAllByRole("radio")).toEqual([]);
  });

  it("keeps an admin's own wording on the form", () => {
    vi.mocked(Partnerships.useLoaderData).mockReturnValueOnce({ "I’m interested in": "What brings you here?", "Business": "Company", "Send inquiry": "Send" } as never);
    show(Partnerships);
    expect(interests("What brings you here?")).toBeTruthy();
    expect(screen.getByLabelText(/^company/i).getAttribute("name")).toBe("business");
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("leads each way somewhere: sponsors to the packages, the others to the form with their interest chosen", () => {
    show(Partnerships);
    expect(picked()).toBeNull();
    expect(href("View sponsor packages")).toBe("#packages");
    expect(document.getElementById("packages")?.textContent).toContain("Founding partner");
    fireEvent.click(screen.getByRole("link", { name: "View sponsor packages" }));
    expect(picked()).toBeNull();
    for (const [button, interest] of [["Pitch a collaboration", "Co-creating an event"], ["Fund a membership", "Funding a membership"]] as const) {
      const link = screen.getByRole("link", { name: button });
      expect(document.getElementById(link.getAttribute("href")!.slice(1))?.contains(screen.getByRole("form", { name: "Partnership inquiry" }))).toBe(true);
      type(/your name/i, "Rosa Diaz");
      fireEvent.click(link);
      expect(picked()).toBe(interest);
      expect(interests().textContent).toBe(interest);
      expect((screen.getByLabelText(/your name/i) as HTMLInputElement).value).toBe("Rosa Diaz");
    }
    chooseValue(interests(), "Other");
    expect(picked()).toBe("Other");
  });

  const type = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const submit = () => fireEvent.click(screen.getByRole("button", { name: /send inquiry/i }));
  function fill() {
    type(/your name/i, "Rosa Diaz");
    type(/^email$/i, "rosa@x.test");
    type(/^business/i, "Rosa’s Ceramics");
    chooseValue(interests(), "Event sponsorship");
    type(/what did you have in mind/i, "A glazing workshop.");
  }

  it("names every missing field inline, focuses the first, and sends nothing", () => {
    show(Partnerships);
    submit();
    const name = screen.getByLabelText(/your name/i);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(name.getAttribute("aria-describedby")!)?.textContent).toBe("Please tell us your name.");
    expect(screen.getByLabelText(/^business/i).getAttribute("aria-invalid")).toBeNull();
    expect(interests().getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(interests().getAttribute("aria-describedby")!)?.textContent).toBe("Please choose what you’re interested in.");
    expect(screen.getByLabelText(/I’m happy for/).getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(name);
    expect(sendPartnership).not.toHaveBeenCalled();
  });

  it("drops a field's complaint once she answers it, in the form or through a \"Ways to partner\" button", () => {
    show(Partnerships);
    submit();
    const consent = screen.getByLabelText(/I’m happy for/);
    fireEvent.click(consent);
    expect(consent.getAttribute("aria-invalid")).toBeNull();
    expect(interests().getAttribute("aria-invalid")).toBe("true");
    fireEvent.click(screen.getByRole("link", { name: "Fund a membership" }));
    expect(interests().getAttribute("aria-invalid")).toBeNull();
    expect(screen.getByLabelText(/your name/i).getAttribute("aria-invalid")).toBe("true");
  });

  it("puts her on the interest's list when that is the first thing missing", () => {
    show(Partnerships);
    type(/your name/i, "Rosa Diaz");
    type(/^email$/i, "rosa@x.test");
    submit();
    expect(document.activeElement).toBe(interests());
    expect(sendPartnership).not.toHaveBeenCalled();
  });

  it("requires consent before it sends", () => {
    show(Partnerships);
    fill();
    submit();
    expect(screen.getByLabelText(/I’m happy for/).getAttribute("aria-invalid")).toBe("true");
    expect(sendPartnership).not.toHaveBeenCalled();
  });

  it("sends the contract shape, then confirms with their email", async () => {
    sendPartnership.mockResolvedValue(undefined);
    show(Partnerships);
    fill();
    fireEvent.click(screen.getByLabelText(/I’m happy for/));
    submit();
    const thanks = await screen.findByRole("heading", { name: "Thanks for writing." });
    await waitFor(() => expect(document.activeElement).toBe(thanks));
    expect(sendPartnership).toHaveBeenCalledWith({
      kind: "partnership", name: "Rosa Diaz", email: "rosa@x.test", business: "Rosa’s Ceramics",
      interest: "Event sponsorship", message: "A glazing workshop.", consent: true, honeypot: "",
    });
    expect(screen.getByRole("status").textContent).toContain("We’ll be in touch at rosa@x.test.");
    expectNoSkippedHeadings();
  });

  it("keeps a hidden honeypot out of reach of people and passes a bot's value through", async () => {
    sendPartnership.mockResolvedValue(undefined);
    show(Partnerships);
    const trap = document.querySelector<HTMLInputElement>("input[name=honeypot]")!;
    expect(trap.closest("[aria-hidden='true']")).not.toBeNull();
    expect(trap.getAttribute("tabindex")).toBe("-1");
    fill();
    fireEvent.click(screen.getByLabelText(/I’m happy for/));
    fireEvent.change(trap, { target: { value: "spam" } });
    submit();
    await waitFor(() => expect(sendPartnership).toHaveBeenCalled());
    expect(sendPartnership.mock.calls[0]![0].honeypot).toBe("spam");
  });

  it("keeps the form and shows the server's message when the inquiry couldn't be sent", async () => {
    sendPartnership.mockRejectedValue(new Error("Too many messages from here. Please try again later."));
    show(Partnerships);
    fill();
    fireEvent.click(screen.getByLabelText(/I’m happy for/));
    submit();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Your inquiry didn’t send.");
    expect(alert.textContent).toContain("Too many messages from here");
    await waitFor(() => expect((screen.getByRole("button", { name: /send inquiry/i }) as HTMLButtonElement).disabled).toBe(false));
    expect((screen.getByLabelText(/what did you have in mind/i) as HTMLTextAreaElement).value).toBe("A glazing workshop.");
  });
});

