// @vitest-environment jsdom
// /components shows the member features that shipped with the Lexicon (SYE-80) from seeded demo data: each reads only
// what the showcase seeded and sends nothing, so a click there never reaches the server.
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

const calls = vi.hoisted(() => [] as string[]);
const spy = vi.hoisted(() => (names: string[]) => Object.fromEntries(names.map((n) => [n, async () => { calls.push(n); throw new Error(`${n} reached the server`); }])));
vi.mock("@/features/guestbook/fns", () => spy(["guestbookFn", "ownGuestbookFn", "writeGuestbookNoteFn", "deleteOwnGuestbookNoteFn", "decideGuestbookNoteFn", "setGuestbookVisibilityFn", "adminRemoveGuestbookNoteFn"]));
vi.mock("@/features/market/fns", () => spy(["marketTabFn", "ownMarketFn", "saveMarketItemFn", "deleteMarketItemFn", "setMarketVisibilityFn", "removeMarketItemFn"]));
vi.mock("@/features/articles/fns", () => spy(["myArticlesFn", "articleFn", "memberArticlesFn", "publishArticleFn", "unpublishArticleFn", "removeArticleFn", "liftArticleLimitFn"]));
vi.mock("@/features/introductions/fns", () => spy(["introductionChoicesFn", "introduceFn"]));
vi.mock("@/features/lexicon/fns", () => spy(["lexiconDirectoryFn", "lexiconProfileFn", "meTooFn", "ownLexiconFn", "saveLexiconFn", "setMemberTierFn"]));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));
// These checks read the older sections under the library, never its specimens: each wave adds thousands of elements
// that every label and role lookup would walk, so the page is drawn here without them (each has its own test).
vi.mock("@/showcase/library", async (orig) => ({ ...(await orig<typeof import("@/showcase/library")>()), library: [] }));
vi.mock("@/index", async (orig) => ({ ...(await orig<object>()), CurvedGallery: () => <div data-testid="gallery" /> }));

import { Route } from "@/routes/components";

const Page = Route.options.component as React.ComponentType;
afterEach(() => { cleanup(); localStorage.clear(); calls.length = 0; });
const section = (name: string) => within(document.getElementById(name)!);

// "Prompt n of 5" spans an element, since the number rolls when it changes (`Changing`): read the whole line.
const promptLine = (n: number) => (_: string, el: Element | null) => el?.tagName === "P" && el.textContent === `Prompt ${n} of 5`;

it("shows each new member feature in its states, from seeded data, and sends nothing", async () => {
  renderWithQueries(<Page />);
  const access = section("Who it’s for");
  for (const words of ["Join to attend", "Come as a guest", "Tickets open soon.", "Pay at the door."]) expect(access.getByText(words)).toBeTruthy();

  const guestbook = section("Guestbook tab");
  expect(guestbook.getAllByText(/A true neighbor/)).toHaveLength(3);
  expect(guestbook.getByText(/Thank you for the introduction/)).toBeTruthy();
  // The reader who may write, and the empty book, which she may write in too.
  const [note] = guestbook.getAllByRole("textbox", { name: /Leave Ines a note/i });
  expect(guestbook.getAllByRole("textbox", { name: /Leave Ines a note/i })).toHaveLength(2);
  fireEvent.change(note!, { target: { value: "Lovely studio." } });
  fireEvent.click(guestbook.getAllByRole("button", { name: "Send note" })[0]!);

  const market = section("My market tab");
  for (const words of ["Hand-thrown mugs", "Ring light for a tripod", "Shipping boxes, 20 medium", "15% off a first portrait session"]) expect(market.getAllByText(words).length).toBeGreaterThan(0);
  // An admin's Take down asks, then fails at the specimen's client: the listing stays, and nothing reads the server.
  fireEvent.click(market.getByRole("button", { name: "Take down" }));
  fireEvent.click(market.getByRole("button", { name: "Take it down" }));
  await waitFor(() => expect(market.getByRole("alert").textContent).toMatch(/couldn’t take it down/));
  expect(market.getAllByText("Hand-thrown mugs")).toHaveLength(2);
  expect(market.getByText(/Your market is empty/)).toBeTruthy();

  const articles = section("Articles tab");
  expect(articles.getByRole("link", { name: "What a pop-up taught me about pricing" })).toBeTruthy();
  expect(articles.getByText("Ines hasn’t published an article yet.")).toBeTruthy();
  expect(articles.getByRole("link", { name: "Write one" })).toBeTruthy();

  // The welcome walks on: Next leaves the cover for the first ★ prompt.
  const welcome = section("Welcome prompts");
  expect(welcome.getByText(promptLine(1))).toBeTruthy();
  fireEvent.click(welcome.getByRole("button", { name: "Next" }));
  await waitFor(() => expect(welcome.getByText(promptLine(2))).toBeTruthy());

  // Its own note's Delete asks first, in the page's one confirm dialog.
  fireEvent.click(guestbook.getByRole("button", { name: "Delete my note" }));
  const ask = await screen.findByRole("alertdialog");
  expect(within(ask).getByText("Delete your note?")).toBeTruthy();
  fireEvent.click(within(ask).getByRole("button", { name: /Cancel|Keep/ }));

  fireEvent.click(section("Introduce me").getByRole("button", { name: "Introduce me" }));
  await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
  expect(within(screen.getByRole("dialog")).getByText(/Marisol Vega/)).toBeTruthy();

  await new Promise((r) => setTimeout(r, 50));
  expect(calls).toEqual([]);
});

it("on a phone the workbench list opens as she searches, folds away from its button with the search kept, and after a jump", () => {
  renderWithQueries(<Page />);
  const toggle = screen.getByRole("button", { name: /^Components/ });
  const list = screen.getByRole("navigation", { name: "Components" });
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(list.className).toContain("max-md:hidden");
  fireEvent.change(screen.getByRole("textbox", { name: "Search components" }), { target: { value: "Guestbook" } });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(list.className).not.toContain("max-md:hidden");
  fireEvent.click(toggle); // closed, and the search still filters the page
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(list.className).toContain("max-md:hidden");
  expect(document.getElementById("Guestbook tab")).toBeTruthy();
  expect(document.getElementById("Who it’s for")).toBeNull();
  fireEvent.click(toggle);
  fireEvent.click(within(list).getByRole("link", { name: "Guestbook tab" })); // a jump folds it away
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(document.getElementById("Guestbook tab")!.className).toContain("scroll-mt-24");
});
