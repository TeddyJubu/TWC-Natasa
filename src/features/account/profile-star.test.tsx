// @vitest-environment jsdom
// Her profile star and the point beside it on /account (owner's design, 2026-12-19): under the page's own state, over
// the Lexicon's and the profile's own saves.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import type { AnswerValue, OwnLexicon, PromptId, StarPoint } from "@/features/lexicon/prompts";
import { ownLexiconQuery } from "@/features/lexicon/queries";
import type { Profile } from "@/features/members/queries";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

const lex = vi.hoisted(() => ({ saved: [] as unknown[], own: undefined as unknown, fail: false }));
vi.mock("@/features/lexicon/fns", () => ({
  // A read takes its time, as over a network: the question is gone before its save's own refetches are in.
  ownLexiconFn: async () => { await new Promise((r) => setTimeout(r, 30)); return lex.own; },
  saveLexiconFn: async ({ data }: { data: { answers?: object; visibility?: object } }) => {
    if (lex.fail) throw new Error("Couldn’t save just now.");
    lex.saved.push(data);
    const own = lex.own as OwnLexicon;
    lex.own = { ...own, answers: { ...own.answers, ...data.answers }, visibility: { ...own.visibility, ...data.visibility } };
    return lex.own;
  },
  lexiconDirectoryFn: async () => [], lexiconProfileFn: async () => null, meTooFn: async () => [], setMemberTierFn: async () => null,
}));
vi.mock("@/features/lexicon-ai/fns", () => ({ helperStateFn: async () => null, youBothSummaryFn: async () => null }));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { PointPanel } from "./PointPanel";
import { ProfileStar } from "./ProfileStar";
import { POINT_ORDER, coverOf, firstOpenPoint, progressOf, type PointProgress } from "./star-points";

const profile: Profile = {
  id: "u1", full_name: "Rosa Diaz", role_title: "Founder", business: "Diaz Bakery", neighborhood: "Astoria",
  specialty: "", bio: "", looking_for: "", website: "", avatar_path: null, business_logo_url: null, cover_path: null, directory_visible: false,
  public_profile: false, status: "approved", catalogue_number: 27, member_since: "2026-01-05T12:00:00Z", card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "",
  created_at: "", updated_at: "",
};
const ownWith = (answers: Partial<Record<PromptId, AnswerValue>> = {}, lit: StarPoint[] = []): OwnLexicon => ({
  answers, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members", articles: "everyone" },
  cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: lit.includes("cover"), story: lit.includes("story"), business: lit.includes("business"), favorites: lit.includes("favorites"), looking: lit.includes("looking") }, lit: lit.length, full: lit.length === 5 },
});

function Star({ start, p, adminOnly }: { start?: StarPoint; p: Profile; adminOnly?: boolean }) {
  const [point, setPoint] = React.useState(start);
  const saved = useQuery(ownLexiconQuery("u1")).data;
  if (!saved) return null;
  const now = point ?? firstOpenPoint(saved.star);
  const points = Object.fromEntries(POINT_ORDER.map((k) => [k, progressOf(k, saved, coverOf(p))])) as Record<StarPoint, PointProgress>;
  return (
    <>
      <ProfileStar points={points} lit={saved.star.lit} current={now} panelId="panel" onPoint={setPoint} />
      <PointPanel id="panel" userId="u1" profile={p} saved={saved} point={now} onPoint={setPoint} hoodList={[]} adminOnly={adminOnly} />
    </>
  );
}
function show(own: OwnLexicon, { start, p = profile, adminOnly }: { start?: StarPoint; p?: Profile; adminOnly?: boolean } = {}) {
  lex.own = own; lex.saved = []; lex.fail = false;
  return renderWithQueries(<Star start={start} p={p} adminOnly={adminOnly} />, [[["lexicon", "own", "u1"], own], [["profile", "u1"], { profile: p, hasApplication: false }]]);
}
const panel = () => within(document.getElementById("panel")!);
const title = () => panel().getAllByRole("heading", { level: 3 })[0]!.textContent;
/** A press as a browser makes it: the button has the focus first. */
const press = (b: HTMLElement) => { b.focus(); fireEvent.click(b); };
const type = (id: string, value: string) => fireEvent.change(document.getElementById(`panel-${id}`)!, { target: { value } });

afterEach(() => { cleanup(); fake.reset(); });

describe("the star", () => {
  it("names its five points as buttons, clockwise from the top, with how far she is on each", () => {
    show(ownWith({ what_i_do: { kind: "line", text: "I bake" } }, []));
    const points = within(screen.getByRole("list", { name: "The five points of your star" })).getAllByRole("button");
    expect(points.map((b) => b.textContent)).toEqual([
      "Point 01Cover3 of 4 done", "Point 02My story0 of 3 answers", "Point 03My business1 of 2 answers", "Point 04Looking for0 of 1 answer", "Point 05Favorites0 of 3 answers",
    ]);
    expect(points.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"]);
    expect(screen.getByText("0/5")).toBeTruthy();
  });

  it("opens a point in the panel beside it, and says when one is lit", () => {
    show(ownWith({ looking_for: { kind: "line", text: "Shops" } }, ["looking"]));
    fireEvent.click(screen.getByRole("button", { name: /Looking for.*lit/ }));
    expect(title()).toBe("Looking for");
    expect(panel().getByRole("status").textContent).toBe("This point is lit. Add more whenever you like.");
    expect(panel().getByText("What are you looking for right now?").closest("li")!.textContent).toMatch(/^Done: .*Shops$/);
  });
});

describe("the point beside it", () => {
  it("saves an answer through the Lexicon's own save, then asks the next one", async () => {
    show(ownWith(), { start: "story" });
    expect(panel().getByText("Three answers and this point lights up.")).toBeTruthy();
    const save = () => panel().getByRole("button", { name: "Save and continue" }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    type("live_now", "Astoria");
    press(save());
    await waitFor(() => expect(document.getElementById("panel-grew_up")).toBeTruthy());
    expect(lex.saved).toEqual([{ answers: { live_now: { kind: "place", place: "Astoria" } } }]);
    expect(panel().getByText("Where do you live now?").closest("li")!.textContent).toMatch(/Astoria$/);
    await waitFor(() => expect(document.activeElement?.id).toBe("panel-grew_up"));
  });

  it("Skip for now moves on without saving, and past the last one to the next point", async () => {
    show(ownWith(), { start: "looking" });
    expect(document.getElementById("panel-looking_for")).toBeTruthy();
    press(panel().getByRole("button", { name: "Skip for now" }));
    expect(document.getElementById("panel-community_question")).toBeTruthy();
    expect(document.activeElement?.id).toBe("panel-community_question");
    fireEvent.click(panel().getByRole("button", { name: "Skip for now" }));
    expect(title()).toBe("Favorites");
    expect(lex.saved).toEqual([]);
  });

  it("keeps what she typed while she looks at another question or point", () => {
    show(ownWith(), { start: "story" });
    type("live_now", "Astor");
    press(panel().getByRole("button", { name: "Skip for now" }));
    expect((document.getElementById("panel-grew_up") as HTMLInputElement).value).toBe("");
    press(panel().getByRole("button", { name: /^My business/ }));
    fireEvent.click(screen.getByRole("button", { name: /My story/ }));
    expect((document.getElementById("panel-live_now") as HTMLInputElement).value).toBe("Astor");
  });

  it("goes back over what she skipped, with focus on the first of it", async () => {
    show(ownWith(), { start: "looking" });
    press(panel().getByRole("button", { name: "Skip for now" }));
    type("community_question", "Where do you rest?");
    press(panel().getByRole("button", { name: "Save and continue" }));
    press(await panel().findByRole("button", { name: "Go back over what you skipped" }));
    expect(document.activeElement?.id).toBe("panel-looking_for");
  });

  it("says the last answer lights the point, and nothing else does", () => {
    show(ownWith({ what_i_do: { kind: "line", text: "I bake" } }), { start: "business" });
    expect(panel().getByRole("button", { name: "Light this point" })).toBeTruthy();
    // Past the project and the promotion, the page's other questions don't light it.
    press(panel().getByRole("button", { name: "Skip for now" }));
    const asked = document.querySelector("#panel .me-ask [id^=panel-]")!.id;
    expect(panel().queryByRole("button", { name: "Light this point" }) !== null).toBe(asked === "panel-promotion");
    cleanup();
    show(ownWith({ looking_for: { kind: "line", text: "Shops" } }, ["looking"]), { start: "looking" });
    expect(panel().getByRole("button", { name: "Save answer" })).toBeTruthy();
  });

  it("a failed save says so and keeps her words", async () => {
    show(ownWith(), { start: "looking" });
    lex.fail = true;
    type("looking_for", "Shops in Queens");
    press(panel().getByRole("button", { name: "Light this point" }));
    expect((await panel().findByRole("alert")).textContent).toContain("Couldn’t save just now.");
    expect((document.getElementById("panel-looking_for") as HTMLInputElement).value).toBe("Shops in Queens");
    expect(document.activeElement?.textContent).toBe("Light this point");
  });

  it("the cover asks for what her profile lacks and saves it there", async () => {
    show(ownWith(), { start: "cover", p: { ...profile, avatar_path: "u1/avatar-1.png", role_title: "" } });
    fake.results = [{ ...profile, role_title: "Baker" }];
    type("profession", " Baker ");
    fireEvent.click(panel().getByRole("button", { name: "Light this point" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["saveProfileFn", { role_title: "Baker" }]));
    expect(lex.saved).toEqual([]);
  });

  it("her headshot goes up from the cover", async () => {
    show(ownWith(), { start: "cover" });
    fake.results = [{ ...profile, avatar_path: "u1/avatar-1.png" }];
    fireEvent.change(document.getElementById("panel-headshot")!, { target: { files: [new File(["x"], "me.png", { type: "image/png" })] } });
    await waitFor(() => expect(fake.calls[0]?.[0]).toBe("/api/images"));
    expect((fake.calls[0]![1] as FormData).get("kind")).toBe("avatar");
  });

  it("chooses who sees a page right there; an admin with no membership has nobody to show it to", async () => {
    show(ownWith(), { start: "story" });
    expect(panel().getByRole("combobox", { name: "Who sees My story, from this panel" })).toBeTruthy();
    press(panel().getByRole("button", { name: /^My business/ }));
    expect(title()).toBe("My business");
    await waitFor(() => expect(document.activeElement?.id).toBe("panel-title"));
    cleanup();
    show(ownWith(), { start: "story", adminOnly: true });
    expect(panel().queryByRole("combobox")).toBeNull();
  });
});
