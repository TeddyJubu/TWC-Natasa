// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Profile } from "@/features/members/queries";
import { PROMPTS, REQUIRED_PROMPTS, type AnswerValue, type OwnLexicon, type PromptId } from "@/features/lexicon/prompts";
import { renderWithQueries } from "@/test/dom";

const lex = vi.hoisted(() => ({ saved: [] as unknown[], own: undefined as unknown, fail: false }));
const confirm = vi.hoisted(() => ({ askConfirm: vi.fn(async () => false) }));
vi.mock("@/app/layout/confirm", () => confirm);
// The welcome saves through the Lexicon's own save function, never a store of its own.
vi.mock("@/features/lexicon/fns", () => ({
  ownLexiconFn: async () => lex.own,
  saveLexiconFn: async ({ data }: { data: { answers: Record<string, unknown> } }) => {
    if (lex.fail) throw new Error("Couldn’t save just now.");
    lex.saved.push(data);
    const own = lex.own as OwnLexicon;
    lex.own = { ...own, answers: { ...own.answers, ...data.answers } };
    return lex.own;
  },
  lexiconDirectoryFn: async () => [], lexiconProfileFn: async () => null, meTooFn: async () => [], setMemberTierFn: async () => null,
}));
vi.mock("@/features/cal/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { YoureIn } from "./YoureIn";

const profile: Profile = {
  id: "u1", full_name: "Rosa Diaz", role_title: "Founder", business: "Diaz Bakery", neighborhood: "Astoria",
  specialty: "", bio: "", looking_for: "", website: "", avatar_path: null, business_logo_url: null, directory_visible: false,
  public_profile: false, status: "approved", catalogue_number: 27, member_since: "2026-01-05T12:00:00Z", card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "",
  created_at: "", updated_at: "",
};
const ownWith = (answers: Partial<Record<PromptId, AnswerValue>> = {}, lit = 0): OwnLexicon => ({
  answers, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members", articles: "everyone" },
  cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: lit >= 1, story: lit >= 2, business: lit >= 3, favorites: lit >= 4, looking: lit >= 5 }, lit, full: lit === 5 },
});
const ev = (n: number, status = "SCHEDULED") => ({
  uid: `e${n}`, slug: `event-${n}`, title: `Event ${n}`, description: null, category: null, coverImageUrl: null,
  startTime: `2026-12-1${n}T23:00:00Z`, endTime: `2026-12-1${n}T23:59:00Z`, timeZone: "America/New_York", location: null, capacity: null,
  status, host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});
const NEXT = ["cal", "events", { tab: "upcoming", take: 6 }] as const;

function renderWelcome(own: OwnLexicon, { avatar, events = [] }: { avatar?: string; events?: unknown[] } = {}) {
  lex.own = own;
  lex.saved = [];
  lex.fail = false;
  localStorage.removeItem("twc-youre-in:v1:u1");
  return renderWithQueries(<YoureIn userId="u1" profile={profile} avatar={avatar} />, [[NEXT, { events, total: events.length, categories: [], host: null }]]);
}
const panel = () => screen.getByRole("region", { name: "You’re in" });
/** "Prompt 2 of 5", whole: the number rolls in its own span as it changes. */
const promptLine = (n: number) => (_: string, el: Element | null) => el?.tagName === "P" && el.textContent === `Prompt ${n} of 5`;
const field = (id: PromptId) => screen.getByLabelText(`★ ${PROMPTS[id].label}`);

afterEach(() => { cleanup(); confirm.askConfirm.mockClear(); });

describe("the welcome on /account (Tiers §7 step 8, Lexicon §4 and §10)", () => {
  it("leads through the cover and the four ★ prompts, saving each through the Lexicon's save, and its star shows", async () => {
    renderWelcome(ownWith());
    expect(REQUIRED_PROMPTS).toEqual(["live_now", "what_i_do", "looking_for", "spot"]);
    expect(await within(panel()).findByText(promptLine(1))).toBeTruthy();
    expect(within(panel()).getByText(/Your profile star · 0 of 5 points/)).toBeTruthy();
    expect(within(panel()).getByText(/Headshot/).textContent).toMatch(/not yet/);
    fireEvent.click(within(panel()).getByRole("button", { name: "Next" }));
    expect(within(panel()).getByText(promptLine(2))).toBeTruthy();
    const save = within(panel()).getByRole("button", { name: "Save and continue" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(field("live_now"), { target: { value: "Astoria" } });
    fireEvent.click(save);
    await waitFor(() => expect(within(panel()).getByText(promptLine(3))).toBeTruthy());
    expect(lex.saved).toEqual([{ answers: { live_now: { kind: "place", place: "Astoria" } } }]);
    expect(field("what_i_do")).toBeTruthy();
    expect(within(panel()).queryByText(/show on my card/i)).toBeNull();
  });

  it("opens at the first step not done, and Skip moves on without saving", async () => {
    renderWelcome(ownWith({ live_now: { kind: "place", place: "Astoria" } }), { avatar: "me.jpg" });
    expect(await within(panel()).findByText(promptLine(3))).toBeTruthy();
    fireEvent.click(within(panel()).getByRole("button", { name: "Skip for now" }));
    expect(within(panel()).getByText(promptLine(4))).toBeTruthy();
    expect(field("looking_for")).toBeTruthy();
    expect(lex.saved).toEqual([]);
  });

  it("says all five are done, and where to change them, once they are", async () => {
    renderWelcome(ownWith({
      live_now: { kind: "place", place: "Astoria" }, what_i_do: { kind: "line", text: "I bake" },
      looking_for: { kind: "line", text: "Shops" }, spot: { kind: "name", name: "The park" },
    }, 3), { avatar: "me.jpg" });
    expect(await within(panel()).findByText(/All five prompts are done/)).toBeTruthy();
    expect(within(panel()).getByRole("link", { name: "Your lexicon" }).getAttribute("href")).toBe("#lexicon");
    expect(within(panel()).getByText(/3 of 5 points/)).toBeTruthy();
  });

  it("suggests her next two events from the public calendar, real ones only", async () => {
    renderWelcome(ownWith(), { events: [ev(1), ev(2, "CANCELLED"), ev(3)] });
    const list = within(panel()).getByRole("heading", { name: "Your next two events" }).parentElement!;
    expect(within(list).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Event 1", "/events/event-1"], ["Event 3", "/events/event-3"]]);
  });

  it("drops the events line when nothing is coming up, and keeps the visibility steps", async () => {
    renderWelcome(ownWith());
    await within(panel()).findByText(promptLine(1));
    expect(within(panel()).queryByRole("heading", { name: /next two events/i })).toBeNull();
    expect(within(panel()).getByRole("link", { name: /open visibility/i }).getAttribute("href")).toBe("#visibility");
  });

  it("Got it hides it for this account for good, and asks first when an answer isn't saved", async () => {
    renderWelcome(ownWith({}, 0), { avatar: "me.jpg" });
    expect(await within(panel()).findByText(promptLine(2))).toBeTruthy();
    fireEvent.change(field("live_now"), { target: { value: "Astoria" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(confirm.askConfirm).toHaveBeenCalledTimes(1));
    expect(panel()).toBeTruthy();
    confirm.askConfirm.mockResolvedValueOnce(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "Got it" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull());
    expect(localStorage.getItem("twc-youre-in:v1:u1")).toBe("1");
    cleanup();
    lex.own = ownWith();
    renderWithQueries(<YoureIn userId="u1" profile={profile} />);
    expect(screen.queryByRole("region", { name: "You’re in" })).toBeNull();
  });

  it("a failed save says so and keeps her answer on the same prompt", async () => {
    renderWelcome(ownWith(), { avatar: "me.jpg" });
    expect(await within(panel()).findByText(promptLine(2))).toBeTruthy();
    lex.fail = true;
    fireEvent.change(field("live_now"), { target: { value: "Astoria" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Save and continue" }));
    expect(await within(panel()).findByRole("alert")).toBeTruthy();
    expect(within(panel()).getByText(promptLine(2))).toBeTruthy();
    expect((field("live_now") as HTMLInputElement).value).toBe("Astoria");
  });
});
