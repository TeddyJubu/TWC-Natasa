// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, screen, within } from "@testing-library/react";
import { QueryClient } from "@tanstack/react-query";
import { isNotFound } from "@tanstack/react-router";
import { CONSTELLATIONS } from "@/app/canvas/constellations";
import type { LexiconCard } from "@/features/lexicon/queries";
import { NEIGHBORHOOD_SEED, type Neighborhood } from "@/features/neighborhoods/queries";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

vi.mock("@/features/neighborhoods/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route as IndexRoute } from "@/routes/neighborhoods";
import { Route as SlugRoute } from "@/routes/neighborhoods_.$slug";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

const SlugPage = SlugRoute.options.component as React.ComponentType;
type Loader = (ctx: unknown) => Promise<unknown>;
const runLoader = (route: { options: { loader?: unknown } }, slug?: string) =>
  (route.options.loader as Loader)({ context: { queryClient: new QueryClient() }, params: { slug } });
const withLoaderData = (route: typeof IndexRoute | typeof SlugRoute, data: unknown) =>
  vi.spyOn(route, "useLoaderData").mockReturnValue(data as never);

afterEach(() => {
  cleanup();
  fake.reset();
  vi.restoreAllMocks();
});
const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

const astoria = NEIGHBORHOOD_SEED.find((n) => n.slug === "astoria")!;
const woodside: Neighborhood = { slug: "woodside", name: "Woodside", color: "#1d3b6e", logoUrl: null, active: true };
let n = 0;
const card = (name: string, neighborhood: string, image?: string, extra: Partial<LexiconCard> = {}): LexiconCard => {
  n += 1;
  return {
    key: `catalogue-${n}`, catalogueNumber: n, slug: `${name.toLowerCase().replace(/\s+/g, "-")}-${n}`, name, role: "Founder", business: `${name} Co`, neighborhood,
    constellation: "wq", tier: "member", founding: false, ambassador: false, starFull: false, back: { answers: [] },
    ...(image ? { image, imageAlt: `Portrait of ${name}` } : {}), ...extra,
  };
};
const DIR = ["lexicon", "directory"];

// The canvas's constellations page took over the list (owner decision, 2026-11-26); each neighborhood keeps its page.
describe("/neighborhoods", () => {
  it("moves permanently to /constellations", () => {
    let thrown: unknown;
    try { (IndexRoute.options.beforeLoad as () => void)(); } catch (e) { thrown = e; }
    expect(thrown).toMatchObject({ options: { to: "/constellations", statusCode: 301 } });
  });
});

describe("/neighborhoods/:slug loader", () => {
  it("returns the active neighborhood for its slug and no member data for the server's HTML", async () => {
    fake.results.push(NEIGHBORHOOD_SEED);
    expect(await runLoader(SlugRoute, "astoria")).toEqual({ hood: astoria });
    expect(fake.calls).toEqual([["neighborhoodsFn"]]);
  });

  it.each([
    ["an unknown slug", "nowhere", NEIGHBORHOOD_SEED],
    ["an inactive neighborhood", "astoria", [{ ...astoria, active: false }]],
  ])("404s for %s", async (_, slug, list) => {
    fake.results.push(list);
    const error = await runLoader(SlugRoute, slug).catch((e: unknown) => e);
    expect(isNotFound(error)).toBe(true);
  });
});

describe("/neighborhoods/:slug head", () => {
  type Head = { meta: Record<string, string>[]; links: Record<string, string>[]; scripts: { type: string; children: string }[] };
  const head = (loaderData?: unknown) => (SlugRoute.options.head as unknown as (ctx: { loaderData?: unknown }) => Head)({ loaderData });

  it("has an absolute canonical, og:url and a Home > Neighborhoods > name breadcrumb when APP_URL is set", () => {
    rememberSiteUrl("https://example.com");
    try {
      const { meta, links, scripts } = head({ hood: astoria });
      expect(links).toEqual([{ rel: "canonical", href: "https://example.com/neighborhoods/astoria" }]);
      expect(meta.find((m) => m.property === "og:url")?.content).toBe("https://example.com/neighborhoods/astoria");
      expect(scripts).toHaveLength(1);
      const ld = JSON.parse(scripts[0].children);
      expect(ld["@type"]).toBe("BreadcrumbList");
      expect(ld.itemListElement.map((i: { name: string; item: string }) => [i.name, i.item])).toEqual([
        ["Home", "https://example.com/"],
        ["Neighborhoods", "https://example.com/neighborhoods"],
        ["Astoria", "https://example.com/neighborhoods/astoria"],
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("has neither without a site URL", () => {
    rememberSiteUrl("");
    try {
      const { meta, links, scripts } = head({ hood: astoria });
      expect(links).toEqual([]);
      expect(scripts).toEqual([]);
      expect(meta.find((m) => m.property === "og:url")).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("/neighborhoods/:slug", () => {
  const visitor = [["viewer"], { signedIn: false, member: false, admin: false }] as [unknown[], unknown];
  const member = [["viewer"], { signedIn: true, member: true, admin: false, constellation: "wq" }] as [unknown[], unknown];

  it("shows visitors no member section and loads no member data", async () => {
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [visitor]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Astoria");
    expect(screen.queryByRole("heading", { name: /Women building in/ })).toBeNull();
    expect(within(screen.getByRole("main")).queryByRole("link", { name: /directory/i })).toBeNull(); // the header links it for everyone
    expectNoSkippedHeadings();
    await settle();
    // Never the members-only directory, and no gatherings call for a visitor.
    expect(fake.calls).not.toContainEqual(["lexiconDirectoryFn"]);
    expect(fake.calls.some(([name]) => name === "eventsFn")).toBe(false);
    expect(screen.getByRole("link", { name: /across the collective/ }).getAttribute("href")).toBe("/events");
  });

  it("shows the server's HTML (viewer unknown) no member section", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    fake.results = [new Promise(() => {})]; // the viewer never settles
    renderWithQueries(<SlugPage />);
    expect(screen.queryByRole("heading", { name: /Women building in/ })).toBeNull();
  });

  it("shows members only that neighborhood's listed members as Lexicon cards, with initials when there is no portrait", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [member, [DIR, [card("Rosa Diaz", "Astoria", "/rosa.jpg"), card("Camille Durand", "Astoria"), card("Lena Ortiz", "Sunnyside", "/l.jpg")]], [["events"], []]]);
    const list = screen.getByRole("list", { name: "Members in Astoria" });
    expect(within(list).getByRole("article", { name: "Rosa Diaz" })).toBeTruthy();
    expect(within(list).getByRole("article", { name: "Camille Durand" }).querySelector(".lex-mat")!.textContent).toBe("CD");
    expect(screen.queryByText("Lena Ortiz")).toBeNull();
    expect(screen.getByRole("link", { name: /See them in the directory/ }).getAttribute("href")).toBe("/directory");
    expectNoSkippedHeadings();
  });

  it("puts her ambassador first, on the bigger card, and each card leads to her page", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    const rosa = card("Rosa Diaz", "Astoria");
    const ada = card("Ada Lead", "Astoria", undefined, { ambassador: true });
    renderWithQueries(<SlugPage />, [member, [DIR, [rosa, ada]], [["events"], []]]);
    const cards = within(screen.getByRole("list", { name: "Members in Astoria" })).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Ada Lead", "Rosa Diaz"]);
    expect(cards[0]!.classList.contains("lex-card--lead")).toBe(true);
    expect(cards[1]!.classList.contains("lex-card--lead")).toBe(false);
    [ada, rosa].forEach((c, i) => expect(within(cards[i]!).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe(`/members/${c.slug}`));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("orders ambassadors by catalogue number whatever their tier, then Business and Nonprofit, then the rest", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    const mae = card("Mae Member", "Astoria", undefined, { ambassador: true });
    const rosa = card("Rosa Diaz", "Astoria");
    const nia = card("Nia Nonprofit", "Astoria", undefined, { tier: "nonprofit" });
    const bea = card("Bea Business", "Astoria", undefined, { ambassador: true, tier: "business" });
    // The server sends Business and Nonprofit first (lexiconDirectory).
    renderWithQueries(<SlugPage />, [member, [DIR, [nia, bea, mae, rosa]], [["events"], []]]);
    const cards = within(screen.getByRole("list", { name: "Members in Astoria" })).getAllByRole("article");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual(["Mae Member", "Bea Business", "Nia Nonprofit", "Rosa Diaz"]);
  });

  it("offers an empty ambassador seat only where her constellation's status says it is still looking for one: none does now", () => {
    const uws: Neighborhood = { slug: "upper-west-side", name: "Upper West Side", color: "#f8de6e", logoUrl: null, active: true };
    withLoaderData(SlugRoute, { hood: uws });
    const reader = [["viewer"], { signedIn: true, member: true, admin: false, constellation: "uptown" }] as [unknown[], unknown];
    renderWithQueries(<SlugPage />, [reader, [DIR, []], [["events"], []]]);
    expect(screen.queryByText("Ambassador wanted")).toBeNull(); // Uptown has its ambassador (owner, 2026-12-16)
    expect(screen.getByText(/No one from Upper West Side is listed in the directory yet/)).toBeTruthy();
    cleanup();
    const uptown = CONSTELLATIONS.find((c) => c.short === "UP")!, { status, live } = uptown;
    Object.assign(uptown, { status: "Ambassador wanted", live: false });
    try {
      renderWithQueries(<SlugPage />, [reader, [DIR, []], [["events"], []]]);
      const seat = within(screen.getByRole("list", { name: "Members in Upper West Side" })).getByRole("article");
      expect(within(seat).getByText("Ambassador wanted")).toBeTruthy();
    } finally {
      Object.assign(uptown, { status, live });
      cleanup();
    }
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [member, [DIR, [card("Rosa Diaz", "Astoria")]], [["events"], []]]);
    expect(screen.queryByText("Ambassador wanted")).toBeNull();
  });

  it("has an empty state for members when no one from the neighborhood is listed", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [member, [DIR, [card("Lena Ortiz", "Sunnyside")]], [["events"], []]]);
    expect(screen.getByText(/No one from Astoria is listed in the directory yet/)).toBeTruthy();
  });

  it("tells a Guest from another constellation whose members she sees, never that no one is here; a paid plan and an admin read the list", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    const as = (viewer: object) => renderWithQueries(<SlugPage />, [[["viewer"], { signedIn: true, member: true, admin: false, ...viewer }], [DIR, []], [["events"], []]]);
    const locked = { citywideDirectory: "x" };
    for (const viewer of [{ constellation: "nb", locked }, { locked }]) {
      as(viewer);
      expect(screen.getByText(/You see the members of your own constellation/)).toBeTruthy();
      expect(screen.queryByText(/No one from Astoria/)).toBeNull();
      cleanup();
    }
    for (const viewer of [{ constellation: "nb" }, { constellation: "nb", business: true }, { admin: true }]) {
      as(viewer);
      expect(screen.getByText(/No one from Astoria is listed in the directory yet/)).toBeTruthy();
      cleanup();
    }
  });

  it("uses the bundled photo for a seed neighborhood and a color tile for one without a photo", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    const { unmount } = renderWithQueries(<SlugPage />, [visitor]);
    // The hero photo is the page's largest paint: fetched first, never lazy.
    expect(screen.getByAltText("Astoria, Queens").getAttribute("fetchpriority")).toBe("high");
    expect(screen.getByAltText("Astoria, Queens").hasAttribute("loading")).toBe(false);
    unmount();
    withLoaderData(SlugRoute, { hood: woodside });
    renderWithQueries(<SlugPage />, [visitor]);
    expect(screen.queryByAltText(/Woodside/)).toBeNull();
    expect(screen.getByRole("region", { name: "Woodside" }).className).toContain("bg-(--hood)");
  });

  it("keeps the hero card's small text on paper where the color can't reach 4.5:1 (Sunnyside)", () => {
    const sunnyside = NEIGHBORHOOD_SEED.find((n) => n.slug === "sunnyside")!;
    withLoaderData(SlugRoute, { hood: sunnyside });
    renderWithQueries(<SlugPage />, [visitor]);
    const cardOf = (name: string) => screen.getByRole("heading", { level: 1, name }).parentElement!.className;
    expect(cardOf("Sunnyside")).toContain("bg-sb-paper");
    cleanup();
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [visitor]);
    expect(cardOf("Astoria")).toContain("bg-(--hood)");
  });

  it("shows members the neighborhood's own upcoming gatherings", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [
      [["viewer"], { signedIn: true, member: true, admin: false }],
      [DIR, []],
      [["events"], [
        { id: "e1", title: "Headshot Session Day", description: "", location: "Studio on 31st Street", neighborhood: "Astoria", starts_at: "2026-11-20T23:00:00Z", kind: "event" },
        { id: "e2", title: "Sunnyside supper", description: "", location: "", neighborhood: "Sunnyside", starts_at: "2026-11-21T23:00:00Z", kind: "event" },
      ]],
    ]);
    expect(screen.getByText("Headshot Session Day")).toBeTruthy();
    expect(screen.getByText("Studio on 31st Street")).toBeTruthy();
    expect(screen.queryByText("Sunnyside supper")).toBeNull();
  });

  it("tells members when the neighborhood calendar is empty", () => {
    withLoaderData(SlugRoute, { hood: astoria });
    renderWithQueries(<SlugPage />, [[["viewer"], { signedIn: true, member: true, admin: false }], [DIR, []], [["events"], []]]);
    expect(screen.getByText(/Nothing on the Astoria calendar yet/)).toBeTruthy();
  });
});
