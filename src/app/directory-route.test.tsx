// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { chooseValue, paragraph, renderWithQueries } from "@/test/dom";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { Route } from "@/routes/_authenticated/directory";

// jsdom has no PointerEvent, so a fired pointer event would carry no pointerType.
if (!window.PointerEvent) {
  class TestPointerEvent extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? ""; }
  }
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
}

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const Page = Route.options.component as React.ComponentType;
afterEach(() => {
  cleanup();
  fake.reset();
});

const slugOf = (name: string, i: number) => `${name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${i}`;
const member = (i: number, name: string, neighborhood: string, extra: Record<string, unknown> = {}) => ({
  key: `catalogue-${i}`, catalogueNumber: i, slug: slugOf(name, i), name, role: "Owner", business: `Shop ${i}`, neighborhood, constellation: "wq",
  tier: "member", founding: false, ambassador: false, starFull: false, back: { answers: [], lookingFor: "A studio to share" }, ...extra,
});
// 13 members: one more than a sheet holds.
const MEMBERS = [member(3, "Lucía Ferreira", "Woodside"), ...Array.from({ length: 12 }, (_, i) => member(i + 10, `Member ${i + 10}`, "Astoria"))];
const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: true, admin: false }],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
  [["lexicon", "directory"], MEMBERS],
];
const sheet = () => screen.getByRole("list", { name: /Members, page/ });
const map = () => screen.getByRole("img", { name: /Planning-style map/ });
const star = (name: string) => [...map().querySelectorAll<SVGGElement>(".mk")].find((g) => g.querySelector("title")?.textContent?.startsWith(name))!;
const SEARCH = "Search the directory by name, business, or specialty";
const conSelect = () => screen.getByRole("combobox", { name: "Constellation" });
// ponytail: every name here is invented; the repository is public, so no real member ever appears in a test.

describe("/directory", () => {
  it("stays out of search", () => {
    const meta = (Route.options.head as () => { meta: Record<string, string>[] })().meta;
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
  });

  it("shows twelve Lexicon cards a page under one h1, beside the constellation map", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Women-owned, nearby"]);
    expect(within(sheet()).getAllByRole("article")).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(within(sheet()).getAllByRole("article")).toHaveLength(1);
    expect(screen.getByText("Page 2 of 2")).toBeTruthy();
    // Every member the map can place is a star at her neighborhood (Woodside and Astoria are both drawn).
    expect(star("Lucía Ferreira")?.querySelector("title")?.textContent).toBe("Lucía Ferreira · Owner, Shop 3 (Woodside)");
    expect([...map().querySelectorAll(".mk title")].filter((t) => t.textContent?.endsWith("(Astoria)"))).toHaveLength(12);
  });

  it("a card turns over to her page; a map star opens her card in the page's one dialog", () => {
    renderWithQueries(<Page />, seed);
    const card = within(sheet()).getByRole("article", { name: "Lucía Ferreira" });
    fireEvent.click(within(card).getByRole("button", { name: "Turn over: read Lucía’s lexicon" }));
    expect(within(card).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe("/members/lucia-ferreira-3");
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(star("Lucía Ferreira"));
    const dialog = screen.getByRole("dialog", { name: "Lucía Ferreira" });
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe("Lucía Ferreira");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  });

  it("on the guest tier: the locked line and no card, even with cards in the cache", () => {
    const locked = "Directory and chat rooms come with Member. Become a Member.";
    renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: true, admin: false, locked: { directory: locked } }], ...seed.slice(1)]);
    expect(screen.getByText(paragraph(locked))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a Member." }).getAttribute("href")).toBe("/membership");
    expect(screen.queryByRole("list", { name: /Members, page/ })).toBeNull();
    expect(screen.queryByText("Lucía Ferreira")).toBeNull();
  });

  it("keeps the server's order, which places Business and Nonprofit members first (lexiconDirectory)", () => {
    const withBusiness = [...seed.slice(0, 2), [["lexicon", "directory"], [member(40, "Bea Business", "Astoria", { tier: "business" }), ...MEMBERS]]] as [unknown[], unknown][];
    renderWithQueries(<Page />, withBusiness);
    expect(within(sheet()).getAllByRole("heading")[0]!.textContent).toBe("Bea Business");
  });

  it("names each card at h2, straight under the page's h1 (no level skipped)", () => {
    renderWithQueries(<Page />, seed);
    const names = within(sheet()).getAllByRole("heading").filter((h) => h.classList.contains("lex-name"));
    expect(names.length).toBeGreaterThan(0);
    for (const h of names) expect(h.tagName).toBe("H2");
  });

  // Audit A-49, owner's answer to question 26: the grid is the keyboard path, so the map is a picture.
  it("keeps the map out of the tab order and offers it no controls; the select and the cards are the keyboard path", () => {
    renderWithQueries(<Page />, seed);
    expect(map().querySelectorAll("[tabindex], [role=button], a, button")).toHaveLength(0);
    // Each member the map draws has a card whose front is a button that turns it over.
    expect(screen.getAllByRole("button", { name: /^Turn over: read .+’s lexicon$/ })).toHaveLength(12);
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getAllByRole("button", { name: /^Turn over: read .+’s lexicon$/ })).toHaveLength(1);
  });

  // A finger covers several stars on the whole map: there it picks a constellation, and zoomed in the star nearest to it.
  it("a tap on the map zooms to a constellation first, then opens the nearest star; a mouse opens the star it is on", () => {
    renderWithQueries(<Page />, seed);
    const tap = (el: Element, at = { clientX: 0, clientY: 0 }) => { fireEvent.pointerDown(el, { pointerType: "touch", ...at }); fireEvent.click(el, at); };
    const size = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 326, bottom: 400, x: 0, y: 0, width: 326, height: 400 } as DOMRect);
    tap(star("Lucía Ferreira"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(conSelect().textContent).toBe("Western Queens");
    // Eighteen pixels beside her star, on the land around it.
    const [x0, y0, w] = map().getAttribute("viewBox")!.split(" ").map(Number);
    const dot = star("Lucía Ferreira").querySelector("circle")!;
    const unit = 326 / w!, at = { clientX: (Number(dot.getAttribute("cx")) - x0!) * unit, clientY: (Number(dot.getAttribute("cy")) - y0!) * unit };
    tap(map(), { clientX: at.clientX + 2000, clientY: at.clientY });
    expect(screen.queryByRole("dialog")).toBeNull();
    tap(map(), { clientX: at.clientX + 18, clientY: at.clientY });
    expect(screen.getByRole("dialog", { name: "Lucía Ferreira" })).toBeTruthy();
    size.mockRestore();
  });

  it("a tap at the edge of the zoomed map never opens a star the zoom has put out of sight", () => {
    renderWithQueries(<Page />, seed);
    const size = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, right: 326, bottom: 400, x: 0, y: 0, width: 326, height: 400 } as DOMRect);
    fireEvent.click(map().querySelector('[data-callout="nb"]')!);
    // Woodside's star is a few pixels above what North Brooklyn's zoom shows.
    const [x0, y0, w] = map().getAttribute("viewBox")!.split(" ").map(Number);
    const dot = star("Lucía Ferreira").querySelector("circle")!, unit = 326 / w!;
    const above = (y0! - Number(dot.getAttribute("cy"))) * unit;
    expect(above).toBeGreaterThan(0);
    expect(above).toBeLessThan(20);
    const at = { clientX: (Number(dot.getAttribute("cx")) - x0!) * unit, clientY: 2 };
    fireEvent.pointerDown(map(), { pointerType: "touch", ...at });
    fireEvent.click(map(), at);
    expect(screen.queryByRole("dialog")).toBeNull();
    size.mockRestore();
  });

  it("says which of the members a page holds, for a phone's swiped row", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.getByText("1–12 of 13")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("13 of 13")).toBeTruthy();
  });

  it("names the constellation select by its visible label, outside any label element", () => {
    renderWithQueries(<Page />, seed);
    const trigger = conSelect();
    expect(trigger.closest("label")).toBeNull();
    const label = document.querySelector<HTMLLabelElement>(`label[for="${trigger.id}"]`);
    expect(label?.textContent).toBe("Constellation");
    expect(screen.queryByText("Neighborhood", { selector: ".dir-hood-l" })).toBeNull();
  });

  it("filters by constellation, by neighborhood and by an accent-free search", () => {
    renderWithQueries(<Page />, seed);
    fireEvent.click(screen.getByRole("button", { name: "Woodside 1" }));
    expect(within(sheet()).getAllByRole("article")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "All 13" }));
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "lucia" } });
    expect(within(sheet()).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Lucía Ferreira"]);
    expect(screen.getByText("1 of 13 match")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "" } });
    // North Brooklyn has none of them; the map's constellation and the select agree.
    fireEvent.click(map().querySelector('[data-con="nb"]')!);
    expect(conSelect().textContent).toBe("North Brooklyn");
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    chooseValue(conSelect(), "wq");
    expect(within(sheet()).getAllByRole("article")).toHaveLength(12);
  });

  it("says what the search reads, and finds a member by her specialty, which no card draws", () => {
    renderWithQueries(<Page />, [...seed.slice(0, 2), [["lexicon", "directory"], [member(40, "Bea Baker", "Astoria", { specialty: "Catering" }), ...MEMBERS]]] as [unknown[], unknown][]);
    expect(screen.getByText("Search members in all five constellations: a designer in North Brooklyn, a wellness practitioner in Western Queens.")).toBeTruthy();
    expect(screen.getByPlaceholderText("Search by name, business, or specialty")).toBe(screen.getByRole("searchbox", { name: SEARCH }));
    expect(screen.queryByText(/Catering/)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "catering" } });
    expect(within(sheet()).getAllByRole("article").map((a) => a.getAttribute("aria-label"))).toEqual(["Bea Baker"]);
  });

  it("marks this week's pick on her card, in her place, and on the card her star opens", () => {
    renderWithQueries(<Page />, [...seed.slice(0, 2), [["lexicon", "directory"], MEMBERS.map((m) => (m.key === "catalogue-3" ? { ...m, featured: true } : m))]] as [unknown[], unknown][]);
    const marks = screen.getAllByText("Featured this week");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest("article")!.getAttribute("aria-label")).toBe("Lucía Ferreira");
    fireEvent.click(star("Lucía Ferreira"));
    expect(within(screen.getByRole("dialog", { name: "Lucía Ferreira" })).getByText("Featured this week")).toBeTruthy();
  });

  it("marks nobody when no one is picked", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByText("Featured this week")).toBeNull();
  });

  it("ends the last page with \"More members joining\", never an earlier page or a search", () => {
    renderWithQueries(<Page />, seed);
    const more = () => screen.queryByRole("heading", { level: 2, name: "More members joining" });
    expect(more()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(sheet().lastElementChild!.textContent).toBe("+More members joiningProfiles on the way. New members are added as they finish their headshots and profiles.");
    expect(more()).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "lucia" } });
    expect(within(sheet()).getAllByRole("article")).toHaveLength(1);
    expect(more()).toBeNull();
  });

  it("offers a way back from a search nobody matches", () => {
    renderWithQueries(<Page />, seed);
    fireEvent.click(screen.getByRole("button", { name: "Woodside 1" }));
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "nobody-here" } });
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    expect(screen.getByText("Try another name, specialty or neighborhood.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect((screen.getByRole("searchbox", { name: SEARCH }) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "All 13" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("tells a declined account the truth and where to ask, with no promise of entry and no cards", async () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: true }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "declined", catalogue_number: null }, avatarUrl: undefined }],
    ]);
    expect(screen.getByText(/your application wasn’t approved/i)).toBeTruthy();
    expect(screen.queryByText(/welcomed in/i)).toBeNull();
    expect(screen.getByRole("link", { name: /contact us/i }).getAttribute("href")).toBe("/contact");
    await act(() => new Promise((r) => setTimeout(r, 20)));
    expect(screen.queryByRole("list", { name: /Members, page/ })).toBeNull();
    expect(fake.calls).not.toContainEqual(["lexiconDirectoryFn"]);
    expect(fake.calls).not.toContainEqual(["rosterFn"]);
  });

  it("shows a pending account no member at all, only that the directory unlocks once she's welcomed in", async () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication: false }],
      // Even a roster already in the cache is never drawn here.
      [["roster"], { leads: {}, members: [{ name: "Ada Roster", hood: "Greenpoint", constellation: "NB", photo: "/media/roster/ada.webp" }] }],
    ]);
    expect(screen.queryByText("Ada Roster")).toBeNull();
    expect(screen.queryByRole("link", { name: "Directory" })).toBeNull(); // nor is the directory in her nav
    expect(screen.getByText("Directory and chat rooms unlock once you’re welcomed in.")).toBeTruthy();
    // The locked slot is what she sees, so the footer is drawn; main takes no height of its own (member-pages-layout.test.tsx).
    expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
    expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
    // No application on file: the next step is to apply (UX audit LCK-01).
    expect(screen.getByRole("link", { name: /start your application/i }).getAttribute("href")).toBe("/join");
    await act(() => new Promise((r) => setTimeout(r, 20)));
    // No cards, no search, no map.
    expect(screen.queryByRole("list", { name: /Members, page/ })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("img", { name: /Planning-style map/ })).toBeNull();
    expect(fake.calls).not.toContainEqual(["lexiconDirectoryFn"]);
  });
  it("a pending applicant (application on file) reads the same line with no /join link; a declined account gets none either", () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication: true }],
    ]);
    expect(screen.getByText("Directory and chat rooms unlock once you’re welcomed in.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /start your application/i })).toBeNull();
    cleanup();
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: false, declined: true }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "declined", catalogue_number: null }, avatarUrl: undefined, hasApplication: false }],
    ]);
    expect(screen.queryByRole("link", { name: /start your application/i })).toBeNull();
    expect(document.querySelector("a[href='/join']")).toBeNull();
  });

  // UX audit LCK-02: six skeleton cards folding into one line moved the page (CLS 0.16–0.24) for every non-member.
  it("while it doesn't yet know who is looking, shows one quiet line, not the cards' skeleton", () => {
    fake.results = [new Promise(() => {})]; // the viewer read never settles
    const { container } = renderWithQueries(<Page />, [[["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined }]]);
    expect(container.querySelector(".ui-skel")).toBeNull();
    expect(container.querySelector(".ui-loading[role='status']")).toBeTruthy();
    expect(fake.calls).toContainEqual(["viewerFn"]);
  });

  it("keeps the cards' skeleton for a member while her directory loads", () => {
    fake.results = [new Promise(() => {}), new Promise(() => {})]; // the directory and badges never settle
    const { container } = renderWithQueries(<Page />, seed.filter(([key]) => key[0] !== "lexicon"));
    expect(container.querySelector(".ui-skel.dir-skel")).toBeTruthy();
    expect(container.querySelector(".ui-loading")).toBeNull();
  });
});
