// @vitest-environment jsdom
// The neighborhood on the profile star's Cover step (owner's request, 2026-12-21): a field she types her address, ZIP code or
// neighborhood in, the server's answer to confirm, the list still there to pick from, and only the neighborhood saved.
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useQuery } from "@tanstack/react-query";
import type { OwnLexicon, StarPoint } from "@/features/lexicon/prompts";
import { ownLexiconQuery } from "@/features/lexicon/queries";
import type { Profile } from "@/features/members/queries";
import { Refusal } from "@/app/refusal";
import { NEIGHBORHOOD_SEED } from "@/features/neighborhoods/queries";
import type { PlaceAnswer } from "@/features/neighborhoods/place-match";
import { chooseValue, renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";

const lex = vi.hoisted(() => ({ own: undefined as unknown }));
vi.mock("@/features/lexicon/fns", () => ({
  ownLexiconFn: async () => lex.own, saveLexiconFn: async () => lex.own,
  lexiconDirectoryFn: async () => [], lexiconProfileFn: async () => null, meTooFn: async () => [], setMemberTierFn: async () => null,
}));
vi.mock("@/features/lexicon-ai/fns", () => ({ helperStateFn: async () => null, youBothSummaryFn: async () => null }));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/neighborhoods/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useBlocker: () => ({ status: "idle" }) }));

import { PointPanel } from "./PointPanel";

const profile: Profile = {
  id: "u1", full_name: "Rosa Diaz", role_title: "Founder", business: "Diaz Bakery", neighborhood: null,
  specialty: "", bio: "", looking_for: "", website: "", avatar_path: "u1/avatar-1.png", business_logo_url: null, cover_path: null, directory_visible: false, directory_public: false,
  public_profile: false, status: "approved", catalogue_number: 27, member_since: "2026-01-05T12:00:00Z", card_color: "mustard", tier: "member", founding: false, ambassador: false, currently: "",
  created_at: "", updated_at: "",
};
const own: OwnLexicon = {
  answers: {}, visibility: { story: "members", business: "everyone", looking: "members", favorites: "members", fun: "members", month: "members", articles: "everyone" },
  cardPrompts: [], currently: "", tier: "member", founding: false, ambassador: false,
  star: { points: { cover: false, story: false, business: false, favorites: false, looking: false }, lit: 0, full: false },
};

function Panel({ p }: { p: Profile }) {
  const [point, setPoint] = React.useState<StarPoint>("cover");
  const saved = useQuery(ownLexiconQuery("u1")).data;
  if (!saved) return null;
  return <PointPanel id="panel" userId="u1" profile={p} saved={saved} point={point} onPoint={setPoint} hoodList={NEIGHBORHOOD_SEED} />;
}
function show(p: Profile = profile) {
  lex.own = own;
  return renderWithQueries(<Panel p={p} />, [[["lexicon", "own", "u1"], own], [["profile", "u1"], { profile: p, hasApplication: false }]]);
}

const FIELD = "Your address, ZIP code or neighborhood";
const field = () => screen.getByRole("textbox", { name: new RegExp(FIELD) }) as HTMLTextAreaElement;
const said = () => document.querySelector(".me-find__said")!.textContent;
const save = () => screen.getByRole("button", { name: /Light this point|Save and continue/ }) as HTMLButtonElement;
const listTrigger = () => screen.getByRole("combobox", { name: "Or choose from the list" });
/** Types it, as a person does, and presses Find. */
const look = (text: string) => {
  fireEvent.change(field(), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Find my neighborhood" }));
};
const finds = () => fake.calls.filter(([name]) => name === "findNeighborhoodFn");
const saves = () => fake.calls.filter(([name]) => name === "saveProfileFn");
const sure = (name: string, con: "wq" | "nb" | null = "wq"): PlaceAnswer => ({ kind: "sure", hood: { name, con } });
const hoods = (...names: string[]): PlaceAnswer => ({ kind: "unsure", options: names.map((name) => ({ name, con: "nb" as const })) });

afterEach(() => { cleanup(); fake.reset(); });

describe("the neighborhood on the cover", () => {
  it("is a field to type in, labelled and kept private from the browser, with the list one press away", async () => {
    show();
    const box = await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    expect(box.getAttribute("autocomplete")).toBe("off");
    expect(box.getAttribute("spellcheck")).toBe("false");
    expect(box.hasAttribute("name")).toBe(false);
    expect(box.getAttribute("aria-describedby")).toBeTruthy();
    expect(document.getElementById(box.getAttribute("aria-describedby")!)!.textContent).toMatch(/don’t keep what you type/);
    // No list until she asks for it.
    expect(screen.queryByRole("combobox")).toBeNull();
    expect((screen.getByRole("button", { name: "Find my neighborhood" }) as HTMLButtonElement).disabled).toBe(true);
    expect(save().disabled).toBe(true);
    // The live region is there before there is anything to say.
    expect(document.querySelector(".me-find__said")!.getAttribute("role")).toBe("status");
    expect(said()).toBe("");
  });

  it("says what it found, with the constellation it puts her in, and saves only the neighborhood she confirms", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [sure("Astoria"), { ...profile, neighborhood: "Astoria" }];
    look("21-10 31st Ave, Astoira NY 11106");
    await waitFor(() => expect(said()).toBe("Did you mean Astoria? That puts you in Western Queens."));
    // What she typed went to the server once, in the call's body, and nowhere else.
    expect(finds()).toEqual([["findNeighborhoodFn", { text: "21-10 31st Ave, Astoira NY 11106" }]]);
    expect(save().disabled).toBe(true);
    const yes = screen.getByRole("button", { name: "Yes, Astoria" });
    expect(yes.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(yes);
    await waitFor(() => expect(said()).toBe("Astoria. That puts you in Western Queens."));
    expect(screen.getByRole("button", { name: "Yes, Astoria" }).getAttribute("aria-pressed")).toBe("true");
    // Thrown away once she has chosen.
    expect(field().value).toBe("");
    expect(document.body.textContent).not.toMatch(/Astoira|11106|31st/);
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(saves()).toEqual([["saveProfileFn", { neighborhood: "Astoria" }]]));
    expect(JSON.stringify(saves())).not.toMatch(/Astoira|11106|31st/);
    // The list's way opens nothing else: no lexicon save, no other call.
    expect(fake.calls.map(([name]) => name).sort()).toEqual(["findNeighborhoodFn", "saveProfileFn"]);
  });

  it("Enter in the field looks it up and never saves", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [sure("Sunnyside")];
    fireEvent.change(field(), { target: { value: "sunnyside" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    await waitFor(() => expect(said()).toMatch(/^Did you mean Sunnyside\?/));
    expect(saves()).toEqual([]);
  });

  it("says Looking… while it asks, and a blank field asks nothing", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fireEvent.change(field(), { target: { value: "   " } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(finds()).toEqual([]);
    fake.results = [new Promise(() => undefined)];
    look("astoria");
    const busy = await screen.findByRole("button", { name: "Looking…" });
    expect(busy.getAttribute("aria-busy")).toBe("true");
    fireEvent.click(busy);
    expect(finds()).toHaveLength(1);
  });

  it("with several close ones offers each as a button and the list beside them, and a pick from either is saved as today", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [hoods("Greenpoint", "Williamsburg", "Bushwick"), { ...profile, neighborhood: "Bushwick" }];
    look("11222");
    await waitFor(() => expect(said()).toBe("Which of these is yours? All of them are in North Brooklyn."));
    const group = screen.getByRole("group", { name: "Neighborhoods that match" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Greenpoint", "Williamsburg", "Bushwick"]);
    // The list as before, as the fallback.
    expect(listTrigger()).toBeTruthy();
    fireEvent.click(within(group).getByRole("button", { name: "Bushwick" }));
    await waitFor(() => expect(said()).toBe("Bushwick. That puts you in North Brooklyn."));
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(saves()).toEqual([["saveProfileFn", { neighborhood: "Bushwick" }]]));
  });

  it("picks from the list when the lookup can't help, and it saves the same", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [{ kind: "none" }, { ...profile, neighborhood: "Sunnyside" }];
    look("somewhere I made up");
    await waitFor(() => expect(said()).toBe("We couldn’t find a neighborhood for that. Check the spelling, try your ZIP code, or choose your neighborhood from the list."));
    expect(screen.queryByRole("group", { name: /match|Confirm/ })).toBeNull();
    chooseValue(listTrigger(), "Sunnyside");
    await waitFor(() => expect(said()).toBe("Sunnyside. That puts you in Western Queens."));
    expect(listTrigger().textContent).toContain("Sunnyside");
    fireEvent.click(save());
    await waitFor(() => expect(saves()).toEqual([["saveProfileFn", { neighborhood: "Sunnyside" }]]));
  });

  it("opens the list on request and puts the focus in it", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fireEvent.click(screen.getByRole("button", { name: "Choose from the list instead" }));
    await waitFor(() => expect(document.activeElement).toBe(listTrigger()));
    expect(screen.queryByRole("button", { name: "Choose from the list instead" })).toBeNull();
    // Every neighborhood of the list, as before.
    fireEvent.click(listTrigger());
    const options = [...document.querySelectorAll("[role=option]")].map((o) => o.textContent);
    expect(options).toEqual(["Choose your neighborhood", ...NEIGHBORHOOD_SEED.map((n) => n.name)]);
  });

  it.each<[string, PlaceAnswer, string]>([
    ["a ZIP in a constellation of many", { kind: "con", con: "wq", via: "zip" }, "That ZIP code is in Western Queens. Choose your neighborhood from the list."],
    ["a place the list doesn’t have", { kind: "con", con: "sb", via: "place", place: "Park Slope" }, "Park Slope is in Brownstone Brooklyn, but it isn’t on our list of neighborhoods yet. Choose the closest one from the list, or skip this for now."],
    ["a constellation named", { kind: "con", con: "wq", via: "name" }, "Western Queens has more than one neighborhood. Choose your neighborhood from the list."],
    ["nothing typed that counts", { kind: "empty" }, "Type your address, ZIP code or neighborhood first."],
  ])("%s: says so, and opens the list", async (_what, answer, words) => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [answer];
    look("anything");
    await waitFor(() => expect(said()).toBe(words));
    expect(listTrigger()).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it("a ZIP outside every constellation says it isn’t in one yet, offers the letter, and keeps the list", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [{ kind: "outside" }];
    look("90210");
    await waitFor(() => expect(said()).toBe("That ZIP code isn’t in one of our five constellations yet. Choose your neighborhood from the list."));
    expect(screen.getByRole("link", { name: "Get the letter and hear first when the Collective reaches you" }).getAttribute("href")).toBe("/constellations");
    expect(listTrigger()).toBeTruthy();
  });

  it("a neighborhood the five don't cover can still be confirmed, with the words for it", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [sure("Yonkers", null)];
    look("yonkers");
    await waitFor(() => expect(said()).toBe("Did you mean Yonkers? It isn’t in one of our five constellations yet."));
  });

  it("names each one's constellation when they differ", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [{ kind: "unsure", options: [{ name: "Astoria", con: "wq" }, { name: "Greenpoint", con: "nb" }] }];
    look("astoria greenpoint");
    await waitFor(() => expect(said()).toBe("Which of these is yours? Each is shown with its constellation."));
    expect(within(screen.getByRole("group", { name: "Neighborhoods that match" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["Astoria (Western Queens)", "Greenpoint (North Brooklyn)"]);
  });

  it("a refusal says why in its own words, keeps the list and saves nothing", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [new Refusal("That’s a lot of searches just now. Please wait a few minutes, or choose from the list.", 429, "RATE_LIMITED")];
    look("astoria");
    expect((await screen.findByRole("alert")).textContent).toBe("That’s a lot of searches just now. Please wait a few minutes, or choose from the list.");
    expect(listTrigger()).toBeTruthy();
    expect(save().disabled).toBe(true);
    expect(saves()).toEqual([]);
    // Her words are still there to look again, and the alert is no echo of them.
    expect(field().value).toBe("astoria");
  });

  it("a new look starts over: what she had chosen waits to be confirmed again", async () => {
    show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [sure("Astoria"), sure("Sunnyside")];
    look("astoria");
    fireEvent.click(await screen.findByRole("button", { name: "Yes, Astoria" }));
    await waitFor(() => expect(save().disabled).toBe(false));
    look("sunnyside");
    await waitFor(() => expect(said()).toMatch(/^Did you mean Sunnyside\?/));
    expect(save().disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Yes, Astoria" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Yes, Sunnyside" }));
    await waitFor(() => expect(save().disabled).toBe(false));
  });

  it("holds no word of what she typed once she has chosen or left, in the page or in the query cache", async () => {
    const { queryClient, unmount } = show();
    await screen.findByRole("textbox", { name: new RegExp(FIELD) });
    fake.results = [sure("Astoria")];
    look("zorblaxx mulberry lane Astoria");
    fireEvent.click(await screen.findByRole("button", { name: "Yes, Astoria" }));
    await waitFor(() => expect(said()).toBe("Astoria. That puts you in Western Queens."));
    expect(document.body.innerHTML).not.toMatch(/zorblaxx/);
    unmount();
    await waitFor(() => expect(queryClient.getMutationCache().getAll()).toEqual([]));
    expect(JSON.stringify([...queryClient.getQueryCache().getAll().map((q) => q.state.data)])).not.toMatch(/zorblaxx/);
  });

  it("does not offer it where a member already has a neighborhood: the cover only asks for what is missing", async () => {
    show({ ...profile, neighborhood: "Astoria", role_title: "" });
    await screen.findByRole("textbox", { name: /profession/i });
    expect(screen.queryByRole("textbox", { name: new RegExp(FIELD) })).toBeNull();
  });
});
