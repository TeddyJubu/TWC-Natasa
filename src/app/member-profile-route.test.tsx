// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { isNotFound, isRedirect } from "@tanstack/react-router";
import type { LexiconProfile } from "@/features/lexicon/queries";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { lexMember, lexProfile } from "@/showcase/lexicon-fixtures";

vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/directory/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const side = vi.hoisted(() => ({ weekly: [] as unknown[], guestbook: null as unknown, market: null as unknown, articles: [] as unknown[], badges: {} as Record<string, string[]>, read: { weekly: 0, guestbook: 0, market: 0, articles: 0, badges: 0 } }));
vi.mock("@/features/badges/fns", async (orig) => ({ ...(await orig<object>()), memberBadgesFn: async () => { side.read.badges++; await (await import("@/test/fake-fns")).serverAnswer(); return side.badges; } }));
vi.mock("@/features/articles/fns", async (orig) => ({ ...(await orig<object>()), memberArticlesFn: async () => { side.read.articles++; await (await import("@/test/fake-fns")).serverAnswer(); return side.articles; } }));
vi.mock("@/features/market/fns", async (orig) => ({ ...(await orig<object>()), marketTabFn: async () => { side.read.market++; await (await import("@/test/fake-fns")).serverAnswer(); return side.market; } }));
vi.mock("@/features/weekly/fns", async (orig) => ({ ...(await orig<object>()), profileWeeklyFn: async () => { side.read.weekly++; await (await import("@/test/fake-fns")).serverAnswer(); return side.weekly; } }));
vi.mock("@/features/guestbook/fns", async (orig) => ({
  ...(await orig<object>()),
  guestbookFn: async () => { side.read.guestbook++; await (await import("@/test/fake-fns")).serverAnswer(); if (side.guestbook instanceof Error) throw side.guestbook; return side.guestbook; },
}));
const ai = vi.hoisted(() => ({ summary: null as { summary: string } | null, asked: [] as unknown[] }));
vi.mock("@/features/lexicon-ai/fns", () => ({
  helperStateFn: async () => null,
  youBothSummaryFn: async (opts: { data: unknown }) => { ai.asked.push(opts.data); await (await import("@/test/fake-fns")).serverAnswer(); return ai.summary; },
}));
const leads = vi.hoisted(() => ({ form: 0, views: 0 }));
vi.mock("@/features/leads/fns", async (orig) => ({
  ...(await orig<object>()),
  leadFormFn: async () => { leads.form++; return { to: "Simone", from: "Ana Petrović" }; },
  recordViewFn: async () => { leads.views++; },
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route } from "@/routes/members_.$slug";
import { rememberSiteUrl } from "@/app/site-url";

afterEach(() => rememberSiteUrl(undefined)); // the origin the router hands a page (APP_URL), set per test

const Page = Route.options.component as React.ComponentType;
const loader = Route.options.loader as unknown as (opts: { params: { slug: string } }) => Promise<LexiconProfile>;
type Head = { meta?: Record<string, string>[]; links?: Record<string, string>[]; scripts?: { type: string; children: string }[] };
const head = Route.options.head as unknown as (opts: { loaderData?: LexiconProfile }) => Head;

afterEach(() => {
  cleanup();
  fake.reset();
  vi.restoreAllMocks();
  side.weekly = [];
  side.guestbook = null;
  side.market = null;
  side.articles = [];
  side.badges = {};
  side.read = { weekly: 0, guestbook: 0, market: 0, articles: 0, badges: 0 };
});
// The read has answered and React has rendered what it said.
const settled = async (key: keyof typeof side.read) => {
  await waitFor(() => expect(side.read[key]).toBeGreaterThan(0));
  await act(async () => {});
};

// Fictional women only: the repository is public.
const page = (extra: Partial<LexiconProfile> = {}): LexiconProfile => ({ ...lexProfile, neighbors: [], ...extra } as LexiconProfile);
const show = (data: LexiconProfile) => {
  vi.spyOn(Route, "useLoaderData").mockReturnValue(data as never);
  return renderWithQueries(<Page />);
};
const thrown = async (p: Promise<unknown>) => p.then(() => undefined, (e: unknown) => e);

describe("/members/:slug loader", () => {
  it("404s when the server returns no page (a visitor, a pending account, unlisted, or unknown)", async () => {
    fake.results = [null];
    expect(isNotFound(await thrown(loader({ params: { slug: "simone-brooks-7" } })))).toBe(true);
    expect(fake.calls).toEqual([["lexiconProfileFn", { slug: "simone-brooks-7" }]]);
  });

  it("redirects an old name part to the current slug", async () => {
    fake.results = [page()];
    expect(isRedirect(await thrown(loader({ params: { slug: "simone-7" } })))).toBe(true);
  });

  it("returns the page for its canonical slug", async () => {
    fake.results = [page()];
    expect((await loader({ params: { slug: "simone-brooks-7" } })).card.name).toBe(lexProfile.card.name);
  });
});

describe("/members/:slug head", () => {
  it("is never for search engines: noindex, no canonical, no share URL and no structured data", () => {
    rememberSiteUrl("https://example.com");
    const { meta, links, scripts } = head({ loaderData: page() });
    expect(meta?.find((m) => m.name === "robots")?.content).toBe("noindex");
    expect(links ?? []).toEqual([]);
    expect(scripts ?? []).toEqual([]);
    expect(meta?.find((m) => m.property === "og:url")).toBeUndefined();
    expect(meta?.find((m) => m.title)?.title).toBe(`${lexProfile.card.name} — The Women’s Collective`);
  });

  it("is noindex on its 404 too", () => {
    expect(head({}).meta?.find((m) => m.name === "robots")?.content).toBe("noindex");
  });
});

describe("/members/:slug page", () => {
  it("renders her Lexicon page with one h1 and ordered headings, and leads back to the directory", () => {
    fake.results = [[]];
    show(page());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(lexProfile.card.name);
    expect(screen.getByAltText(lexProfile.card.imageAlt!)).toBeTruthy();
    expectNoSkippedHeadings(screen.getByRole("main"));
    const crumbs = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(within(crumbs).getByRole("link", { name: "Directory" }).getAttribute("href")).toBe("/directory");
    // A 44px tap target on a phone, as the header's links are (SYE-73).
    expect(within(crumbs).getByRole("link", { name: "Directory" }).className).toMatch(/\bmin-h-11\b/);
    expect(within(screen.getByRole("main")).queryByRole("link", { name: /sign in/i })).toBeNull();
    // Only members and admins reach it: the member header (Feed, Directory, Calendar, My profile), not the public nav.
    const nav = screen.getByRole("navigation", { name: "Members" });
    expect(within(nav).getByRole("link", { name: "Feed" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "My profile" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Constellations" })).toBeNull();
  });

  it("reads This month only when her page carries that tab, by her slug", async () => {
    fake.results = [[]];
    show(page());
    await waitFor(() => expect(fake.calls).toEqual([["profileMonthFn", { slug: "simone-brooks-7" }]]));
    cleanup();
    fake.reset();
    show(page({ tabs: lexProfile.tabs.filter((t) => t.id !== "month") }));
    await new Promise((r) => setTimeout(r, 20));
    expect(fake.calls).toEqual([]);
  });

  it("shows initials, never a stand-in photo, without a portrait", () => {
    fake.results = [[]];
    show(page({ card: { ...lexProfile.card, image: undefined, imageAlt: undefined } }));
    expect(screen.getByRole("main").querySelector(".lex-cover img")).toBeNull();
    expect(screen.getByRole("main").querySelector(".lex-cover .lex-mat")!.textContent).toBe("SB");
  });

  it("shows her neighbors as cards that lead to their own pages", () => {
    fake.results = [[]];
    show(page({ neighbors: [lexMember] }));
    const section = screen.getByRole("heading", { name: `More neighbors from ${lexProfile.card.neighborhood}` }).closest("section")!;
    expect(within(section).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe("/members/amara-singh-12");
  });

  it("offers Share on every page and Introduce me only on another member's", () => {
    fake.results = [[]];
    show(page());
    const cover = screen.getByRole("main").querySelector(".lex-cover-acts") as HTMLElement;
    expect(within(cover).getByRole("button", { name: /Share/ })).toBeTruthy();
    expect(within(cover).getByRole("button", { name: "Introduce me" })).toBeTruthy();
    cleanup();
    fake.results = [[]];
    show(page({ own: true }));
    const own = screen.getByRole("main").querySelector(".lex-cover-acts") as HTMLElement;
    expect(within(own).getByRole("button", { name: /Share/ })).toBeTruthy();
    expect(within(own).queryByRole("button", { name: "Introduce me" })).toBeNull();
  });

  it("mounts the lead form on another member's Business page only, and only then records the view", async () => {
    leads.form = 0; leads.views = 0;
    fake.results = [[]];
    show(page());
    expect(await screen.findByRole("heading", { name: "Work with Simone", level: 2 })).toBeTruthy();
    expect(leads.views).toBe(1);
    cleanup();
    for (const extra of [{ own: true }, { card: { ...lexProfile.card, tier: "member" as const } }]) {
      leads.form = 0; leads.views = 0;
      fake.results = [[]];
      show(page(extra));
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryByRole("heading", { name: /Work with/ })).toBeNull();
      expect([leads.form, leads.views]).toEqual([0, 0]);
      cleanup();
    }
  });

  it("offers Book a coffee on another member's cover and in the empty You both strip, in the spec's button order, never on her own page", () => {
    fake.results = [[]];
    show(page({ youBoth: [] }));
    const cover = screen.getByRole("main").querySelector(".lex-cover-acts") as HTMLElement;
    expect(within(cover).getAllByRole("button").map((b) => b.textContent)).toEqual(["Book a coffee", "Introduce me", expect.stringMatching(/Share/)]);
    const strip = screen.getByLabelText("What you share");
    expect(within(strip).getByRole("button", { name: "Book a coffee" })).toBeTruthy();
    expect(within(strip).queryByRole("link", { name: /Say hi/ })).toBeNull();
    cleanup();
    fake.results = [[]];
    show(page({ own: true, youBoth: null }));
    expect(screen.queryByRole("button", { name: "Book a coffee" })).toBeNull();
  });

  // SYE-94: the AI parts' "You both" sentence, when the server has one; the facts' line otherwise.
  describe("the You both sentence", () => {
    afterEach(() => { ai.summary = null; ai.asked = []; });
    const strip = () => screen.getByLabelText("What you share");

    it("shows the facts' line and asks nothing while the profile offers no sentence (the AI parts off)", async () => {
      fake.results = [[]];
      show(page());
      await settled("weekly");
      expect(strip().textContent).toContain("You both grew up in Serbia and go to Café Grumpy.");
      expect(ai.asked).toEqual([]);
    });

    it("shows a cached sentence from the profile without asking", async () => {
      fake.results = [[]];
      show(page({ youBothSummary: "You both grew up in Serbia and start the day at Café Grumpy." }));
      expect(strip().textContent).toContain("You both grew up in Serbia and start the day at Café Grumpy.");
      expect(strip().textContent).not.toContain("go to Café Grumpy");
      await settled("weekly");
      expect(ai.asked).toEqual([]);
    });

    it("asks for one when the profile says so, keeping the facts' line until it comes, and for good when none does", async () => {
      ai.summary = { summary: "You both grew up in Serbia and love a table at Café Grumpy." };
      fake.results = [[]];
      show(page({ youBothAsk: true }));
      expect(strip().textContent).toContain("go to Café Grumpy.");
      expect(await within(strip()).findByText("You both grew up in Serbia and love a table at Café Grumpy.")).toBeTruthy();
      expect(ai.asked).toEqual([{ slug: lexProfile.card.slug }]);
      cleanup();
      ai.summary = null;
      fake.results = [[]];
      show(page({ youBothAsk: true }));
      await waitFor(() => expect(ai.asked).toHaveLength(2));
      await act(async () => {});
      expect(strip().textContent).toContain("You both grew up in Serbia and go to Café Grumpy.");
    });

    it("never shows a sentence asked for earlier once the profile offers none, or for other facts", async () => {
      ai.summary = { summary: "You both grew up in Serbia and love a table at Café Grumpy." };
      fake.results = [[]];
      const view = show(page({ youBothAsk: true }));
      expect(await within(strip()).findByText("You both grew up in Serbia and love a table at Café Grumpy.")).toBeTruthy();
      // Her Favorites hidden since: one fact left, no sentence offered; the earlier one is not reused.
      const fewer = page({ youBoth: [{ prompt: "grew_up", text: "grew up in Serbia" }] });
      vi.spyOn(Route, "useLoaderData").mockReturnValue(fewer as never);
      view.rerender(<QueryClientProvider client={view.queryClient}><Page /></QueryClientProvider>);
      expect(strip().textContent).toContain("You both grew up in Serbia.");
      expect(strip().textContent).not.toContain("Café Grumpy");
      // Other facts, a sentence offered again: asked anew, never the old one meanwhile.
      ai.summary = null;
      const other = page({ youBoth: [{ prompt: "grew_up", text: "grew up in Serbia" }, { prompt: "school", text: "studied at Hunter College" }], youBothAsk: true });
      vi.spyOn(Route, "useLoaderData").mockReturnValue(other as never);
      view.rerender(<QueryClientProvider client={view.queryClient}><Page /></QueryClientProvider>);
      expect(strip().textContent).not.toContain("Café Grumpy");
      await waitFor(() => expect(ai.asked).toHaveLength(2));
      await act(async () => {});
      expect(strip().textContent).toContain("You both grew up in Serbia and studied at Hunter College.");
    });
  });

  it("shows her answer to this week's question, and none from an earlier week", async () => {
    const { mondayOf, addWeeks } = await import("@/features/weekly/weekly");
    side.weekly = [{ week: addWeeks(mondayOf(), -1), question: "Last week?", answer: "Old answer", tab: "fun" }];
    fake.results = [[]];
    show(page());
    await settled("weekly");
    expect(screen.queryByText("Old answer")).toBeNull();
    cleanup();
    side.weekly = [{ week: mondayOf(), question: "Best bagel in your constellation?", answer: "Kossar’s, toasted", tab: "favorites" }];
    fake.results = [[]];
    show(page());
    expect(await screen.findByText("Kossar’s, toasted")).toBeTruthy();
    expect(screen.getByText("Best bagel in your constellation?")).toBeTruthy();
  });

  it("adds the Guestbook tab only when the server lets this reader see it", async () => {
    fake.results = [[]];
    show(page());
    await settled("guestbook");
    expect(screen.queryByRole("tab", { name: "Guestbook" })).toBeNull();
    cleanup();
    side.guestbook = { notes: [], canWrite: false, canRemove: false };
    fake.results = [[]];
    show(page());
    expect(await screen.findByRole("tab", { name: "Guestbook" })).toBeTruthy();
  });

  it("an admin's Remove on a Guestbook note asks first, in the page's own confirm dialog", async () => {
    side.guestbook = { notes: [{ id: 1, body: "Lovely to meet you.", at: "2026-12-01T00:00:00Z", writer: { name: "Rosa Diaz" } }], canWrite: false, canRemove: true };
    fake.results = [[]];
    show(page());
    fireEvent.click(await screen.findByRole("tab", { name: "Guestbook" }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/Remove this note by Rosa Diaz\?/)).toBeTruthy();
  });

  it("adds My market before the Guestbook, only when the server lets this reader see it", async () => {
    side.guestbook = { notes: [], canWrite: false, canRemove: false };
    fake.results = [[]];
    show(page());
    await settled("market");
    expect(screen.queryByRole("tab", { name: "My market" })).toBeNull();
    cleanup();
    side.market = { name: "Simone", own: false, admin: false, items: [{ id: 1, kind: "give", title: "A box of tile samples" }] };
    fake.results = [[]];
    show(page());
    await screen.findByRole("tab", { name: "My market" });
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs.slice(-2)).toEqual(["My market", "Guestbook"]);
    fireEvent.click(screen.getByRole("tab", { name: "My market" }));
    expect(await screen.findByText("A box of tile samples")).toBeTruthy();
  });

  it("adds Articles after her own tabs and before My market, listing her published articles", async () => {
    side.market = { name: "Simone", own: false, admin: false, items: [] };
    side.articles = [{ id: "a1", slug: "tile-and-light-1", title: "Tile and light", excerpt: "Notes from a studio.", publishedAt: "2026-11-30T15:00:00Z", status: "published" }];
    fake.results = [[]];
    show(page());
    await screen.findByRole("tab", { name: "My market" });
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs.indexOf("Articles and socials")).toBe(tabs.indexOf("My market") - 1);
    fireEvent.click(screen.getByRole("tab", { name: "Articles and socials" }));
    expect(await screen.findByText("Tile and light")).toBeTruthy();
  });

  it("leaves Articles and socials out when the server says this reader may not see that tab", async () => {
    side.market = { name: "Simone", own: false, admin: false, items: [] };
    fake.results = [[]];
    show(page({ articles: undefined }));
    await screen.findByRole("tab", { name: "My market" });
    expect(screen.queryByRole("tab", { name: "Articles and socials" })).toBeNull();
  });

  it("puts her computed badges on the cover and her neighbors' on their cards, at most 3", async () => {
    const neighbor = { ...lexMember, key: "catalogue-41", catalogueNumber: 41, slug: "lena-cho-41", name: "Lena Cho" };
    side.badges = { [lexProfile.card.key]: ["founding", "connector", "storyteller", "star_of_the_month"], "catalogue-41": [] };
    fake.results = [[]];
    show(page({ neighbors: [neighbor] }));
    const cover = screen.getByRole("heading", { level: 1 }).closest("section")!;
    expect((await within(cover).findByRole("list", { name: "Badges" })).textContent).toBe("Founding MemberConnectorStoryteller");
    expect(within(screen.getByRole("article", { name: "Lena Cho" })).queryByRole("list", { name: "Badges" })).toBeNull();
  });

  it("lists her website and the socials she set beside her articles, each opening in a new tab", async () => {
    fake.results = [[]];
    show(page({ website: "https://softearth.example", socials: [{ prompt: "instagram", label: "Instagram", url: "https://www.instagram.com/softearth" }] }));
    fireEvent.click(await screen.findByRole("tab", { name: "Articles and socials" }));
    const links = within(screen.getByRole("list", { name: /’s links$/ })).getAllByRole("link");
    expect(links.map((l) => [l.textContent, l.getAttribute("href"), l.getAttribute("target")])).toEqual([
      ["Website ↗ (opens in a new tab)", "https://softearth.example", "_blank"],
      ["Instagram ↗ (opens in a new tab)", "https://www.instagram.com/softearth", "_blank"],
    ]);
  });

  it("draws no links list when she has set none", async () => {
    fake.results = [[]];
    show(page({ website: undefined, socials: undefined }));
    fireEvent.click(await screen.findByRole("tab", { name: "Articles and socials" }));
    expect(screen.queryByRole("list", { name: /’s links$/ })).toBeNull();
  });

  it("says when she hasn’t published an article yet", async () => {
    fake.results = [[]];
    show(page());
    fireEvent.click(await screen.findByRole("tab", { name: "Articles and socials" }));
    await settled("articles");
    expect(await screen.findByText(/hasn’t published an article yet/)).toBeTruthy();
  });

  it("keeps the Guestbook tab when its read fails, so its error and Retry show", async () => {
    side.guestbook = new Error("down");
    fake.results = [[]];
    show(page());
    fireEvent.click(await screen.findByRole("tab", { name: "Guestbook" }));
    expect(await screen.findByText("We couldn’t load the Guestbook.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(side.read.guestbook).toBeLessThan(5);
  });

  it("its 404 sends Sign in back to this page", () => {
    window.history.replaceState(null, "", "/members/simone-brooks-7");
    try {
      const NotFoundC = Route.options.notFoundComponent as React.ComponentType;
      renderWithQueries(<NotFoundC />);
      expect(within(screen.getByRole("navigation", { name: "Try instead" })).getByRole("link", { name: "Sign in" }).getAttribute("href"))
        .toBe(`/auth?next=${encodeURIComponent("/members/simone-brooks-7")}`);
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("only links a safe website", () => {
    fake.results = [[]];
    show(page({ website: "javascript:alert(1)" }));
    expect(screen.queryByRole("link", { name: /website/i })).toBeNull();
  });
});
