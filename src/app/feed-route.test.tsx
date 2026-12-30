// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { paragraph, renderWithQueries } from "@/test/dom";
import { headingSkips } from "@/test/headings";
import { fake } from "@/test/fake-fns";

vi.mock("@/features/feed/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/events/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/weekly/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/follows/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
const resize = vi.hoisted(() => ({ calls: [] as [string, number][], gate: null as Promise<void> | null }));
vi.mock("@/app/resize-image", async (orig) => ({
  ...(await orig<object>()),
  resizeImage: async (file: File, { maxEdge }: { maxEdge: number }) => {
    resize.calls.push([file.name, maxEdge]);
    await resize.gate; // a test can hold every resize back until it opens the gate
    return new File(["small"], file.name.replace(/\.\w+$/, ".webp"), { type: "image/webp" });
  },
}));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Refusal } from "@/app/refusal";
import { Route } from "@/routes/_authenticated/feed";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const search = vi.spyOn(Route, "useSearch");
const Page = Route.options.component as React.ComponentType;
beforeEach(() => { fake.reset(); search.mockReturnValue({} as never); });
afterEach(cleanup);

const author = (name: string, slug?: string) => ({ name, line: "Baker, Little Loaf", neighborhood: "Astoria", slug });
const POSTS = [
  {
    id: "p1", kind: "offer", body: "Wholesale is open again.", createdAt: new Date().toISOString(), author: author("Yuna Park", "yuna-park-12"),
    photos: [{ url: "/media/feed/u2/p1-1.jpg", alt: "Loaves on a shelf" }], loves: 23, loved: false, audience: "area", lovedBy: ["Lucía Ferreira", "Aiko Tanaka"],
    replies: [], canDelete: false,
  },
  {
    id: "p2", kind: "ask", body: "Who makes bud vases?", createdAt: new Date().toISOString(), author: author("Rosa"),
    photos: [], audience: "area", loves: 0, loved: false, lovedBy: [],
    replies: [{ id: "r1", author: author("Claire"), body: "Tagging Rosa", createdAt: new Date().toISOString(), canDelete: false }], canDelete: true, mine: true,
  },
];
const page = { posts: POSTS, next: null, neighborhood: "Astoria", to: "wq", week: 14, mine: { posts: 12, loves: 31 } };
const seed = (viewer = { signedIn: true, member: true, admin: false }): [unknown[], unknown][] => [
  [["viewer"], viewer],
  [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood: "Astoria", card_color: "rose" }, hasApplication: true }],
  [["feed", "all"], { pages: [page], pageParams: [null] }],
  [["intros", "u1", "Astoria"], []],
  [["events"], []],
  [["rsvps", "u1"], []],
  [["weekly", "question"], null],
];
const post = (name: RegExp) => screen.getByRole("article", { name });

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (message: string) => Promise.resolve(confirm(message)),
}));

describe("/feed", () => {
  it("stays out of search", () => {
    const meta = (Route.options.head as () => { meta: Record<string, string>[] })().meta;
    expect(meta).toContainEqual({ name: "robots", content: "noindex" });
  });

  it("is one h1 under her constellation, with no skipped headings, the week's count and her tally", () => {
    const { container } = renderWithQueries(<Page />, seed());
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["The feed."]);
    expect(headingSkips(container)).toEqual([]);
    expect(container.querySelector(".twc-phd .twc-eyebrow")!.textContent).toBe("Western Queens · Live");
    // A post goes to its writer's constellation unless she says otherwise (src/server/reach.ts); the composer names it.
    expect(container.querySelector(".twc-phd .twc-lede")!.textContent).toBe("News, questions and offers from your constellation, and what others share with all of TWC.");
    expect(screen.getByRole("textbox", { name: "Post to Western Queens" })).toBeTruthy();
    expect(within(container.querySelector<HTMLElement>(".twc-phd")!).getByText("14 new this week")).toBeTruthy();
    const pass = screen.getByRole("region", { name: "Your member pass" });
    expect(pass.className).toContain("pass--rose");
    expect(within(pass).getByText("No. 0011")).toBeTruthy();
  });

  const reaching = (to: unknown, neighborhood: string | null) => [[["feed", "all"], { pages: [{ ...page, to, neighborhood }], pageParams: [null] }]] as [unknown[], unknown][];
  const rest = (viewer?: object) => seed(viewer as never).filter(([k]) => k[0] !== "feed" && k[0] !== "profile");
  const own = (neighborhood: string | null) => [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood, card_color: "rose" }, hasApplication: true }] as [unknown[], unknown];
  it("an admin reads every constellation's posts, and hers go to every member while she has none of her own", () => {
    renderWithQueries(<Page />, [...rest({ signedIn: true, member: false, admin: true }), own(null), ...reaching("everyone", null)]);
    expect(screen.getByText("News, questions and offers from every constellation.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Post to every member" })).toBeTruthy();
  });
  it("a member with no constellation gets the way to one instead of the composer", () => {
    renderWithQueries(<Page />, [...rest(), own(null), ...reaching(null, null)]);
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
    const link = screen.getByRole("link", { name: "Choose your neighborhood" });
    expect(link.closest("p")!.textContent).toBe("Posts go to the writer’s constellation. Choose your neighborhood to read and write yours.");
    cleanup();
    renderWithQueries(<Page />, [...rest(), own("Yonkers"), ...reaching(null, "Yonkers")]); // a neighborhood outside the five
    expect(screen.getByText("Posts go to the writer’s constellation, and Yonkers isn’t in one of the five yet.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
  });

  /** Opens a post's "…" menu and gives what is in it. */
  const menuOf = async (name: RegExp) => {
    fireEvent.click(within(post(name)).getByRole("button", { name: /^More for / }));
    return (await screen.findAllByRole("menuitem")).map((i) => i.textContent);
  };
  const choose = (name: string) => fireEvent.click(screen.getByRole("menuitem", { name }));

  it("offers Delete on her own post's menu and Report on another member's", async () => {
    renderWithQueries(<Page />, seed());
    expect(await menuOf(/^Ask from Rosa/)).toEqual(["Who can see this", "Delete post"]);
    cleanup();
    renderWithQueries(<Page />, seed());
    expect(await menuOf(/^Offer from Yuna Park/)).toEqual(["Report post"]);
  });

  describe("what a post can do besides a like and a comment (migration 0093)", () => {
    const more = { ...POSTS[0]!, reposts: 2, reposted: false, saved: false, mine: false, author: { ...POSTS[0]!.author, number: 12 } };
    const mineToo = { ...POSTS[1]!, kind: "update", body: "Mine", reposts: 0, reposted: false, saved: false, mine: true, author: { ...POSTS[1]!.author, number: 11 }, editUntil: new Date(Date.now() + 60_000).toISOString() };
    const list = (posts: object[], extra: object = {}, viewer?: object): [unknown[], unknown][] =>
      [...seed(viewer as never).filter(([k]) => k[0] !== "feed"), [["feed", "all"], { pages: [{ ...page, posts, ...extra }], pageParams: [null] }]];

    it("reposts from the menu, says so, and counts it", async () => {
      renderWithQueries(<Page />, list([more]));
      fireEvent.click(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Repost, 2" }));
      fake.results = [{ reposts: 3, reposted: true }];
      fireEvent.click(await screen.findByRole("menuitem", { name: "Repost" }));
      expect(await screen.findByText("Reposted to your constellation")).toBeTruthy();
      expect(fake.calls).toContainEqual(["repostFn", { postId: "p1", on: true }]);
      expect(await within(post(/^Offer from Yuna/)).findByRole("button", { name: "Reposted, 3" })).toBeTruthy();
    });

    it("says only Reposted of one that is every member's, whose writer may be in another constellation", async () => {
      renderWithQueries(<Page />, list([{ ...more, audience: "members" }]));
      expect(post(/^Offer from Yuna/).textContent).toContain("Who can see it: All of TWC");
      fireEvent.click(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Repost, 2" }));
      fake.results = [{ reposts: 3, reposted: true }];
      fireEvent.click(await screen.findByRole("menuitem", { name: "Repost" }));
      expect(await screen.findByRole("button", { name: "Reposted, 3" })).toBeTruthy();
      expect(screen.queryByText("Reposted to your constellation")).toBeNull();
    });

    describe("who can see it (Natasa's request, 2026-12-23)", () => {
      const who = () => screen.getByRole("button", { name: /^Who can see it: / });
      const pick = async (name: RegExp) => { fireEvent.click(who()); fireEvent.click(await screen.findByRole("menuitemradio", { name })); };
      const sent = () => fake.calls.filter(([path]) => path === "/api/feed").map(([, form]) => (form as FormData).get("audience"));

      it("is her constellation in the composer until she picks another, says so when that is anyone, and goes back after the post", async () => {
        renderWithQueries(<Page />, seed());
        expect(who().textContent).toBe("Western Queens");
        fireEvent.click(who());
        expect((await screen.findAllByRole("menuitemradio")).map((i) => [i.textContent, i.getAttribute("aria-checked")])).toEqual([
          ["Western QueensMembers of your constellation only.", "true"], ["All of TWCEvery member, in all five constellations.", "false"],
          ["Anyone with the linkPeople outside the Collective too, without signing in. Made for sharing.", "false"],
        ]);
        fireEvent.click(screen.getByRole("menuitemradio", { name: /^Anyone with the link/ }));
        const field = await screen.findByRole("textbox", { name: "Post to anyone with the link" });
        expect(screen.getByText(/^Anyone with the link can read this post, with your name and photos/)).toBeTruthy();
        fireEvent.change(field, { target: { value: "Hello all" } });
        fake.results = [{ id: "p3" }, page];
        fireEvent.click(screen.getByRole("button", { name: "Post" }));
        expect(await screen.findByRole("textbox", { name: "Post to Western Queens" })).toBeTruthy();
        expect(sent()).toEqual(["public"]);
      });

      it("offers an admin with no constellation every member or anyone", async () => {
        renderWithQueries(<Page />, [...rest({ signedIn: true, member: false, admin: true }), own(null), ...reaching("everyone", null)]);
        expect(who().textContent).toBe("All of TWC");
        await pick(/^Anyone/);
        expect(await screen.findByRole("textbox", { name: "Post to anyone with the link" })).toBeTruthy();
      });

      it("changes on her own post from its menu, and its Share then leads to the public page", async () => {
        renderWithQueries(<Page />, list([mineToo]));
        const mine = () => post(/^Update from Rosa/);
        fireEvent.click(within(mine()).getByRole("button", { name: "Share" }));
        expect((await screen.findByRole("dialog", { name: "Share", hidden: true })).textContent).toContain("choose “Who can see this” in its menu");
        fireEvent.keyDown(document.activeElement!, { key: "Escape" });
        await menuOf(/^Update from Rosa/);
        choose("Who can see this");
        const box = await screen.findByRole("dialog", { name: "Who can see this post" });
        expect(within(box).getByRole<HTMLInputElement>("radio", { name: /^Western Queens/ }).checked).toBe(true);
        fireEvent.click(within(box).getByRole("radio", { name: /^Anyone with the link/ }));
        expect(within(box).getByRole("status").textContent).toMatch(/^Anyone with the link can read this post/);
        fake.results = [{ ...mineToo, audience: "public" }];
        fireEvent.click(within(box).getByRole("button", { name: "Save" }));
        expect(await screen.findByText(/^Saved\. Anyone with the link can read it now/)).toBeTruthy();
        expect(fake.calls).toContainEqual(["setAudienceFn", { id: "p2", audience: "public" }]);
        await waitFor(() => expect(mine().textContent).toContain("Who can see it: Public"));
        fireEvent.click(within(mine()).getByRole("button", { name: "Share" }));
        const share = await screen.findByRole("dialog", { name: "Share", hidden: true });
        expect(share.textContent).toContain("Anyone with this link can open it, signed in or not.");
        expect(decodeURIComponent(within(share).getByRole("link", { name: /^Facebook/, hidden: true }).getAttribute("href")!)).toMatch(/\/posts\/p2$/);
      });

      it("keeps the dialog open with the server's word when it is refused", async () => {
        renderWithQueries(<Page />, list([mineToo]));
        await menuOf(/^Update from Rosa/);
        choose("Who can see this");
        const box = await screen.findByRole("dialog", { name: "Who can see this post" });
        fireEvent.click(within(box).getByRole("radio", { name: /^All of TWC/ }));
        fake.results = [new Refusal("Posting comes with Member.", 403, "TIER_LOCKED")];
        fireEvent.click(within(box).getByRole("button", { name: "Save" }));
        expect((await within(box).findByRole("alert")).textContent).toContain("Posting comes with Member.");
      });
    });

    it("says who passed a post on", () => {
      renderWithQueries(<Page />, list([{ ...more, repostedBy: { name: "Claire Dubois" } }]));
      expect(within(post(/^Offer from Yuna/)).getByText("Claire Dubois reposted")).toBeTruthy();
    });

    it("quotes a post with her own words in a dialog", async () => {
      renderWithQueries(<Page />, list([more]));
      fireEvent.click(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Repost, 2" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Quote" }));
      const dialog = await screen.findByRole("dialog", { name: "Quote this post" });
      expect(within(dialog).getByText("Wholesale is open again.")).toBeTruthy();
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Go and see" } });
      fake.results = [{ id: "q" }, { ...page, posts: [more] }];
      fireEvent.click(within(dialog).getByRole("button", { name: "Post" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      const sent = fake.calls.find(([name]) => name === "/api/feed")![1] as FormData;
      expect([sent.get("body"), sent.get("quote")]).toEqual(["Go and see", "p1"]);
    });

    it("asks before a half-written quote is dropped", async () => {
      confirm.mockReset().mockReturnValueOnce(false).mockReturnValueOnce(true);
      renderWithQueries(<Page />, list([more]));
      fireEvent.click(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Repost, 2" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Quote" }));
      const dialog = await screen.findByRole("dialog", { name: "Quote this post" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Go and" } });
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect((within(screen.getByRole("dialog")).getByRole("textbox") as HTMLTextAreaElement).value).toBe("Go and");
      fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    });

    it("draws the quoted post as one link, and says when it is gone", () => {
      renderWithQueries(<Page />, list([{ ...mineToo, quote: more }, { ...more, id: "p3", body: "Other", quote: null }]));
      expect(within(post(/^Update from Rosa/)).getByRole("link", { name: /^The post it quotes, from Yuna Park/ })).toBeTruthy();
      expect(within(post(/^Offer from Yuna/)).getByText("The quoted post isn’t here any more.")).toBeTruthy();
    });

    it("saves a post", async () => {
      renderWithQueries(<Page />, list([more]));
      fake.results = [{ saved: true }];
      fireEvent.click(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(within(post(/^Offer from Yuna/)).getByRole("button", { name: "Save" }).getAttribute("aria-pressed")).toBe("true"));
      expect(fake.calls).toContainEqual(["savePostFn", { postId: "p1", on: true }]);
    });

    it("keeps a poll's result back until she votes, then shows it with her choice", async () => {
      const poll = { choices: ["Bread", "Cake"], closes: new Date(Date.now() + 86_400_000).toISOString(), closed: false, total: 3, voted: null };
      renderWithQueries(<Page />, list([{ ...more, poll }]));
      const box = within(post(/^Offer from Yuna/)).getByRole("group", { name: "Poll" });
      expect(box.textContent).not.toContain("%");
      fake.results = [{ ...poll, total: 4, voted: 1, votes: [3, 1] }];
      fireEvent.click(within(box).getByRole("button", { name: "Cake" }));
      expect(await within(box).findByText("75%")).toBeTruthy();
      expect(within(box).queryByRole("button")).toBeNull();
      expect(within(box).getAllByRole("listitem")[1]!.textContent).toBe("Cake (your vote)25%");
      expect(fake.calls).toContainEqual(["voteFn", { postId: "p1", choice: 1 }]);
    });

    it("posts a poll, and asks for two choices first", async () => {
      renderWithQueries(<Page />, seed());
      fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Which one?" } });
      fireEvent.click(screen.getByRole("button", { name: "Poll" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Choice 1" }), { target: { value: "Bread" } });
      fireEvent.click(screen.getByRole("button", { name: "Post" }));
      expect(await screen.findByText("A poll needs at least 2 choices.")).toBeTruthy();
      fireEvent.change(screen.getByRole("textbox", { name: "Choice 2" }), { target: { value: "Cake" } });
      fake.results = [{ id: "n" }, page];
      fireEvent.click(screen.getByRole("button", { name: "Post" }));
      await waitFor(() => expect(fake.calls.some(([name]) => name === "/api/feed")).toBe(true));
      const sent = fake.calls.find(([name]) => name === "/api/feed")![1] as FormData;
      expect(JSON.parse(sent.get("poll") as string)).toEqual({ choices: ["Bread", "Cake"], days: 1 });
    });

    it("edits her own post in its place", async () => {
      renderWithQueries(<Page />, list([mineToo]));
      await menuOf(/^Update from Rosa/);
      choose("Edit post");
      const mine = post(/^Update from Rosa/);
      const box = await within(mine).findByRole("textbox", { name: "Your post" });
      fireEvent.change(box, { target: { value: "Mine, better" } });
      fake.results = [{ ...mineToo, body: "Mine, better", edited: true }];
      fireEvent.click(within(box.closest("form")!).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(post(/^Update from Rosa/).textContent).toContain("· Edited"));
      expect(within(post(/^Update from Rosa/)).queryByRole("textbox", { name: "Your post" })).toBeNull();
      expect(within(post(/^Update from Rosa/)).getByText("Mine, better")).toBeTruthy();
      expect(fake.calls.find(([name]) => name === "editPostFn")![1]).toMatchObject({ id: "p2", body: "Mine, better" });
    });

    it("mutes a member and offers to undo it beside the feed", async () => {
      renderWithQueries(<Page />, list([more], { muted: [{ number: 40, name: "Dana Lee", line: "", area: "" }] }));
      expect(screen.getAllByText("Dana Lee").length).toBeGreaterThan(0);
      await menuOf(/^Offer from Yuna/);
      fake.results = [{ muted: true }, { ...page, posts: [] }];
      choose("Mute Yuna");
      await waitFor(() => expect(fake.calls).toContainEqual(["muteFn", { member: 12, on: true }]));
      expect(await screen.findByText(/^Yuna is muted\./)).toBeTruthy();
    });

    it("reports a post with a reason", async () => {
      renderWithQueries(<Page />, list([more]));
      await menuOf(/^Offer from Yuna/);
      choose("Report post");
      const dialog = await screen.findByRole("dialog", { name: "Report this post" });
      fireEvent.click(within(dialog).getByRole("radio", { name: "Unkind, or aimed at someone" }));
      fake.results = [{ reported: true }];
      fireEvent.click(within(dialog).getByRole("button", { name: "Send report" }));
      expect(await screen.findByText("Thank you. The club will take a look.")).toBeTruthy();
      expect(fake.calls).toContainEqual(["reportPostFn", { postId: "p1", reason: "unkind" }]);
    });

    it("draws tags, addresses and named members as links, and nothing else", () => {
      renderWithQueries(<Page />, list([{ ...more, body: "Hi @Rosa Diaz #PopUp https://a.example/x <b>no</b> javascript:alert(1)", mentions: [{ name: "Rosa Diaz", slug: "rosa-diaz-11" }] }]));
      const words = post(/^Offer from Yuna/).querySelector(".air-entry-b")!;
      expect(within(words as HTMLElement).getAllByRole("link").map((a) => a.textContent!.replace(/ \(.*\)$/, ""))).toEqual(["@Rosa Diaz", "#PopUp", "a.example/x"]);
      expect(words.querySelector("b")).toBeNull();
      expect(words.textContent).toContain("<b>no</b> javascript:alert(1)");
    });

    it("opens a member's posts whole, whatever filter the feed was on", async () => {
      renderWithQueries(<Page />, seed());
      fake.results = [page];
      search.mockReturnValue({ by: 12 } as never);
      fireEvent.click(screen.getByRole("button", { name: "Asks & offers" }));
      await waitFor(() => expect(fake.calls.filter(([name]) => name === "feedFn").map(([, d]) => d)).toContainEqual({ filter: "all", by: 12, cursor: null }));
    });

    it("reads a search from the address, and one member's posts by her number", async () => {
      search.mockReturnValue({ q: "#popup" } as never);
      fake.results = [{ ...page, posts: [more] }];
      renderWithQueries(<Page />, seed());
      await waitFor(() => expect(fake.calls.find(([name]) => name === "feedFn")![1]).toMatchObject({ q: "#popup" }));
      cleanup(); fake.reset();
      search.mockReturnValue({ by: 12 } as never);
      fake.results = [{ ...page, posts: [more], member: { number: 12, name: "Yuna Park", line: "Baker", area: "Western Queens" } }];
      renderWithQueries(<Page />, seed());
      await waitFor(() => expect(fake.calls.find(([name]) => name === "feedFn")![1]).toMatchObject({ by: 12 }));
    });
  });

  it("shows each post's kind, words, photo, author link and who loved it", () => {
    renderWithQueries(<Page />, seed());
    const offer = post(/^Offer from Yuna Park/);
    expect(within(offer).getByText("Wholesale is open again.")).toBeTruthy();
    expect(within(offer).getByRole("img", { name: "Loaves on a shelf" })).toBeTruthy();
    expect(within(offer).getByRole("link", { name: "Yuna Park" }).getAttribute("href")).toBe("/members/yuna-park-12");
    expect(within(offer).getByText("Lucía Ferreira, Aiko Tanaka and 21 others liked this")).toBeTruthy();
  });

  it("loves a post at once and sends it", async () => {
    renderWithQueries(<Page />, seed());
    fake.results = [new Promise(() => {})];
    const love = within(post(/^Offer from Yuna Park/)).getByRole("button", { name: "Like, 23" });
    fireEvent.click(love);
    await waitFor(() => expect(within(post(/^Offer from Yuna Park/)).getByRole("button", { name: "Like, 24" }).getAttribute("aria-pressed")).toBe("true"));
    expect(fake.calls).toContainEqual(["loveFn", { postId: "p1", on: true }]);
  });

  it("on the guest tier: the feed to read, the locked line instead of the composer, and no Comment button", () => {
    const locked = "News feed posts come with Member. Become a Member.";
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, locked: { feedPosts: locked, chatRooms: "Chat rooms come with Member. Become a Member." } } as never));
    expect(screen.getByText(paragraph(locked))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a Member." }).getAttribute("href")).toBe("/membership");
    expect(screen.getAllByRole("article").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Comment/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /share|post/i })).toBeNull();
    // Its links onward are 44px tap targets on a phone (SYE-76).
    expect(screen.getByRole("link", { name: /Who’s in the directory/ }).closest(".air-feed-go")).toBeTruthy(); // 44px in tap-targets.test.ts
  });

  it("leads to the rooms from the side column, and offers Business to a Member only", () => {
    const own = (tier: string) => ({ profile: { full_name: "Rosa", status: "approved", catalogue_number: 11, neighborhood: "Astoria", card_color: "rose", tier }, hasApplication: true });
    const at = (tier: string, viewer?: object) => renderWithQueries(<Page />, seed(viewer as never).map(([k, v]) => (k[0] === "profile" ? [k, own(tier)] : [k, v])) as [unknown[], unknown][]);
    at("member");
    const side = within(screen.getByRole("complementary"));
    expect(side.getByRole("link", { name: /Who’s online/ }).getAttribute("href")).toBe("/rooms");
    const channels = within(side.getByRole("region", { name: "Your channels" })).getAllByRole("link");
    expect(channels.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["General chat", "/rooms?channel=general"], ["Buy, sell & swap", "/rooms?channel=buysell"], ["Recommendations", "/rooms?channel=recs"],
      ["Business & side hustles", "/rooms?channel=business"], ["Jobs & collaborations", "/rooms?channel=jobs"], ["Finance & wealth", "/rooms?channel=finance"],
    ]);
    const up = side.getByRole("region", { name: "Reach every constellation" });
    expect(within(up).getByRole("link", { name: "Upgrade to Business" }).getAttribute("href")).toBe("/membership");
    for (const [tier, viewer] of [["business", undefined], ["nonprofit", undefined], ["member", { signedIn: true, member: true, admin: true }]] as const) {
      cleanup();
      at(tier, viewer);
      expect(screen.getByRole("region", { name: "Your channels" })).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Reach every constellation" })).toBeNull();
    }
    cleanup();
    at("guest", { signedIn: true, member: true, admin: false, locked: { chatRooms: "Chat rooms come with Member. Become a Member." } });
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/rooms") && !a.closest("header"))).toEqual([]);
  });

  it("names each neighbor to meet by what her row shows, as a 44px button that opens her card (WCAG 2.5.3)", () => {
    const lena = { id: "m9", name: "Lena Ortiz", role: "Florist", neighborhood: "Astoria", area: "Western Queens" };
    renderWithQueries(<Page />, seed().map(([k, v]) => (k[0] === "intros" ? [k, [lena]] : [k, v])) as [unknown[], unknown][]);
    const row = within(screen.getByRole("complementary")).getByRole("button", { name: /^Lena Ortiz/ });
    expect(row.textContent).toContain("Florist · Western Queens");
    expect(row.getAttribute("aria-label")).toBeNull();
    expect(row.getAttribute("aria-haspopup")).toBe("dialog");
    expect(row.className).toMatch(/\bui-open\b/);
    expect(readFileSync(`${process.cwd()}/src/ui/section.css`, "utf8")).toMatch(/\.ui-open \{[^}]*min-height: 44px/);
  });

  it("links Coming up to the calendar through a 44px target", () => {
    const soon = { id: "e1", title: "Supper", starts_at: new Date(Date.now() + 86_400_000).toISOString(), location: "The Library", neighborhood: "Astoria" };
    renderWithQueries(<Page />, seed().map(([k, v]) => (k[0] === "events" ? [k, [soon]] : [k, v])) as [unknown[], unknown][]);
    expect(screen.getByRole("link", { name: /The calendar/ }).closest(".air-feed-go")).toBeTruthy(); // 44px in tap-targets.test.ts
  });

  it("names Like and Comment with the words they show (WCAG 2.5.3)", () => {
    renderWithQueries(<Page />, seed());
    const like = within(post(/^Offer from Yuna Park/)).getByRole("button", { name: /^Like/ });
    expect(like.textContent).toContain("Like · 23");
    expect(like.getAttribute("aria-label")).toBe("Like, 23");
    const comment = within(post(/^Ask from Rosa/)).getByRole("button", { name: /^Comment/ });
    expect(comment.textContent).toBe("Comment · 1");
    expect(comment.getAttribute("aria-label")).toBe("Comment, 1");
  });
  it("opens a reply box under a post and sends the reply", async () => {
    renderWithQueries(<Page />, seed());
    const ask = post(/^Ask from Rosa/);
    expect(within(ask).getByText("Tagging Rosa")).toBeTruthy();
    fireEvent.click(within(ask).getByRole("button", { name: "Comment, 1" }));
    const box = within(ask).getByRole("textbox", { name: "Reply to Rosa" });
    fireEvent.change(box, { target: { value: "Yes please" } });
    fake.results = [[]];
    fireEvent.click(within(ask).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["replyFn", { postId: "p2", body: "Yes please", attempt: expect.any(String) }]));
  });

  it("says Write something first when Post has nothing to send, and stops once there is", () => {
    renderWithQueries(<Page />, seed());
    const field = screen.getByRole("textbox", { name: "Post to Western Queens" });
    const send = screen.getByRole("button", { name: "Post" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(screen.getByRole("alert").textContent).toBe("Write something first");
    expect([field.getAttribute("aria-invalid"), field.getAttribute("aria-describedby"), document.activeElement]).toEqual(["true", "compose-blank", field]);
    expect(fake.calls).toEqual([]);
    fireEvent.change(field, { target: { value: "Hi" } });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(field.getAttribute("aria-invalid")).toBeNull();
  });

  it("posts a plain update unless she picks a kind, and a second press takes the kind off", async () => {
    renderWithQueries(<Page />, seed());
    const kinds = within(screen.getByRole("group", { name: "What kind of post" }));
    expect(kinds.getAllByRole("button").map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Event", "false"], ["Ask", "false"], ["Offer", "false"]]);
    fireEvent.click(kinds.getByRole("button", { name: "Ask" }));
    fireEvent.click(kinds.getByRole("button", { name: "Offer" }));
    expect(kinds.getByRole("button", { name: "Ask" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(kinds.getByRole("button", { name: "Offer" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Hello" } });
    fake.results = [{ id: "p3" }, page];
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/feed")).toBe(true));
    expect((fake.calls.find(([path]) => path === "/api/feed")![1] as FormData).get("kind")).toBe("update");
  });

  it("keeps what she writes while a post or a reply is on its way", async () => {
    renderWithQueries(<Page />, seed());
    const ask = post(/^Ask from Rosa/);
    fireEvent.click(within(ask).getByRole("button", { name: "Comment, 1" }));
    let done = (_: unknown) => {};
    const later = () => new Promise((r) => { done = r; });
    for (const [box, send, sent, answer] of [
      [screen.getByRole("textbox", { name: "Post to Western Queens" }), screen.getByRole("button", { name: "Post" }), "/api/feed", { id: "p3" }],
      [within(ask).getByRole("textbox", { name: "Reply to Rosa" }), within(ask).getByRole("button", { name: "Send reply" }), "replyFn", []],
    ] as [HTMLTextAreaElement, HTMLElement, string, unknown][]) {
      fireEvent.change(box, { target: { value: "First" } });
      fake.results = [later(), page];
      fireEvent.click(send);
      await waitFor(() => expect(fake.calls.some(([path]) => path === sent)).toBe(true));
      fireEvent.change(box, { target: { value: "Second" } });
      expect(send.getAttribute("aria-disabled")).toBe("true");
      done(answer);
      await waitFor(() => expect(send.getAttribute("aria-disabled")).toBeNull());
      expect(box.value).toBe("Second");
    }
  });

  it("posts her words as the kind she picked", async () => {
    renderWithQueries(<Page />, seed());
    const send = screen.getByRole("button", { name: "Post" });
    fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "  Kiln night Thursday  " } });
    fireEvent.click(within(screen.getByRole("group", { name: "What kind of post" })).getByRole("button", { name: "Event" }));
    fake.results = [{ id: "p3" }, page]; // the post, then the feed's refetch
    fireEvent.click(send);
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/feed")).toBe(true));
    const form = fake.calls.find(([path]) => path === "/api/feed")![1] as FormData;
    expect([form.get("kind"), form.get("body"), form.get("to"), form.getAll("photo")]).toEqual(["gathering", "Kiln night Thursday", "wq", []]);
  });

  it("keeps her words and names the new constellation when hers changed under the page", async () => {
    renderWithQueries(<Page />, seed());
    fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Hello" } });
    fake.results = [new Refusal("Your constellation has changed, so nothing was posted.", 409, "AUDIENCE_CHANGED"), { ...page, to: "nb" }];
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Post to North Brooklyn" })).value).toBe("Hello");
    expect(screen.getByRole("alert").textContent).toContain("Your constellation has changed");
  });

  it("keeps her words and photo, with no Post, when she has no constellation left, and posts them once she has one", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} }); // jsdom has neither
    const { container, queryClient } = renderWithQueries(<Page />, seed());
    fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Hello" } });
    fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.png", { type: "image/png" })] } });
    await screen.findByRole("textbox", { name: /Describe photo 1/ });
    fake.results = [new Refusal("Choose your neighborhood on your profile first.", 409, "NO_CONSTELLATION"), { ...page, to: null }];
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    const draft = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Your draft" });
    expect(draft.value).toBe("Hello");
    expect(screen.getByRole("textbox", { name: /Describe photo 1/ })).toBeTruthy();
    expect(screen.getByText(/^Posts go to the writer’s constellation/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
    const sent = () => fake.calls.filter(([path]) => path === "/api/feed").length;
    fireEvent.submit(draft.closest("form")!); // Enter in a photo's description
    expect(sent()).toBe(1);
    act(() => { queryClient.setQueryData(["feed", "all"], { pages: [{ ...page, to: "nb" }], pageParams: [null] }); });
    fake.results = [{ id: "p3" }, { ...page, to: "nb" }];
    expect((await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Post to North Brooklyn" })).value).toBe("Hello");
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(sent()).toBe(2));
  });

  it("posts nothing while the feed hasn't said whom her posts reach", () => {
    fake.results = [new Promise(() => {})]; // the feed's read, still on its way
    renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "feed"));
    fireEvent.change(screen.getByRole("textbox", { name: "Post to your constellation" }), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(screen.getByRole("alert").textContent).toContain("Try again in a moment");
    expect(fake.calls.some(([path]) => path === "/api/feed")).toBe(false);
  });

  it("shrinks each picked photo to 2048px before checking and posting it", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} }); // jsdom has neither
    resize.calls = [];
    const { container } = renderWithQueries(<Page />, seed());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    const big = new File([new Uint8Array(8 * 1024 * 1024)], "IMG_0001.jpg", { type: "image/jpeg" }); // over 5 MB as picked
    fireEvent.change(input, { target: { files: [big] } });
    expect(await screen.findByRole("textbox", { name: "Describe photo 1 (optional)" })).toBeTruthy();
    expect(resize.calls).toEqual([["IMG_0001.jpg", 2048]]);
    expect(screen.queryByText(/over 5 MB/)).toBeNull();
    fake.results = [{ id: "p3" }, page];
    fireEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/feed")).toBe(true));
    const form = fake.calls.find(([path]) => path === "/api/feed")![1] as FormData;
    expect(form.getAll("photo").map((f) => [(f as File).name, (f as File).type])).toEqual([["IMG_0001.webp", "image/webp"]]);
  });

  it("keeps two overlapping picks to four photos and holds Post until both are ready", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} });
    let open!: () => void;
    resize.calls = [];
    resize.gate = new Promise((done) => { open = done; });
    const { container } = renderWithQueries(<Page />, seed());
    fireEvent.change(screen.getByRole("textbox", { name: "Post to Western Queens" }), { target: { value: "Market day" } });
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    const three = (n: number) => [1, 2, 3].map((i) => new File(["x"], `p${n}-${i}.jpg`, { type: "image/jpeg" }));
    fireEvent.change(input, { target: { files: three(1) } });
    fireEvent.change(input, { target: { files: three(2) } });
    const send = screen.getByRole("button", { name: "Post" });
    await waitFor(() => expect(resize.calls.length).toBe(6));
    expect(send.hasAttribute("disabled")).toBe(true); // her words are there, but the photos aren't yet
    expect(container.querySelector("form[aria-busy=true]")).not.toBeNull();
    open();
    await waitFor(() => expect(send.hasAttribute("disabled")).toBe(false));
    resize.gate = null;
    expect(container.querySelectorAll('img[src="blob:preview"]')).toHaveLength(4);
    expect(screen.getByText("Up to 4 photos a post.")).toBeTruthy();
    expect(container.querySelector("form[aria-busy=true]")).toBeNull();
  });

  it("filters to her own neighborhood", async () => {
    renderWithQueries(<Page />, seed());
    const filters = screen.getByRole("group", { name: "Filter the feed" });
    expect(within(filters).getAllByRole("button").map((b) => b.textContent)).toEqual(["All posts", "Astoria", "Asks & offers", "Events"]);
    fake.results = [{ ...page, posts: [] }];
    fireEvent.click(within(filters).getByRole("button", { name: "Astoria" }));
    await waitFor(() => expect(fake.calls).toContainEqual(["feedFn", { filter: "hood", cursor: null }]));
    expect(await screen.findByText("No posts here yet")).toBeTruthy();
  });

  describe("the Following tab (owner's decision, 2026-12-21: inside her own constellation)", () => {
    const viewerIn = (extra: object = {}) => ({ signedIn: true, member: true, admin: false, constellation: "wq", ...extra });
    const withFollows = (follows: number[] | undefined, viewer: object = viewerIn(), more: [unknown[], unknown][] = []) =>
      [...seed(viewer as never), ...(follows ? [[["follows"], follows] as [unknown[], unknown]] : []), ...more];
    const tab = (name: string) => screen.getByRole("tab", { name });
    const followingPosts = [{ ...POSTS[0]!, id: "f1", body: "From someone I follow." }];

    it("sits beside her constellation's posts, as tabs with the posts in the panel", () => {
      renderWithQueries(<Page />, withFollows([]));
      const list = screen.getByRole("tablist", { name: "Which posts" });
      expect(within(list).getAllByRole("tab").map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([["Your constellation", "true"], ["Following", "false"], ["Saved", "false"]]);
      const panel = screen.getByRole("tabpanel");
      expect(tab("Your constellation").getAttribute("aria-controls")).toBe(panel.id);
      expect(within(panel).getByRole("group", { name: "Filter the feed" })).toBeTruthy();
      expect(within(panel).getAllByRole("article")).toHaveLength(2);
    });

    it("is there for a member in a constellation whose plan reads the directory, and for nobody else", () => {
      renderWithQueries(<Page />, withFollows([], viewerIn({ admin: true })));
      expect(tab("Every constellation")).toBeTruthy(); // an admin with a membership of her own reads them all
      for (const viewer of [
        { signedIn: true, member: true, admin: false }, // no constellation yet
        { signedIn: true, member: false, admin: true, constellation: "wq" }, // an admin with no membership
        viewerIn({ locked: { follow: "Following members comes with Member. Become a Member." } }), // the guest tier
      ]) {
        cleanup();
        renderWithQueries(<Page />, withFollows(undefined, viewer));
        expect(screen.queryByRole("tab", { name: "Following" })).toBeNull();
        expect(tab("Saved")).toBeTruthy(); // saving a post is every reader's
        expect(screen.getByRole("group", { name: "Filter the feed" })).toBeTruthy(); // the one view, as before
      }
      expect(fake.calls.filter(([name]) => name === "followsFn")).toEqual([]);
    });

    it("reads the members she follows from the server, under its own pages, and keeps the filters", async () => {
      renderWithQueries(<Page />, withFollows([12], viewerIn(), [[["feed", "following", "all"], { pages: [{ ...page, posts: followingPosts }], pageParams: [null] }]]));
      fireEvent.click(tab("Following"));
      expect(await screen.findByText("From someone I follow.")).toBeTruthy();
      expect(tab("Following").getAttribute("aria-selected")).toBe("true");
      expect(screen.queryByText("Wholesale is open again.")).toBeNull(); // her constellation's other posts are not here
      expect(screen.queryByRole("article", { name: "Coffee or tea?" })).toBeNull(); // nor the weekly question
      fireEvent.click(tab("Your constellation"));
      expect(await screen.findByText("Wholesale is open again.")).toBeTruthy();
      expect(screen.queryByText("From someone I follow.")).toBeNull();
      fireEvent.click(tab("Following"));
      fake.results = [{ ...page, posts: [] }];
      fireEvent.click(within(screen.getByRole("group", { name: "Filter the feed" })).getByRole("button", { name: "Asks & offers" }));
      await waitFor(() => expect(fake.calls).toContainEqual(["feedFn", { filter: "asks", cursor: null, scope: "following" }]));
    });

    it("asks the server for the Following page only once she opens the tab", async () => {
      renderWithQueries(<Page />, withFollows([12]));
      expect(fake.calls.filter(([name]) => name === "feedFn")).toEqual([]);
      fake.results = [{ ...page, posts: [] }];
      fireEvent.click(tab("Following"));
      await waitFor(() => expect(fake.calls).toContainEqual(["feedFn", { filter: "all", cursor: null, scope: "following" }]));
    });

    it("says how to start when she follows nobody, and that nothing is new when she follows some", async () => {
      renderWithQueries(<Page />, withFollows([], viewerIn(), [[["feed", "following", "all"], { pages: [{ ...page, posts: [] }], pageParams: [null] }]]));
      fireEvent.click(tab("Following"));
      expect(await screen.findByText("Follow members to see their posts here")).toBeTruthy();
      expect(screen.getByRole("link", { name: "Find members in the directory" }).getAttribute("href")).toBe("/directory");
      expect(screen.getByText(/Only you can see who you follow/)).toBeTruthy();
      expect(screen.queryByRole("link", { name: /Be the first/ })).toBeNull();
      cleanup();
      renderWithQueries(<Page />, withFollows([12], viewerIn(), [[["feed", "following", "all"], { pages: [{ ...page, posts: [] }], pageParams: [null] }]]));
      fireEvent.click(tab("Following"));
      expect(await screen.findByText("No posts from the members you follow yet")).toBeTruthy();
      expect(screen.queryByText("Follow members to see their posts here")).toBeNull();
    });

    it("keeps the headings in order and the composer above both views", async () => {
      const { container } = renderWithQueries(<Page />, withFollows([12], viewerIn(), [[["feed", "following", "all"], { pages: [{ ...page, posts: followingPosts }], pageParams: [null] }]]));
      expect(screen.getByRole("textbox", { name: "Post to Western Queens" })).toBeTruthy();
      fireEvent.click(tab("Following"));
      await screen.findByText("From someone I follow.");
      expect(screen.getByRole("textbox", { name: "Post to Western Queens" })).toBeTruthy();
      expect(headingSkips(container)).toEqual([]);
    });
  });

  describe("the weekly question", () => {
    const question = {
      week: "2026-12-07", question: "Coffee or tea?", tab: "fun", choices: ["Coffee", "Tea"], mine: null, revision: "r1", listed: true, canAnswer: true,
      answers: [{ slug: "yuna-park-12", name: "Yuna Park", neighborhood: "Astoria", answer: "Tea", answeredAt: "2026-12-08T10:00:00.000Z", removable: false }],
    };
    const withQuestion = (q: unknown = question) => [...seed().filter(([k]) => k[0] !== "weekly"), [["weekly", "question"], q]] as [unknown[], unknown][];
    const item = () => screen.getByRole("article", { name: "Coffee or tea?" });

    it("comes after the third post of All posts, or the last of fewer, with the answers she may see, and keeps the headings in order", () => {
      const more = ["p3", "p4"].map((id) => ({ ...POSTS[0]!, id }));
      renderWithQueries(<Page />, withQuestion().map(([k, v]) => (k[0] === "feed" ? [k, { pages: [{ ...page, posts: [...POSTS, ...more] }], pageParams: [null] }] : [k, v])) as [unknown[], unknown][]);
      expect(screen.getAllByRole("article").indexOf(item())).toBe(3);
      expect(screen.getAllByRole("article")).toHaveLength(5);
      cleanup();
      renderWithQueries(<Page />, withQuestion());
      expect(screen.getAllByRole("article").at(-1)).toBe(item());
      expect(within(item()).getByText("Week of December 7")).toBeTruthy();
      expect(within(item()).getByRole("link", { name: "Yuna Park" })).toBeTruthy();
      expect(within(item()).getByText("Tea", { selector: "p" })).toBeTruthy();
      expect(within(item()).queryByRole("button", { name: /Remove/ })).toBeNull();
      expect(headingSkips(document.body)).toEqual([]);
    });
    it("a new post keeps the reply being written on the one it pushes past the question", async () => {
      const posts = ["p1", "p2", "p3"].map((id) => ({ ...POSTS[0]!, id, body: `Words of ${id}` }));
      const { queryClient } = renderWithQueries(<Page />, withQuestion().map(([k, v]) => (k[0] === "feed" ? [k, { pages: [{ ...page, posts }], pageParams: [null] }] : [k, v])) as [unknown[], unknown][]);
      const third = () => within(screen.getByText("Words of p3").closest("article")!);
      fireEvent.click(third().getByRole("button", { name: /^Comment/ }));
      const field = await third().findByRole("textbox");
      fireEvent.change(field, { target: { value: "Half a reply" } });
      act(() => { queryClient.setQueryData(["feed", "all"], { pages: [{ ...page, posts: [{ ...POSTS[0]!, id: "p0", body: "Words of p0" }, ...posts] }], pageParams: [null] }); });
      await screen.findByText("Words of p0");
      expect(screen.getAllByRole("article").indexOf(item())).toBe(3);
      expect(third().getByRole("textbox")).toBe(field);
      expect((field as HTMLInputElement).value).toBe("Half a reply");
    });
    it("answers in one tap, and tapping her answer again takes it back", async () => {
      renderWithQueries(<Page />, withQuestion());
      fake.results = [{ ...question, mine: "Coffee" }, { ...question, mine: null }];
      fireEvent.click(within(item()).getByRole("button", { name: "Coffee" }));
      await waitFor(() => expect(within(item()).getByRole("button", { name: "Coffee" }).getAttribute("aria-pressed")).toBe("true"));
      expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: "Coffee", revision: "r1" }]);
      fireEvent.click(within(item()).getByRole("button", { name: "Coffee" }));
      await waitFor(() => expect(within(item()).getByRole("button", { name: "Coffee" }).getAttribute("aria-pressed")).toBe("false"));
      expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: null, revision: "r1" }]);
    });
    it("on the guest tier: the locked line instead of an answer, and only her own answer to take back", () => {
      renderWithQueries(<Page />, withQuestion({ ...question, canAnswer: false }));
      expect(within(item()).getByText(paragraph("This week’s question comes with Member. Become a Member."))).toBeTruthy();
      expect(within(item()).queryByRole("button", { name: "Coffee" })).toBeNull();
      cleanup();
      renderWithQueries(<Page />, withQuestion({ ...question, canAnswer: false, mine: "Coffee" }));
      expect((within(item()).getByRole("button", { name: "Coffee" }) as HTMLButtonElement).disabled).toBe(false);
      expect((within(item()).getByRole("button", { name: "Tea" }) as HTMLButtonElement).disabled).toBe(true);
      cleanup();
      renderWithQueries(<Page />, withQuestion({ ...question, choices: [], canAnswer: false, mine: "Matcha" }));
      expect(within(item()).queryByRole("button", { name: "Change" })).toBeNull();
      expect(within(item()).getByRole("button", { name: "Take it back" })).toBeTruthy();
    });
    it("takes a short line when the question has no choices", async () => {
      renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      fake.results = [{ ...question, choices: [], mine: "Matcha, always" }];
      fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Matcha, always" } });
      const press = within(item()).getByRole("button", { name: "Answer" });
      press.focus();
      fireEvent.click(press);
      expect(await within(item()).findByText("“Matcha, always”")).toBeTruthy();
      await waitFor(() => expect(document.activeElement).toBe(within(item()).getByRole("button", { name: "Change" })));
      expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: "Matcha, always", revision: "r1" }]);
    });
    it("says her answer wasn't saved, with her words, when the question is removed while she writes", async () => {
      renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      fake.results = [new Refusal("That question has closed. Here’s this week’s.", 409, "WEEK_CLOSED"), null];
      fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Matcha, always" } });
      fireEvent.click(within(item()).getByRole("button", { name: "Answer" }));
      const said = await screen.findByText(/^That question is no longer open, so your answer wasn’t saved\. You wrote: “Matcha, always”$/);
      await waitFor(() => expect(document.activeElement!.contains(said)).toBe(true));
      expect(screen.queryByRole("article", { name: "Coffee or tea?" })).toBeNull();
    });
    it("keeps the words she hadn't sent yet when the question goes while she is away", async () => {
      const { queryClient } = renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Matcha" } });
      act(() => { queryClient.setQueryData(["weekly", "question"], null); });
      expect(await screen.findByText(/You wrote: “Matcha”$/)).toBeTruthy();
    });
    it("sends the wording she began writing to, so a question reworded meanwhile is refused once, never answered unseen", async () => {
      const { queryClient } = renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      const write = (value: string) => fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value } });
      write("Middlemarch");
      const reworded = { ...question, choices: [], revision: "r2" };
      act(() => { queryClient.setQueryData(["weekly", "question"], { ...reworded, listed: false }); });
      await within(item()).findByText(/^Only you see it/);
      write("Middlemarch, easily");
      fake.results = [Object.assign(new Error("The question has just been reworded. Here’s the new wording."), { status: 409, code: "QUESTION_CHANGED" }), reworded];
      fireEvent.click(within(item()).getByRole("button", { name: "Answer" }));
      expect(await within(item()).findByText(/just been reworded/)).toBeTruthy();
      expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: "Middlemarch, easily", revision: "r1" }]);
      await waitFor(() => expect(fake.results).toEqual([]));
      fake.results = [{ ...reworded, mine: "Middlemarch, easily" }];
      fireEvent.click(await within(item()).findByRole("button", { name: "Answer" }));
      await waitFor(() => expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: "Middlemarch, easily", revision: "r2" }]));
      expect(await within(item()).findByText("“Middlemarch, easily”")).toBeTruthy();
    });
    it("shows her words back when next week's question takes this one's place while she writes", async () => {
      const { queryClient } = renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Matcha" } });
      act(() => { queryClient.setQueryData(["weekly", "question"], { ...question, choices: [], week: "2026-12-14", revision: "r9" }); });
      expect(await screen.findByText(/^This is a new week’s question.*You wrote: “Matcha”$/)).toBeTruthy();
      expect((within(item()).getByRole("textbox", { name: "Your answer" }) as HTMLInputElement).value).toBe("");
    });
    it("shows her words back when the question becomes a one-tap one while she writes", async () => {
      const { queryClient } = renderWithQueries(<Page />, withQuestion({ ...question, choices: [] }));
      fireEvent.change(within(item()).getByRole("textbox", { name: "Your answer" }), { target: { value: "Matcha" } });
      act(() => { queryClient.setQueryData(["weekly", "question"], { ...question, choices: ["Tea", "Coffee"], revision: "r9" }); });
      expect(await screen.findByText(/^This question is now answered with one of the choices above.*You wrote: “Matcha”$/)).toBeTruthy();
      expect(within(item()).getByRole("button", { name: "Tea" })).toBeTruthy();
      // Written again: her words are back in the field, and nothing speaks of choices that are gone.
      act(() => { queryClient.setQueryData(["weekly", "question"], { ...question, choices: [], revision: "r10" }); });
      await waitFor(() => expect((within(item()).getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement).value).toBe("Matcha"));
      expect(screen.queryByText(/one of the choices above/)).toBeNull();
    });
    it("says so, with Try again, when the question can't be read", async () => {
      fake.results = [new Error("down"), new Error("down")]; // the read and its one retry
      renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "weekly"));
      expect(await screen.findByText("We couldn’t load this week’s question.")).toBeTruthy();
      expect(fake.calls.filter(([name]) => name === "weeklyQuestionFn")).toHaveLength(2);
      fake.results = [{ week: "2026-12-07", question: "Back again?", tab: "fun", choices: [], mine: null, answers: [], revision: "r2", listed: true }];
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByRole("article", { name: "Back again?" })).toBeTruthy();
    });
    it("names who sees her answer: the tab's readers once she is listed, only her before", () => {
      renderWithQueries(<Page />, withQuestion());
      expect(within(item()).getByText(/whoever may see the “Just for fun” tab/)).toBeTruthy();
      cleanup();
      renderWithQueries(<Page />, withQuestion({ ...question, listed: false }));
      expect(within(item()).getByText("Only you see it: others do once your card is listed in the directory.")).toBeTruthy();
      expect(within(item()).queryByRole("link", { name: "change who" })).toBeNull();
    });
    it("is not on the other filters, nor anywhere without a question", async () => {
      renderWithQueries(<Page />, withQuestion());
      fake.results = [page];
      fireEvent.click(screen.getByRole("button", { name: "Asks & offers" }));
      await waitFor(() => expect(screen.queryByRole("article", { name: "Coffee or tea?" })).toBeNull());
      cleanup();
      renderWithQueries(<Page />, seed());
      expect(screen.queryByRole("article", { name: "Coffee or tea?" })).toBeNull();
    });
  });

  it("asks before deleting her own post", async () => {
    renderWithQueries(<Page />, seed());
    fake.results = [undefined, page]; // the delete, then the feed's refetch
    confirm.mockReset().mockReturnValueOnce(false).mockReturnValueOnce(true);
    const del = async () => { await menuOf(/^Ask from Rosa/); choose("Delete post"); };
    await del();
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(fake.calls.some(([name]) => name === "deletePostFn")).toBe(false);
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await del();
    await waitFor(() => expect(fake.calls).toContainEqual(["deletePostFn", { id: "p2" }]));
    // Her button went with the post, so focus moves to a neighbouring post rather than the page.
    await waitFor(() => expect(document.activeElement?.tagName).toBe("ARTICLE"));
    expect(document.activeElement?.getAttribute("aria-label")).not.toMatch(/^Ask from Rosa/);
  });

  describe("while it loads, nothing it draws moves when the answers land (FEED-CLS)", () => {
    it("holds post-shaped skeletons where the posts go, the first with a photo's room, and says so once", async () => {
      fake.results = [new Promise(() => {})]; // the feed never answers
      const { container } = renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "feed"));
      const skeleton = container.querySelector(".ui-skel")!;
      expect(skeleton.querySelectorAll(".ui-skel__post")).toHaveLength(3);
      // Under the composer and the filters, where the list will be.
      expect(screen.getByRole("group", { name: "Filter the feed" }).compareDocumentPosition(skeleton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(await within(skeleton as HTMLElement).findByRole("status")).toBeTruthy();
      await waitFor(() => expect(within(skeleton as HTMLElement).getByRole("status").textContent).toBe("Loading posts…"));
      const css = readFileSync(`${process.cwd()}/src/ui/loading.css`, "utf8");
      expect(css).toMatch(/\.ui-skel__post:first-of-type > i:nth-child\(6\) \{ display: block; \}/);
      expect(css).toMatch(/\.ui-skel__post > i:nth-child\(6\) \{[^}]*aspect-ratio: 16 \/ 9;/);
    });

    it("draws the whole page head before it knows who is looking", () => {
      fake.results = [new Promise(() => {})]; // the viewer never answers
      const { container } = renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "viewer"));
      const head = () => container.querySelector(".twc-phd")!.textContent;
      const before = head();
      expect(screen.queryByRole("link", { name: /Write an article/ })).toBeNull();
      cleanup();
      const { container: known } = renderWithQueries(<Page />, seed());
      expect(known.querySelector(".twc-phd")!.textContent).toBe(before);
    });

    it("draws the footer once the posts are in, and main takes no height of its own (member-pages-layout.test.tsx)", () => {
      renderWithQueries(<Page />, seed());
      expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
      expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
      expect(screen.getByRole("link", { name: /Write an article/ }).getAttribute("href")).toBe("/my-articles");
    });

    it("keeps every post photo's shape before it loads", () => {
      const css = readFileSync(`${process.cwd()}/src/app/twc-app.css`, "utf8");
      expect(css).toMatch(/\.air-entry-media img \{[^}]*width: 100%;[^}]*aspect-ratio: 4 \/ 3;/);
      for (const n of ["is-1", "is-2"]) expect(css).toMatch(new RegExp(`\\.air-entry-media\\.${n} img \\{ aspect-ratio: `));
    });

    it("says so, with Try again, when the posts can't be read", async () => {
      fake.results = [new Error("down"), new Error("down")];
      renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "feed"));
      expect(await screen.findByText("We couldn’t load posts right now.", {}, { timeout: 5000 })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });
  });

  describe("a post's own link", () => {
    const set = (key: "share" | "clipboard", value: unknown) => Object.defineProperty(navigator, key, { value, configurable: true });
    const old = { ...POSTS[0]!, id: "old", body: "From last spring.", author: author("Cara Lind") };
    const at = (id: string, viewer?: object) => { search.mockReturnValue({ post: id } as never); return renderWithQueries(<Page />, seed(viewer as never)); };
    const opened = () => within(screen.getByRole("region", { name: "The post you opened" }));

    it("has a Share menu on every post, for that post's own link and in the site's neutral words", async () => {
      set("share", undefined);
      renderWithQueries(<Page />, seed());
      for (const [name, id] of [[/^Offer from Yuna Park/, "p1"], [/^Ask from Rosa/, "p2"]] as const) {
        const button = within(post(name)).getByRole("button", { name: "Share" });
        expect(button.textContent).toBe("Share");
        fireEvent.click(button);
        const links = (await screen.findAllByRole("link", { name: /^(Facebook|Email)/, hidden: true })).map((a) => decodeURIComponent(a.getAttribute("href")!));
        expect(links[0]).toContain(`${window.location.origin}/feed?post=${id}`);
        expect(links.join("\n")).toContain("A post in The Women’s Collective newsfeed");
        expect(links.join("\n")).not.toMatch(/Yuna|Park|Wholesale|bud vases/);
        fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
        await waitFor(() => expect(screen.queryByRole("link", { name: /^Facebook/, hidden: true })).toBeNull());
      }
    });
    it("copies the post's link from that menu", async () => {
      const writeText = vi.fn(() => Promise.resolve());
      set("share", undefined); set("clipboard", { writeText });
      renderWithQueries(<Page />, seed());
      fireEvent.click(within(post(/^Offer from Yuna Park/)).getByRole("button", { name: "Share" }));
      fireEvent.click(await screen.findByRole("button", { name: "Copy link", hidden: true }));
      expect(await screen.findByText("Link copied.")).toBeTruthy();
      expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/feed?post=p1`);
    });
    it("opens the feed with that post first, over the composer, and shows it once", async () => {
      fake.results = [old];
      at("old");
      expect(await opened().findByText("From last spring.")).toBeTruthy();
      // It lands on the post: the post itself has the focus.
      await waitFor(() => expect(document.activeElement).toBe(opened().getByRole("article")));
      expect(fake.calls).toContainEqual(["feedPostFn", { id: "old" }]);
      expect(screen.getAllByRole("article")[0]!.getAttribute("aria-label")).toBe("Offer from Cara Lind");
      expect(opened().getByRole("link", { name: /Just the feed/ }).getAttribute("href")).toBe("/feed");
      cleanup();
      fake.results = [POSTS[0]];
      at("p1");
      expect(await opened().findByText("Wholesale is open again.")).toBeTruthy();
      expect(screen.getAllByText("Wholesale is open again.")).toHaveLength(1);
    });
    it("shows a like on it at once, as in the list", async () => {
      fake.results = [old];
      at("old");
      fireEvent.click(await opened().findByRole("button", { name: "Like, 23" }));
      fake.results = [{ loves: 24, loved: true, lovedBy: [] }];
      await waitFor(() => expect(opened().getByRole("button", { name: "Like, 24" })).toBeTruthy());
    });
    it("says so when it is gone, with the feed below, and offers Try again when it can't be read", async () => {
      fake.results = [new Refusal("That post has been removed.", 404, "NOT_FOUND")];
      at("gone");
      expect(await screen.findByText("We couldn’t find that post")).toBeTruthy();
      expect(screen.getByText("Wholesale is open again.")).toBeTruthy();
      cleanup();
      fake.results = [new Error("down"), new Error("down")];
      at("later");
      expect(await screen.findByText("We couldn’t load that post right now.")).toBeTruthy();
      fake.results = [old];
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await opened().findByText("From last spring.")).toBeTruthy();
    });
    it("says so when a post was removed while she wrote on it, and takes the focus", async () => {
      renderWithQueries(<Page />, seed());
      fireEvent.click(within(post(/Yuna Park/)).getByRole("button", { name: "Comment" }));
      const box = await screen.findByLabelText("Reply to Yuna Park");
      fireEvent.change(box, { target: { value: "Count me in" } });
      const button = screen.getByRole("button", { name: "Send reply" });
      button.focus();
      fake.results = [new Refusal("That post has been removed.", 404, "NOT_FOUND"), { ...page, posts: [POSTS[1]] }];
      fireEvent.click(button);
      const alert = (await screen.findByText("That post has been removed, so your comment wasn’t sent.")).closest<HTMLElement>("[role=alert]")!;
      await waitFor(() => expect(screen.queryByRole("article", { name: /Yuna Park/ })).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(alert));
    });
    it("stays in the list while it can't be read on its own", async () => {
      fake.results = [new Error("down"), new Error("down")];
      at("p1");
      expect(await screen.findByText("We couldn’t load that post right now.", {}, { timeout: 5000 })).toBeTruthy();
      expect(screen.getAllByText("Wholesale is open again.")).toHaveLength(1);
    });
    it("leaves a list with nothing else in it saying so, never blank", async () => {
      fake.results = [POSTS[0]];
      search.mockReturnValue({ post: "p1" } as never);
      renderWithQueries(<Page />, seed().map(([key, data]) => (key[0] === "feed" && (data as { pages?: unknown }).pages
        ? [key, { ...(data as object), pages: [{ ...(data as { pages: object[] }).pages[0], posts: [POSTS[0]], next: null }] }] : [key, data]) as [unknown[], unknown]));
      expect(await opened().findByText("Wholesale is open again.")).toBeTruthy();
      expect(screen.getByText("No other posts here yet")).toBeTruthy();
      expect(screen.queryByText("You’re all caught up")).toBeNull();
    });
    it("hands the focus to the page when she goes back to just the feed", async () => {
      fake.results = [old];
      at("old");
      (await opened().findByRole("link", { name: /Just the feed/ })).focus();
      search.mockReturnValue({} as never);
      fake.results = [{ posts: [], next: null, neighborhood: null, week: 0, mine: { posts: 0, loves: 0 } }];
      fireEvent.click(screen.getByRole("button", { name: "Events" })); // draws the page again, at its own address now
      await waitFor(() => expect(document.activeElement?.id).toBe("main"));
    });
    it("is not read for anyone not yet welcomed in", () => {
      at("old", { signedIn: true, member: false, admin: false });
      expect(screen.getByText("Unlocks once you’re welcomed in")).toBeTruthy();
      expect(fake.calls.some(([name]) => name === "feedPostFn")).toBe(false);
    });
  });

  it("is locked for anyone not yet welcomed in", () => {
    renderWithQueries(<Page />, seed({ signedIn: true, member: false, admin: false }));
    expect(screen.getByText("Unlocks once you’re welcomed in")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
    expect(screen.queryByRole("article")).toBeNull();
    expect(fake.calls.some(([name]) => name === "feedFn")).toBe(false);
  });

  it("tells a declined account the truth and where to ask, with no promise of entry", () => {
    renderWithQueries(<Page />, seed({ signedIn: true, member: false, admin: false, declined: true } as never));
    expect(screen.getByText("This part is for members")).toBeTruthy();
    expect(screen.queryByText(/welcomed in/i)).toBeNull();
    expect(screen.getByRole("link", { name: /contact us/i }).getAttribute("href")).toBe("/contact");
    expect(screen.queryByRole("button", { name: "Post" })).toBeNull();
  });
});
