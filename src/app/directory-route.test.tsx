// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { chooseValue, paragraph, renderWithQueries } from "@/test/dom";

vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/roster/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/follows/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("maplibre-gl", () => import("@/test/fake-maplibre"));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { fake } from "@/test/fake-fns";
import { maps, webgl } from "@/test/fake-maplibre";
import { geo, lngLat } from "@/features/directory/geo";
import { MemberDirectory } from "@/features/directory/MemberDirectory";
import { Route } from "@/routes/directory";

// jsdom has no PointerEvent, so a fired pointer event would carry no pointerType.
if (!window.PointerEvent) {
  class TestPointerEvent extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerType = init.pointerType ?? ""; }
  }
  window.PointerEvent = TestPointerEvent as unknown as typeof PointerEvent;
}

const Page = () => <MemberDirectory user={{ id: "u1", name: "Rosa", email: "u1@x.test" }} />;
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
// On Business, whose directory is all five constellations; a Member's is further down.
const seed: [unknown[], unknown][] = [
  [["viewer"], { signedIn: true, member: true, admin: false, business: true, constellation: "wq" }],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
  [["lexicon", "directory"], MEMBERS],
  [["follows"], []],
];
const sheet = () => screen.getByRole("list", { name: "Members" });
const seeMore = () => screen.queryByRole("button", { name: "See more members" });
const viewAll = () => screen.queryByRole("button", { name: "View all members" });
const withCards = (...cards: unknown[]): [unknown[], unknown][] => [...seed.slice(0, 2), [["lexicon", "directory"], cards], [["follows"], []]];
const map = () => screen.getByRole("img", { name: /^Map of New York/ });
/** Her mark on the map (by her catalogue number), once the map has loaded and drawn it. */
const star = (i: number) => map().querySelector<HTMLElement>(`[data-pin="catalogue-${i}"]`)!;
const drawn = () => vi.waitFor(() => { if (!map().querySelector(".mk")) throw new Error("the map has drawn no one yet"); });
const paintOf = (layer: string) => maps.at(-1)!.layers[layer]!.paint;
/** A press on a constellation's land. */
const pressLand = (con: string) => act(() => maps.at(-1)!.fire("clickgeojson-fill-constellations", { features: [{ id: con, properties: { con } }] }));
const SEARCH = "Search the directory by name, business, or specialty";
const hoodSelect = () => screen.getByRole("combobox", { name: "Neighborhood" });
const conSelect = () => screen.getByRole("combobox", { name: "Constellation" });
// ponytail: every name here is invented; the repository is public, so no real member ever appears in a test.

describe("/directory", () => {
  it("stays out of search, for a member and for a visitor, each under its own title", () => {
    const meta = (user: unknown) => (Route.options.head as (of: unknown) => { meta: Record<string, string>[] })({ match: { context: { user } } }).meta;
    for (const user of [null, { id: "u1" }]) expect(meta(user)).toContainEqual({ name: "robots", content: "noindex" });
    expect(meta({ id: "u1" })[0]).toEqual({ title: "Members — The Women’s Collective" });
    expect(meta(null)[0]).toEqual({ title: "Directory — The Women’s Collective" });
  });

  it("shows six members at random under one h1 beside the map, then everyone at View all members, with the focus on the first it brought", async () => {
    renderWithQueries(<Page />, seed);
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Women-owned, nearby"]);
    const names = () => within(sheet()).getAllByRole("heading").map((h) => h.textContent);
    const before = within(sheet()).getAllByRole("article"), six = names();
    expect(new Set(six).size).toBe(6);
    fireEvent.click(viewAll()!);
    const cards = within(sheet()).getAllByRole("article");
    expect(cards).toHaveLength(13);
    expect(cards.slice(0, 6)).toEqual(before); // the six stay where they are
    expect(names().slice(0, 13).sort()).toEqual(MEMBERS.map((m) => m.name).sort()); // each once
    expect(document.activeElement).toBe(within(cards[6]!).getByRole("button", { name: /^View profile/ }));
    expect(screen.getByText("Showing 13 of 13 members").getAttribute("role")).toBe("status");
    expect(seeMore()).toBeNull();
    // Every member the map can place is a star at her neighborhood (Woodside and Astoria are both drawn).
    await drawn();
    expect(map().querySelectorAll(".mk")).toHaveLength(13);
    expect(map().querySelector(".dmap-tip")).toBeNull();
    fireEvent.mouseEnter(star(3).closest(".mk")!.parentElement!);
    expect([...map().querySelectorAll(".dmap-tip > *")].map((e) => e.textContent)).toEqual(["Lucía Ferreira", "Owner, Shop 3", "Woodside"]);
    fireEvent.mouseLeave(star(3).closest(".mk")!.parentElement!);
    expect(map().querySelector(".dmap-tip")).toBeNull();
  });

  const FULL = member(3, "Lucía Ferreira", "Woodside", {
    tier: "business", founding: true, specialty: "Wedding flowers", line: "Flowers for small weddings.", industry: "Makers & retail", website: "https://shop.test", currently: "potting bulbs",
    socials: [{ prompt: "instagram", label: "Instagram", url: "https://instagram.test/lucia" }, { prompt: "linkedin", label: "LinkedIn", url: "javascript:alert(1)" }],
    back: { answers: [{ prompt: "grew_up", tab: "story", label: "Where did you grow up?", text: "Porto", value: { kind: "place", place: "Porto" } }], lookingFor: "A studio to share", promotion: "10% off in January" },
  });

  it("a card says who she is, and only what she has filled in", () => {
    renderWithQueries(<Page />, withCards(FULL, member(4, "Bo Bare", "", { constellation: undefined, role: "", business: "" })));
    const card = within(sheet()).getByRole("article", { name: "Lucía Ferreira" });
    expect(card.textContent).toBe("LFBusinessLucía FerreiraOwnerShop 3Woodside · Western QueensFlowers for small weddings.View profile of Lucía Ferreira →");
    expect(card.querySelector("img")).toBeNull(); // no photo: her initials, never a stand-in
    expect(within(sheet()).getByRole("article", { name: "Bo Bare" }).textContent).toBe("BBBo BareView profile of Bo Bare →");
  });

  it("View profile and a map star open her profile in the page's one dialog, with what the Lexicon card's back held", async () => {
    renderWithQueries(<Page />, withCards(FULL));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^View profile of Lucía Ferreira/ }));
    const dialog = screen.getByRole("dialog", { name: "Lucía Ferreira" });
    expect(within(dialog).getByRole("heading", { level: 2 }).textContent).toBe("Lucía Ferreira");
    const facts = [...dialog.querySelectorAll("dt")].map((dt) => [dt.textContent, dt.nextElementSibling!.textContent]);
    expect(facts).toEqual([["Specialties", "Wedding flowers"], ["Industry", "Makers & retail"], ["Grew up in", "Porto"], ["Now", "10% off in January"], ["Looking for", "A studio to share"]]);
    expect(within(dialog).getByText("potting bulbs", { exact: false }).textContent).toBe("Currently: potting bulbs");
    expect(within(dialog).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe("/members/lucia-ferreira-3");
    expect(within(dialog).getByRole("link", { name: /Say hi/ }).getAttribute("href")).toBe("/contact");
    // Following (2026-12-21): the same constellation as hers, so she may follow her from here.
    expect(within(dialog).getByRole("button", { name: "Follow Lucía Ferreira" })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: /Website/ }).getAttribute("href")).toBe("https://shop.test");
    expect(within(dialog).getByRole("link", { name: /Instagram/ })).toBeTruthy();
    expect(within(dialog).queryByRole("link", { name: /LinkedIn/ })).toBeNull(); // only an http(s) address is a link
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await drawn();
    fireEvent.click(star(3));
    expect(screen.getByRole("dialog", { name: "Lucía Ferreira" })).toBeTruthy();
  });

  it("her own profile offers her page, and no Say hi to herself", () => {
    renderWithQueries(<Page />, withCards(member(1, "Rosa Own", "Astoria")));
    fireEvent.click(screen.getByRole("button", { name: /^View profile of Rosa Own/ }));
    const dialog = screen.getByRole("dialog", { name: "Rosa Own" });
    expect(within(dialog).queryByRole("link", { name: /Say hi/ })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: /^Follow/ })).toBeNull();
    expect(within(dialog).getByRole("link", { name: /Learn more/ })).toBeTruthy();
  });

  it("the badges are the stored facts: the founder, Business for Business and Nonprofit, none for nobody; the founding flag is no badge on the photo", () => {
    renderWithQueries(<Page />, withCards(member(1, "Ada F", "Astoria", { founder: true, founding: true }), member(2, "Bea N", "Astoria", { tier: "nonprofit", founding: true }), member(4, "Cy M", "Astoria")));
    const on = (name: string) => [...(screen.getByRole("article", { name }).querySelector(".dcard-badges")?.children ?? [])].map((b) => b.textContent);
    expect(on("Ada F")).toEqual(["Founder"]);
    expect(on("Bea N")).toEqual(["Business"]);
    expect(on("Cy M")).toEqual([]);
  });

  it("a founding member's name stands plain, on her card and in her dialog (owner's request, 2026-12-24)", () => {
    renderWithQueries(<Page />, withCards(member(1, "Ada Founder", "Astoria", { founding: true })));
    fireEvent.click(screen.getByRole("button", { name: /^View profile of Ada Founder/ }));
    for (const el of [within(sheet()).getByRole("article", { name: "Ada Founder", hidden: true }), screen.getByRole("dialog", { name: "Ada Founder" })]) {
      expect(el.querySelector("h2")!.innerHTML).toBe("Ada Founder");
      expect(el.querySelector(".ui-fsign")).toBeNull();
    }
  });

  it("filters by industry, offering only those a listed member has, in the design's order; a member with none shows under All", () => {
    renderWithQueries(<Page />, withCards(member(1, "Ada F", "Astoria", { industry: "Finance & legal" }), member(2, "Bea N", "Astoria", { industry: "Health & wellness" }), member(4, "Cy M", "Astoria"), member(5, "Di T", "Astoria", { industry: "Technology" })));
    const pills = screen.getByRole("group", { name: "Industry" });
    expect(within(pills).getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Health & wellness", "Finance & legal", "Technology"]);
    expect(within(sheet()).getAllByRole("article")).toHaveLength(4);
    fireEvent.click(within(pills).getByRole("button", { name: "Finance & legal" }));
    expect(within(sheet()).getAllByRole("article").map((a) => a.getAttribute("aria-label"))).toEqual(["Ada F"]);
    expect(screen.getByText("1 of 4 members match")).toBeTruthy();
  });

  it("draws the six anew for each visit and keeps them through a visit's refetch", () => {
    const names = () => within(sheet()).getAllByRole("heading").map((h) => h.textContent);
    const chance = vi.spyOn(Math, "random").mockReturnValue(0);
    const { queryClient } = renderWithQueries(<Page />, seed);
    const first = names();
    expect(first).toEqual(MEMBERS.slice(0, 6).map((m) => m.name));
    chance.mockReturnValue(0.999);
    act(() => { queryClient.setQueryData(["lexicon", "directory"], [...MEMBERS, member(50, "New Here", "Astoria")]); });
    expect(names()).toEqual(first);
    cleanup();
    renderWithQueries(<Page />, seed);
    expect(names()).toEqual(MEMBERS.slice(-6).reverse().map((m) => m.name));
    chance.mockRestore();
  });

  it("searched or filtered, lists every match in the server's order, twelve at a time", () => {
    renderWithQueries(<Page />, seed);
    chooseValue(conSelect(), "wq");
    expect(within(sheet()).getAllByRole("heading").map((h) => h.textContent)).toEqual(MEMBERS.slice(0, 12).map((m) => m.name));
    expect(viewAll()).toBeNull();
    fireEvent.click(seeMore()!);
    expect(within(sheet()).getAllByRole("article")).toHaveLength(13);
  });

  it("draws no industry pills while no one's industry is known", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByRole("group", { name: "Industry" })).toBeNull();
  });

  it("a Business member is a pin at her neighborhood, and a chosen constellation dims the other four", async () => {
    renderWithQueries(<Page />, withCards(FULL, member(4, "Cy M", "Astoria")));
    await drawn();
    expect(star(3).querySelector(".mpin")).toBeTruthy();
    expect(star(4).querySelector(".mpin")).toBeNull();
    expect(star(4).querySelector(".mstar")).toBeTruthy();
    expect(paintOf("geojson-line-constellations")["line-width"]).toBe(1.2);
    expect([...map().querySelectorAll("[data-callout]")].map((e) => e.textContent)).toEqual(["North BrooklynLive · Founding 50", "Western QueensLive", "Brownstone BrooklynLive", "Uptown ManhattanLive", "Downtown ManhattanLive"]);
    chooseValue(conSelect(), "wq");
    // The chosen one's shape and edge are strong, any other's faint; her neighborhoods are named and the callouts gone.
    expect(paintOf("geojson-line-constellations")["line-width"]).toEqual(["case", ["==", ["get", "con"], "wq"], 1.8, 0.6]);
    expect(map().querySelectorAll(".mk.is-on")).toHaveLength(2);
    expect(map().querySelectorAll("[data-callout]")).toHaveLength(0);
    expect([...map().querySelectorAll(".dmap-hood")].map((e) => e.textContent)).toContain("Jackson Heights");
    // At once for a visitor who asked for less motion (as the tests' own matchMedia says), eased for anyone else.
    expect(maps.at(-1)!.moves).toEqual([0]);
    const motion = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: false } as MediaQueryList);
    const back = screen.getByRole("button", { name: "All five constellations" });
    back.focus();
    fireEvent.click(back);
    motion.mockRestore();
    expect(maps.at(-1)!.moves).toEqual([0, 900]);
    expect(conSelect().textContent).toBe("All five constellations");
    expect(document.activeElement?.id).toBe("directory-map"); // the button is gone (MEM-1)
    expect(map().querySelectorAll("[data-callout]")).toHaveLength(5);
  });

  it("on the guest tier: the locked line and no card, even with cards in the cache", () => {
    const locked = "Directory and chat rooms come with Member. Become a Member.";
    renderWithQueries(<Page />, [[["viewer"], { signedIn: true, member: true, admin: false, locked: { directory: locked } }], ...seed.slice(1)]);
    expect(screen.getByText(paragraph(locked))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a Member." }).getAttribute("href")).toBe("/membership");
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(screen.queryByText("Lucía Ferreira")).toBeNull();
  });

  it("filtered, keeps the server's order, which places Business and Nonprofit members first (lexiconDirectory)", () => {
    const withBusiness = [...seed.slice(0, 2), [["lexicon", "directory"], [member(40, "Bea Business", "Astoria", { tier: "business" }), ...MEMBERS]]] as [unknown[], unknown][];
    renderWithQueries(<Page />, withBusiness);
    chooseValue(conSelect(), "wq");
    expect(within(sheet()).getAllByRole("heading")[0]!.textContent).toBe("Bea Business");
  });

  it("names each card at h2, straight under the page's h1 (no level skipped)", () => {
    renderWithQueries(<Page />, seed);
    const names = within(sheet()).getAllByRole("heading");
    expect(names.length).toBeGreaterThan(0);
    for (const h of names) expect(h.tagName).toBe("H2");
  });

  // Audit A-49, owner's answer to question 26: the grid is the keyboard path, so the map is a picture.
  it("keeps the map out of the tab order and offers it no controls; the select and the cards are the keyboard path", async () => {
    renderWithQueries(<Page />, seed);
    await drawn();
    expect(map().querySelectorAll("[tabindex], [role=button], a, button")).toHaveLength(0);
    // Each member the map draws has a card with a button that opens the same dialog.
    expect(screen.getAllByRole("button", { name: /^View profile of / })).toHaveLength(6);
    fireEvent.click(viewAll()!);
    expect(screen.getAllByRole("button", { name: /^View profile of / })).toHaveLength(13);
  });

  // A finger covers several stars on the whole map: there it picks a constellation, and zoomed in the star nearest to it.
  const FRAME = { left: 0, top: 0, right: 326, bottom: 400, x: 0, y: 0, width: 326, height: 400 } as DOMRect; // fake-maplibre's
  const placeOf = (el: HTMLElement) => {
    // The marks hold no place of their own in jsdom, so ask the map, as MapLibre would.
    const pin = el.dataset.pin!, i = MEMBERS.findIndex((m) => m.key === pin), hood = MEMBERS[i]!.neighborhood;
    return maps.at(-1)!.project(lngLat(geo.spots[hood]![MEMBERS.slice(0, i).filter((m) => m.neighborhood === hood).length]!));
  };
  const tap = (el: Element, at = { clientX: 0, clientY: 0 }) => { fireEvent.pointerDown(el, { pointerType: "touch", ...at }); fireEvent.click(el, at); };

  it("a tap on the map zooms to a constellation first, then opens the nearest star; a mouse opens the star it is on", async () => {
    renderWithQueries(<Page />, seed);
    await drawn();
    const size = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(FRAME);
    tap(star(3));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(conSelect().textContent).toBe("Western Queens");
    // Eighteen pixels beside her star, on the land around it.
    const { x, y } = placeOf(star(3));
    tap(map(), { clientX: x + 2000, clientY: y });
    expect(screen.queryByRole("dialog")).toBeNull();
    tap(map(), { clientX: x + 18, clientY: y });
    expect(screen.getByRole("dialog", { name: "Lucía Ferreira" })).toBeTruthy();
    size.mockRestore();
  });

  it("a tap at the edge of the zoomed map never opens a star the zoom has put out of sight", async () => {
    renderWithQueries(<Page />, seed);
    await drawn();
    const size = vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(FRAME);
    pressLand("nb");
    // Every one of them is in Western Queens. A tap at the frame's edge, nearest to one the zoom has put outside it, opens none.
    const outside = MEMBERS.map((m) => placeOf(star(m.catalogueNumber))).filter(({ x, y }) => x < 0 || x > 326 || y < 0 || y > 400);
    expect(outside.length).toBeGreaterThan(0);
    for (const { x, y } of outside) {
      tap(map(), { clientX: Math.min(326, Math.max(0, x)), clientY: Math.min(400, Math.max(0, y)) });
      expect(screen.queryByRole("dialog")).toBeNull();
    }
    size.mockRestore();
  });

  it("without WebGL the map says so, and the menu and the cards carry on", async () => {
    webgl.on = false;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithQueries(<Page />, seed);
    expect(await screen.findByText(/^The map can’t be drawn in this browser\./)).toBeTruthy();
    expect(within(sheet()).getAllByRole("article")).toHaveLength(6);
    chooseValue(conSelect(), "nb");
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    webgl.on = true;
    quiet.mockRestore();
  });

  // Owner's answer, 2026-12-19: "they can see the constellations but not the members of that constellations for now".
  describe("on the Member plan, whose members are her own constellation's", () => {
    const own = (viewer: object, neighborhood: string | null, cards: unknown[] = MEMBERS): [unknown[], unknown][] => [
      [["viewer"], { signedIn: true, member: true, admin: false, ...viewer }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1, neighborhood }, avatarUrl: undefined }],
      [["lexicon", "directory"], cards],
    ];
    it("says whose members she reads; another constellation is named and shows none, with the way back and the plan that does", () => {
      renderWithQueries(<Page />, own({ constellation: "wq" }, "Astoria"));
      expect(document.querySelector(".twc-phd")!.textContent).toBe("Directory & mapWomen-owned, nearbySearch the members of Western Queens, your own constellation.Western Queens only");
      expect(within(sheet()).getAllByRole("article")).toHaveLength(6);
      expect(map()).toBeTruthy();
      chooseValue(conSelect(), "nb");
      expect(screen.getByText("North Brooklyn members see each other")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Upgrade to Business." }).getAttribute("href")).toBe("/membership");
      expect(screen.queryByText(/No members match|No one is listed/)).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Back to your constellation" }));
      expect(within(sheet()).getAllByRole("article")).toHaveLength(6);
    });
    it.each([[null, "Choose your neighborhood first"], ["Yonkers", "No constellation where you are yet"]])("with neighborhood %s: %s", (hood, title) => {
      renderWithQueries(<Page />, own({}, hood, []));
      expect(screen.getByText(title)).toBeTruthy();
      expect(screen.queryByText(/No one is listed/)).toBeNull();
      expect(screen.queryAllByRole("link", { name: "Choose your neighborhood" })).toHaveLength(hood ? 0 : 1);
    });
  });

  it("keeps the two selects out of any label element", () => {
    renderWithQueries(<Page />, seed);
    for (const trigger of [conSelect(), hoodSelect()]) expect(trigger.closest("label")).toBeNull();
  });

  it("filters by constellation, by neighborhood and by an accent-free search", async () => {
    renderWithQueries(<Page />, seed);
    chooseValue(hoodSelect(), "Woodside");
    expect(hoodSelect().textContent).toBe("Woodside (1)");
    expect(within(sheet()).getAllByRole("article")).toHaveLength(1);
    chooseValue(hoodSelect(), "all");
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "lucia" } });
    expect(within(sheet()).getAllByRole("heading").map((h) => h.textContent)).toEqual(["Lucía Ferreira"]);
    expect(screen.getByText("1 of 13 members match")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "" } });
    // North Brooklyn has none of them; the map's constellation and the select agree.
    await drawn();
    pressLand("nb");
    expect(conSelect().textContent).toBe("North Brooklyn");
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    chooseValue(conSelect(), "wq");
    expect(within(sheet()).getAllByRole("article")).toHaveLength(12);
  });

  it("says what the search reads, and finds a member by her specialty, which her card leaves to her dialog", () => {
    renderWithQueries(<Page />, [...seed.slice(0, 2), [["lexicon", "directory"], [member(40, "Bea Baker", "Astoria", { specialty: "Catering" }), ...MEMBERS]]] as [unknown[], unknown][]);
    expect(screen.getByText("Search members in all five constellations: a designer in North Brooklyn, a wellness practitioner in Western Queens.")).toBeTruthy();
    expect(screen.getByPlaceholderText("Search by name, business, or specialty")).toBe(screen.getByRole("searchbox", { name: SEARCH }));
    expect(screen.queryByText(/Catering/)).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "catering" } });
    expect(within(sheet()).getAllByRole("article").map((a) => a.getAttribute("aria-label"))).toEqual(["Bea Baker"]);
  });

  it("marks this week's pick on her card, in her place, and in her dialog", async () => {
    renderWithQueries(<Page />, withCards(...MEMBERS.map((m) => (m.key === "catalogue-12" ? { ...m, featured: true } : m))));
    chooseValue(conSelect(), "wq");
    const marks = screen.getAllByText("Featured this week");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.closest("li")).toBe(sheet().children[3]);
    await drawn();
    fireEvent.click(star(12));
    expect(within(screen.getByRole("dialog", { name: "Member 12" })).getByText("Featured this week")).toBeTruthy();
  });

  it("marks nobody when no one is picked", () => {
    renderWithQueries(<Page />, seed);
    expect(screen.queryByText("Featured this week")).toBeNull();
  });

  it("ends the whole list with \"More members joining\", never a part of it or a search", () => {
    renderWithQueries(<Page />, seed);
    const more = () => screen.queryByRole("heading", { level: 2, name: "More members joining" });
    expect(more()).toBeNull();
    fireEvent.click(viewAll()!);
    expect(sheet().lastElementChild!.textContent).toBe("+More members joiningProfiles on the wayNew members are added as they finish their headshots and profiles.");
    expect(more()).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "lucia" } });
    expect(within(sheet()).getAllByRole("article")).toHaveLength(1);
    expect(more()).toBeNull();
  });

  it("offers a way back from a search nobody matches", () => {
    renderWithQueries(<Page />, seed);
    chooseValue(hoodSelect(), "Woodside");
    fireEvent.change(screen.getByRole("searchbox", { name: SEARCH }), { target: { value: "nobody-here" } });
    expect(screen.getByText("No members match yet.")).toBeTruthy();
    expect(screen.getByText("Try another name, specialty, industry or neighborhood.")).toBeTruthy();
    screen.getByRole("button", { name: "Show everyone" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Show everyone" }));
    expect((screen.getByRole("searchbox", { name: SEARCH }) as HTMLInputElement).value).toBe("");
    expect(hoodSelect().textContent).toBe("All neighborhoods");
    expect(document.activeElement).toBe(screen.getByRole("searchbox", { name: SEARCH }));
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
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(fake.calls).not.toContainEqual(["lexiconDirectoryFn"]);
    expect(fake.calls).not.toContainEqual(["rosterFn"]);
  });

  it("opens for an admin with no membership as it does for a member, never asking her to apply", () => {
    renderWithQueries(<Page />, [
      [["viewer"], { signedIn: true, member: false, admin: true, declined: false }],
      [["profile", "u1"], { profile: { full_name: "Rosa", status: "pending", catalogue_number: null }, avatarUrl: undefined, hasApplication: false }],
      [["lexicon", "directory"], MEMBERS],
    ]);
    expect(within(sheet()).getAllByRole("article").length).toBeGreaterThan(0);
    expect(screen.queryByText(/welcomed in|One step before/i)).toBeNull();
    expect(screen.getByRole("main").querySelector("a[href^='/join']")).toBeNull(); // the page's own words; the footer is every page's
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
    expect(screen.queryByRole("list", { name: "Members" })).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByRole("img", { name: /^Map of New York/ })).toBeNull();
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

  it("keeps the cards' skeleton for a member while her directory loads, the filters and the map already in place", () => {
    fake.results = [new Promise(() => {}), new Promise(() => {})]; // the directory and badges never settle
    const { container } = renderWithQueries(<Page />, seed.filter(([key]) => key[0] !== "lexicon"));
    expect(container.querySelector(".dir-cols .ui-skel.dir-skel")).toBeTruthy();
    expect([conSelect(), hoodSelect(), map()]).toHaveLength(3);
    expect(container.querySelector(".dir-pills-wait")).toBeTruthy(); // the pills' row is kept, and no "0 members" is said
    expect(screen.queryByText(/\d+ members?/)).toBeNull();
    expect(container.querySelector(".ui-loading")).toBeNull();
  });
});
