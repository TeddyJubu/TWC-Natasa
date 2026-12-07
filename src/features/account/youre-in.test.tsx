// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { Profile } from "@/features/members/queries";
import { PROMPTS, REQUIRED_PROMPTS, type AnswerValue, type OwnLexicon, type PromptId } from "@/features/lexicon/prompts";
import { renderWithQueries } from "@/test/dom";

const lex = vi.hoisted(() => ({ saved: [] as unknown[], own: undefined as unknown }));
// The welcome saves through the Lexicon's own save function, never a store of its own.
vi.mock("@/features/lexicon/fns", () => ({
  ownLexiconFn: async () => lex.own,
  saveLexiconFn: async ({ data }: { data: { answers: Record<string, unknown> } }) => {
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
  answers, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members" },
  cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: lit > 0, story: false, business: false, favorites: false, looking: false }, lit, full: false },
});
const ev = (n: number, status = "SCHEDULED") => ({
  uid: `e${n}`, slug: `event-${n}`, title: `Event ${n}`, description: null, category: null, coverImageUrl: null,
  startTime: `2026-12-1${n}T23:00:00Z`, endTime: `2026-12-1${n}T23:59:00Z`, timeZone: "America/New_York", location: null, capacity: null,
  status, host: { name: null, username: null }, goingCount: 0, maybeCount: 0, spotsLeft: null, attendees: [],
});
const NEXT = ["cal", "events", { tab: "upcoming", take: 2 }] as const;

function renderWelcome(own: OwnLexicon, { avatar, events = [] }: { avatar?: string; events?: unknown[] } = {}) {
  lex.own = own;
  lex.saved = [];
  localStorage.removeItem("twc-youre-in:v1:u1");
  return renderWithQueries(<YoureIn userId="u1" profile={profile} avatar={avatar} />, [[NEXT, { events, total: events.length, categories: [], host: null }]]);
}
const panel = () => screen.getByRole("region", { name: "You’re in" });
const field = (id: PromptId) => screen.getByLabelText(`★ ${PROMPTS[id].label}`);

afterEach(() => cleanup());

describe("the welcome on /account (Tiers §7 step 8, Lexicon §4 and §10)", () => {
  it("leads through the cover and the four ★ prompts, saving each through the Lexicon's save, and its star shows", async () => {
    renderWelcome(ownWith());
    expect(REQUIRED_PROMPTS).toEqual(["live_now", "what_i_do", "looking_for", "spot"]);
    expect(await within(panel()).findByText("Prompt 1 of 5")).toBeTruthy();
    expect(within(panel()).getByText(/Your profile star · 0 of 5 points/)).toBeTruthy();
    expect(within(panel()).getByText(/Headshot/).textContent).toMatch(/not yet/);
    fireEvent.click(within(panel()).getByRole("button", { name: "Next" }));
    expect(within(panel()).getByText("Prompt 2 of 5")).toBeTruthy();
    const save = within(panel()).getByRole("button", { name: "Save and continue" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(field("live_now"), { target: { value: "Astoria" } });
    fireEvent.click(save);
    await waitFor(() => expect(within(panel()).getByText("Prompt 3 of 5")).toBeTruthy());
    expect(lex.saved).toEqual([{ answers: { live_now: { kind: "place", place: "Astoria" } } }]);
    expect(field("what_i_do")).toBeTruthy();
    expect(within(panel()).queryByText(/show on my card/i)).toBeNull();
  });

  it("opens at the first step not done, and Skip moves on without saving", async () => {
    renderWelcome(ownWith({ live_now: { kind: "place", place: "Astoria" } }), { avatar: "me.jpg" });
    expect(await within(panel()).findByText("Prompt 3 of 5")).toBeTruthy();
    fireEvent.click(within(panel()).getByRole("button", { name: "Skip for now" }));
    expect(within(panel()).getByText("Prompt 4 of 5")).toBeTruthy();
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
    await within(panel()).findByText("Prompt 1 of 5");
    expect(within(panel()).queryByRole("heading", { name: /next two events/i })).toBeNull();
    expect(within(panel()).getByRole("link", { name: /open visibility/i }).getAttribute("href")).toBe("#visibility");
  });
});
