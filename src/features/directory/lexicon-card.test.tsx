// @vitest-environment jsdom
// The Lexicon card (spec §2) and profile page (§3, §6, §9): what each version draws, what it leaves out, and how it
// turns over for a pointer, a tap and the keyboard without either face ever being reachable while out of sight.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { EmptySeatCard, LexiconCard } from "./LexiconCard";
import { forgetPointer } from "./pointer-track";
import { LexiconProfile } from "./LexiconProfile";
import { meTooLine, youBothLine } from "./lexicon-text";
import type { LexiconCard as Card } from "./lexicon-shape";
import { lexAmbassador, lexBusiness, lexEmptyProfile, lexMember, lexMonth, lexNoPhoto, lexOwnProfile, lexProfile } from "@/showcase/lexicon-fixtures";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

// jsdom has no PointerEvent, so a fired pointer event would carry no pointerType.
if (!("PointerEvent" in window)) {
  class PointerEvent extends MouseEvent {
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerType = init.pointerType ?? "";
      // jsdom's MouseEvent has no movement either: an enter without history reads it.
      for (const k of ["movementX", "movementY"] as const) Object.defineProperty(this, k, { value: init[k] ?? 0 });
    }
  }
  Object.assign(window, { PointerEvent });
}

const faces = (card: HTMLElement) => ({ front: card.querySelector(".lex-front") as HTMLElement, back: card.querySelector(".lex-back") as HTMLElement });
const cardOf = (c: Card, props: Partial<React.ComponentProps<typeof LexiconCard>> = {}) => {
  renderWithQueries(<LexiconCard card={c} {...props} />);
  return screen.getByRole("article", { name: c.name });
};

/** A mouse coming onto the card and moving on it, as a person's does. */
const hoverOver = (card: HTMLElement) => {
  fireEvent.pointerEnter(card, { pointerType: "mouse", clientX: 10, clientY: 10 });
  fireEvent.pointerMove(card, { pointerType: "mouse", clientX: 20, clientY: 14 });
};

describe("LexiconCard front", () => {
  it("draws the tab, polaroid, italic name, work, pill, Currently line and stickers from the payload", () => {
    const card = cardOf(lexMember);
    const { front } = faces(card);
    expect(card.dataset.con).toBe("wq");
    expect(front.querySelector(".lex-tab")!.textContent).toBe("Western QueensStar #12");
    expect(within(front).getByRole("heading", { level: 3 }).textContent).toBe(lexMember.name);
    expect(within(front).getByText("Ceramic artist · Soft Earth Studio")).toBeTruthy();
    expect(front.querySelector(".lex-pill")!.textContent).toBe("Astoria");
    expect(front.querySelector(".lex-currently")!.textContent).toBe("Currently: glazing 40 mugs for the spring market");
    expect(within(front).getByRole("list", { name: "Badges" }).textContent).toBe("Founding");
    expect(front.querySelector(".lex-polaroid img")!.getAttribute("alt")).toBe(lexMember.imageAlt);
  });

  it("shows her computed badges once read, at most 3, and none when she has none", () => {
    const { front } = faces(cardOf(lexMember, { badges: ["founding", "connector", "storyteller", "star_of_the_month"] }));
    expect(within(front).getByRole("list", { name: "Badges" }).textContent).toBe("Founding MemberConnectorStoryteller");
    cleanup();
    expect(within(faces(cardOf(lexMember, { badges: [] })).front).queryByRole("list", { name: "Badges" })).toBeNull();
  });

  it("drops what she hasn't filled: no business, no Currently, no stickers, initials instead of a photo", () => {
    const card = cardOf(lexNoPhoto);
    const { front } = faces(card);
    expect(within(front).getByText("Bookkeeper")).toBeTruthy();
    expect(front.textContent).not.toContain("·  ");
    expect(front.querySelector(".lex-currently")).toBeNull();
    expect(front.querySelector(".lex-stickers")).toBeNull();
    expect(front.querySelector("img")).toBeNull();
    expect(front.querySelector(".lex-mat")!.textContent).toBe("TN");
    expect(front.querySelector(".lex-fullstar")).toBeNull();
  });

  it("no constellation known: no constellation named on the tab", () => {
    const card = cardOf({ ...lexNoPhoto, constellation: undefined });
    expect(card.querySelector(".lex-tab")!.textContent).toBe("Star #41");
  });

  it("Business: the gold star ribbon and her promotion on the back", () => {
    const card = cardOf(lexBusiness);
    expect(within(card).getByRole("img", { name: "Business member" })).toBeTruthy();
    expect(faces(card).back.querySelector(".lex-promo")!.textContent).toContain("Free 30-minute renovation consult");
    expect(card.querySelector(".lex-fullstar")!.textContent).toBe("Full star");
  });

  it("Nonprofit carries Business benefits: the ribbon and her promotion", () => {
    const card = cardOf({ ...lexBusiness, tier: "nonprofit" });
    expect(within(card).getByRole("img", { name: "Business member" })).toBeTruthy();
    expect(card.querySelector(".lex-promo")).not.toBeNull();
  });

  it("Guest: the basic card, front only, with no Currently line and Learn more instead of Turn over", () => {
    const card = cardOf({ ...lexMember, tier: "guest", basic: true, currently: undefined });
    expect(faces(card).back).toBeNull();
    expect(within(card).queryByRole("button", { name: /Turn over/ })).toBeNull();
    expect(within(card).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe("/members/amara-singh-12");
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    hoverOver(card);
    act(() => { vi.advanceTimersByTime(500); });
    vi.unstubAllGlobals();
    vi.useRealTimers();
    expect(card.hasAttribute("data-flipped")).toBe(false);
    expect(faces(card).front.hasAttribute("inert")).toBe(false);
  });

  it("a back with only Looking for sets it at the top as her answer and points to her page", () => {
    const card = cardOf({ ...lexMember, back: { answers: [], lookingFor: "A photographer for spring" } });
    const body = faces(card).back.querySelector(".lex-back-body")!;
    expect(body.getAttribute("data-sparse")).toBe("only");
    expect(body.querySelector(".lex-looking-t")!.textContent).toBe("A photographer for spring");
    expect(body.querySelector(".lex-back-note")!.textContent).toBe(`More of ${lexMember.name.split(" ")[0]}’s lexicon is on her page.`);
    expect(body.querySelector("dl")).toBeNull();
  });

  it("a back with nothing on it is not offered: no Turn over, no hover turn, Learn more on the front", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    const card = cardOf({ ...lexMember, back: { answers: [] } });
    expect(faces(card).back).toBeNull();
    expect(within(card).queryByRole("button", { name: /Turn over/ })).toBeNull();
    expect(within(card).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe(`/members/${lexMember.slug}`);
    hoverOver(card);
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    cleanup();
    const visitor = cardOf({ ...lexMember, back: { answers: [] } }, { version: "visitor" });
    expect(faces(visitor).back).not.toBeNull();
  });

  it("a promotion is never shown for a tier other than Business, and Member has no ribbon", () => {
    const card = cardOf({ ...lexMember, back: { ...lexMember.back, promotion: "20% off" } });
    expect(within(card).queryByRole("img", { name: "Business member" })).toBeNull();
    expect(card.querySelector(".lex-promo")).toBeNull();
  });

  it("Ambassador: a label on the tab, a sticker, and the bigger card where asked; never without the flag", () => {
    const card = cardOf(lexAmbassador, { lead: true });
    expect(card.querySelector(".lex-tab b")!.textContent).toBe("Ambassador");
    expect(card.classList.contains("lex-card--lead")).toBe(true);
    expect(within(card).getAllByRole("list", { name: "Badges" })[0]!.textContent).toBe("FoundingAmbassador");
    cleanup();
    const plain = cardOf({ ...lexAmbassador, ambassador: false }, { lead: true });
    expect(plain.querySelector(".lex-tab b")).toBeNull();
    expect(plain.classList.contains("lex-card--lead")).toBe(false);
  });
});

describe("LexiconCard back and turning over", () => {
  it("the back: up to three answers she picked under their short card labels, Looking for in one line, Learn more to her page and Say hi", () => {
    const card = cardOf(lexMember);
    const { back } = faces(card);
    expect([...back.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["Grew up in", "Reading", "Favorite spot"]);
    expect(back.querySelector("dd")!.textContent).toBe("Belgrade, Serbia");
    expect(back.querySelector(".lex-looking .lex-looking-t")!.textContent).toContain("A shop that wants");
    expect(within(back).getByRole("link", { name: /Learn more/ }).getAttribute("href")).toBe("/members/amara-singh-12");
    expect(within(back).getByRole("link", { name: /Say hi/ }).getAttribute("href")).toBe("/contact");
  });

  it("starts on the front with the back inert; activating the turn button (click or the browser's Enter) shows the back, inerts the front and moves focus", () => {
    const card = cardOf(lexMember);
    const { front, back } = faces(card);
    expect(back.hasAttribute("inert")).toBe(true);
    expect(front.hasAttribute("inert")).toBe(false);
    const turn = within(front).getByRole("button", { name: "Turn over: read Amara’s lexicon" });
    fireEvent.click(turn);
    expect(card.hasAttribute("data-flipped")).toBe(true);
    expect(front.hasAttribute("inert")).toBe(true);
    expect(back.hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(within(back).getByRole("button", { name: "Turn Amara’s card back" }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    expect(document.activeElement).toBe(turn);
  });

  it("a card drawn under a resting pointer (the map's dialog) waits for the pointer to move before it turns", () => {
    vi.useFakeTimers();
    const card = cardOf(lexMember);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 40, clientY: 40 }); // where she clicked, then rested
    fireEvent.pointerEnter(card, { pointerType: "mouse", clientX: 40, clientY: 40 });
    fireEvent.pointerMove(card, { pointerType: "mouse", clientX: 40, clientY: 40 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    fireEvent.pointerMove(card, { pointerType: "mouse", clientX: 48, clientY: 42 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("a card scrolled under a parked pointer waits for it to move", () => {
    vi.useFakeTimers();
    const card = cardOf(lexMember);
    act(() => { vi.advanceTimersByTime(1000); }); // on the sheet a while, as the directory's cards are
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 60, clientY: 30 }); // parked in the gap above it
    fireEvent.pointerEnter(card, { pointerType: "mouse", clientX: 60, clientY: 30 }); // the page scrolls; it arrives
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("a card the pointer crosses into and stops on turns, with no second move", () => {
    vi.useFakeTimers();
    const card = cardOf(lexMember);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    fireEvent.pointerMove(document, { pointerType: "mouse", clientX: 30, clientY: 40 }); // in the gutter
    fireEvent.pointerEnter(card, { pointerType: "mouse", clientX: 40, clientY: 40 });
    fireEvent.pointerMove(card, { pointerType: "mouse", clientX: 40, clientY: 40 }); // the same crossing's move
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(true);
    vi.unstubAllGlobals();
  });

  it("on a fresh page, the first crossing onto a card turns it; a card drawn under the resting pointer waits", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    forgetPointer(); // no move seen yet
    const crossed = cardOf(lexMember);
    fireEvent.pointerEnter(crossed, { pointerType: "mouse", clientX: 40, clientY: 40, movementX: 6, movementY: 0 });
    fireEvent.pointerMove(crossed, { pointerType: "mouse", clientX: 40, clientY: 40, movementX: 6, movementY: 0 });
    act(() => { vi.advanceTimersByTime(500); });
    expect(crossed.hasAttribute("data-flipped")).toBe(true);
    cleanup();

    forgetPointer();
    const drawn = cardOf(lexMember);
    fireEvent.pointerEnter(drawn, { pointerType: "mouse", clientX: 40, clientY: 40 }); // a boundary event: no movement
    act(() => { vi.advanceTimersByTime(500); });
    expect(drawn.hasAttribute("data-flipped")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("hover turns it for a fine pointer only, after a short pause; touch is left to the tap", () => {
    vi.useFakeTimers();
    const card = cardOf(lexMember);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    fireEvent.pointerEnter(card, { pointerType: "touch" });
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    hoverOver(card);
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(true);
    fireEvent.pointerLeave(card, { pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(500); });
    expect(card.hasAttribute("data-flipped")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("a hover that turns the card while one of its controls has keyboard focus takes the focus across", () => {
    vi.useFakeTimers();
    const card = cardOf(lexMember);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("hover: hover"), media: q, addEventListener() {}, removeEventListener() {} }));
    const { front, back } = faces(card);
    within(front).getByRole("button", { name: "Turn over: read Amara’s lexicon" }).focus();
    hoverOver(card);
    act(() => { vi.advanceTimersByTime(500); });
    expect(document.activeElement).toBe(within(back).getByRole("button", { name: "Turn Amara’s card back" }));
    fireEvent.pointerLeave(card, { pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(500); });
    expect(document.activeElement).toBe(within(front).getByRole("button", { name: "Turn over: read Amara’s lexicon" }));
    vi.unstubAllGlobals();
  });

  it("shows her uploaded business logo beside her work line", () => {
    const card = cardOf({ ...lexBusiness, logo: "/media/avatars/logo.webp" });
    expect(within(faces(card).front).getByAltText("Common Ground Architecture logo").getAttribute("src")).toBe("/media/avatars/logo.webp");
  });

  it("the turn button's name starts with the words it shows, Turn over (WCAG 2.5.3), for a member and a visitor", () => {
    for (const version of ["member", "visitor"] as const) {
      const turn = cardOf(lexMember, { version }).querySelector(".lex-turn") as HTMLElement;
      expect(turn.textContent).toContain("Turn over");
      expect(turn.getAttribute("aria-label")).toMatch(/^Turn over\b/);
      cleanup();
    }
  });

  it("Visitor view: front only; the back invites her to join and names no answer", () => {
    const card = cardOf(lexMember, { version: "visitor" });
    const { back } = faces(card);
    expect(back.querySelector("dl")).toBeNull();
    expect(back.textContent).not.toContain("Belgrade");
    expect(back.textContent).not.toContain("A shop that wants");
    expect(within(back).getByRole("link", { name: /Join to read more/ }).getAttribute("href")).toBe("/join");
    expect(within(back).queryByRole("link", { name: /Learn more|Say hi/ })).toBeNull();
  });

  it("no phase 2 or 3 button on a card or her page", () => {
    renderWithQueries(<><LexiconCard card={lexBusiness} /><LexiconProfile profile={lexProfile} month={{ status: "ok", events: [] }} loadMeToo={() => Promise.resolve([])} /></>);
    for (const gone of [/Book a coffee/i, /Refer her/i, /Introduce me/i, /Share/i, /QR/i, /Guestbook/i]) expect(screen.queryByRole("button", { name: gone }) ?? screen.queryByRole("link", { name: gone })).toBeNull();
  });

  it("the CSS turns it only with motion allowed; under reduced motion the faces swap without turning", () => {
    const css = readFileSync(`${process.cwd()}/src/app/twc-lexicon.css`, "utf8");
    const reduced = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduced).toMatch(/\.lex-inner, \.lex-card\[data-flipped\] \.lex-inner \{ transform: none; transition: none; \}/);
    expect(reduced).toMatch(/\.lex-card:not\(\[data-flipped\]\) \.lex-back, \.lex-card\[data-flipped\] \.lex-front \{ visibility: hidden; \}/);
  });
});

describe("EmptySeatCard", () => {
  it("a dashed seat: Your name here · Ambassador wanted, with Apply", () => {
    renderWithQueries(<EmptySeatCard con="uptown" />);
    const card = screen.getByRole("article");
    expect(card.classList.contains("lex-card--seat")).toBe(true);
    expect(within(card).getByRole("heading").textContent).toBe("Your name here");
    expect(within(card).getByText("Ambassador wanted")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Apply/ }).getAttribute("href")).toBe("/contact");
  });
});

describe("LexiconProfile", () => {
  const load = vi.fn(() => Promise.resolve([lexMember]));
  const page = (p = lexProfile) => renderWithQueries(<LexiconProfile profile={p} month={{ status: "ok", events: lexMonth }} loadMeToo={load} />);

  it("the cover: name as the page heading, work, pill, star number, constellation, member since, star", () => {
    page();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(lexBusiness.name);
    expect(screen.getByText("Western Queens · Member since 2026")).toBeTruthy();
    expect(screen.getAllByText("Star #7").length).toBeGreaterThan(0);
    expect(screen.getByRole("img", { name: "Profile star: 5 of 5 points lit" })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Say hi/ }).getAttribute("href")).toBe("/contact");
  });

  it("You both reads as one sentence, only when the payload has it", () => {
    expect(youBothLine([{ prompt: "grew_up", text: "grew up in Serbia" }, { prompt: "spot", text: "go to Café Grumpy" }])).toBe("You both grew up in Serbia and go to Café Grumpy");
    page();
    expect(screen.getByText("You both grew up in Serbia and go to Café Grumpy.")).toBeTruthy();
    cleanup();
    page(lexEmptyProfile);
    expect(screen.getByText("Find out what you share. Book a coffee.")).toBeTruthy();
    cleanup();
    page(lexOwnProfile);
    expect(screen.queryByLabelText("What you share")).toBeNull();
  });

  it("only the tabs in the payload, as notebook tabs", () => {
    page();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["My story", "My business", "Looking for", "Favorites", "This month"]);
    cleanup();
    page({ ...lexProfile, tabs: lexProfile.tabs.filter((t) => t.id !== "story") });
    expect(screen.queryByRole("tab", { name: "My story" })).toBeNull();
  });

  it("favorites carry Me too with the count, and its list loads only when opened", async () => {
    expect(meTooLine("book", 4)).toBe("4 members love this book");
    expect(meTooLine("book", 1)).toBe("1 member loves this book");
    page();
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByRole("button", { name: /You too, and 3 more/ })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: /4 members have it on repeat/ })).toBeTruthy();
    expect(within(panel).getByText(/No one else yet/).tagName).toBe("P");
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("button", { name: /1 member loves this book/ }));
    expect(await screen.findByRole("link", { name: lexMember.name })).toBeTruthy();
    expect(load).toHaveBeenCalledWith("book");
  });

  it("This month lists the events from her RSVPs", () => {
    page();
    fireEvent.click(screen.getByRole("tab", { name: "This month" }));
    expect(within(screen.getByRole("tabpanel")).getByRole("link", { name: /Sunday coffee in Astoria/ }).getAttribute("href")).toBe("/events/sunday-coffee-astoria");
  });

  it("§9 empty states: her own page invites her to fill it, another's to say hi", () => {
    page(lexOwnProfile);
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    expect(screen.getByText("Your Favorites page is empty. Add 3 and light up a point of your star.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Fill it in" }).getAttribute("href")).toBe("/account");
    expect(screen.queryByRole("link", { name: /Say hi/ })).toBeNull();
    cleanup();
    page(lexEmptyProfile);
    fireEvent.click(screen.getByRole("tab", { name: "Favorites" }));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByText("Thao hasn’t filled this page yet. Ask her a question?")).toBeTruthy();
    expect(within(panel).getByRole("link", { name: /Say hi/ }).getAttribute("href")).toBe("/contact");
  });
});
