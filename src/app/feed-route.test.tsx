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

import { Route } from "@/routes/_authenticated/feed";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const Page = Route.options.component as React.ComponentType;
beforeEach(() => fake.reset());
afterEach(cleanup);

const author = (name: string, slug?: string) => ({ name, line: "Baker, Little Loaf", neighborhood: "Astoria", slug });
const POSTS = [
  {
    id: "p1", kind: "offer", body: "Wholesale is open again.", createdAt: new Date().toISOString(), author: author("Yuna Park", "yuna-park-12"),
    photos: [{ url: "/media/feed/u2/p1-1.jpg", alt: "Loaves on a shelf" }], loves: 23, loved: false, lovedBy: ["Lucía Ferreira", "Aiko Tanaka"],
    replies: [], canDelete: false,
  },
  {
    id: "p2", kind: "ask", body: "Who makes bud vases?", createdAt: new Date().toISOString(), author: author("Rosa"),
    photos: [], loves: 0, loved: false, lovedBy: [],
    replies: [{ id: "r1", author: author("Claire"), body: "Tagging Rosa", createdAt: new Date().toISOString(), canDelete: false }], canDelete: true,
  },
];
const page = { posts: POSTS, next: null, neighborhood: "Astoria", week: 14, mine: { posts: 12, loves: 31 } };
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

  it("is one h1 with no skipped headings, the week's count and her tally", () => {
    const { container } = renderWithQueries(<Page />, seed());
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["The feed"]);
    expect(headingSkips(container)).toEqual([]);
    expect(screen.getByText("14 new this week")).toBeTruthy();
    const pass = screen.getByRole("region", { name: "Your member pass" });
    expect(pass.className).toContain("pass--rose");
    expect(within(pass).getByText("No. 0011")).toBeTruthy();
  });

  it("shows each post's kind, words, photo, author link and who loved it", () => {
    renderWithQueries(<Page />, seed());
    const offer = post(/^Offer from Yuna Park/);
    expect(within(offer).getByText("Wholesale is open again.")).toBeTruthy();
    expect(within(offer).getByRole("img", { name: "Loaves on a shelf" })).toBeTruthy();
    expect(within(offer).getByRole("link", { name: "Yuna Park" }).getAttribute("href")).toBe("/members/yuna-park-12");
    expect(within(offer).getByText("Lucía Ferreira, Aiko Tanaka and 21 others liked this")).toBeTruthy();
    expect(within(offer).queryByRole("button", { name: "Delete this post" })).toBeNull();
    expect(within(post(/^Ask from Rosa/)).getByRole("button", { name: "Delete this post" })).toBeTruthy();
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
    renderWithQueries(<Page />, seed({ signedIn: true, member: true, admin: false, locked: { feedPosts: locked, directory: "Directory and chat rooms come with Member. Become a Member." } } as never));
    expect(screen.getByText(paragraph(locked))).toBeTruthy();
    expect(screen.getByRole("link", { name: "Become a Member." }).getAttribute("href")).toBe("/membership");
    expect(screen.getAllByRole("article").length).toBeGreaterThan(0);
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/members/"))).toEqual([]);
    expect(screen.queryByRole("button", { name: /^Comment/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /share|post/i })).toBeNull();
    // Its links onward are 44px tap targets on a phone (SYE-76).
    expect(screen.getByRole("link", { name: /Who’s in the directory/ }).className).toMatch(/\bmin-h-11\b/);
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
    at("guest", { signedIn: true, member: true, admin: false, locked: { directory: "Directory and chat rooms come with Member. Become a Member." } });
    expect(screen.queryAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/rooms") && !a.closest("header"))).toEqual([]);
  });

  it("names each neighbor to meet by what her row shows, as a 44px button that opens her card (WCAG 2.5.3)", () => {
    const lena = { id: "m9", name: "Lena Ortiz", role: "Florist", neighborhood: "Astoria" };
    renderWithQueries(<Page />, seed().map(([k, v]) => (k[0] === "intros" ? [k, [lena]] : [k, v])) as [unknown[], unknown][]);
    const row = within(screen.getByRole("complementary")).getByRole("button", { name: /^Lena Ortiz/ });
    expect(row.textContent).toContain("Florist · Astoria");
    expect(row.getAttribute("aria-label")).toBeNull();
    expect(row.getAttribute("aria-haspopup")).toBe("dialog");
    expect(row.className).toMatch(/\bui-open\b/);
    expect(readFileSync(`${process.cwd()}/src/ui/section.css`, "utf8")).toMatch(/\.ui-open \{[^}]*min-height: 44px/);
  });

  it("links Coming up to the calendar through a 44px target", () => {
    const soon = { id: "e1", title: "Supper", starts_at: new Date(Date.now() + 86_400_000).toISOString(), location: "The Library", neighborhood: "Astoria" };
    renderWithQueries(<Page />, seed().map(([k, v]) => (k[0] === "events" ? [k, [soon]] : [k, v])) as [unknown[], unknown][]);
    expect(screen.getByRole("link", { name: /The calendar/ }).className).toMatch(/\bmin-h-11\b/);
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
    await waitFor(() => expect(fake.calls).toContainEqual(["replyFn", { postId: "p2", body: "Yes please" }]));
  });

  it("posts her words as the kind she picked", async () => {
    renderWithQueries(<Page />, seed());
    const send = screen.getByRole("button", { name: "Post" });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Post to every member" }), { target: { value: "  Kiln night Thursday  " } });
    fireEvent.click(screen.getByRole("radio", { name: "Event" }));
    fake.results = [{ id: "p3" }, page]; // the post, then the feed's refetch
    fireEvent.click(send);
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/feed")).toBe(true));
    const form = fake.calls.find(([path]) => path === "/api/feed")![1] as FormData;
    expect([form.get("kind"), form.get("body"), form.getAll("photo")]).toEqual(["gathering", "Kiln night Thursday", []]);
  });

  it("shrinks each picked photo to 2048px before checking and posting it", async () => {
    Object.assign(URL, { createObjectURL: () => "blob:preview", revokeObjectURL: () => {} }); // jsdom has neither
    resize.calls = [];
    const { container } = renderWithQueries(<Page />, seed());
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    const big = new File([new Uint8Array(8 * 1024 * 1024)], "IMG_0001.jpg", { type: "image/jpeg" }); // over 5 MB as picked
    fireEvent.change(input, { target: { files: [big] } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Post" }).hasAttribute("disabled")).toBe(false));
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
    fireEvent.change(screen.getByRole("textbox", { name: "Post to every member" }), { target: { value: "Market day" } });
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

  describe("the weekly question", () => {
    const question = {
      week: "2026-12-07", question: "Coffee or tea?", tab: "fun", choices: ["Coffee", "Tea"], mine: null, revision: "r1", listed: true, canAnswer: true,
      answers: [{ slug: "yuna-park-12", name: "Yuna Park", neighborhood: "Astoria", answer: "Tea", answeredAt: "2026-12-08T10:00:00.000Z", removable: false }],
    };
    const withQuestion = (q: unknown = question) => [...seed().filter(([k]) => k[0] !== "weekly"), [["weekly", "question"], q]] as [unknown[], unknown][];
    const item = () => screen.getByRole("article", { name: "Coffee or tea?" });

    it("is the first item of All posts, with the answers she may see, and keeps the headings in order", () => {
      renderWithQueries(<Page />, withQuestion());
      expect(screen.getAllByRole("article")[0]).toBe(item());
      expect(within(item()).getByText("Week of December 7")).toBeTruthy();
      expect(within(item()).getByRole("link", { name: "Yuna Park" })).toBeTruthy();
      expect(within(item()).getByText("Tea", { selector: "p" })).toBeTruthy();
      expect(within(item()).queryByRole("button", { name: /Remove/ })).toBeNull();
      expect(headingSkips(document.body)).toEqual([]);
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
      fireEvent.click(within(item()).getByRole("button", { name: "Answer" }));
      expect(await within(item()).findByText("“Matcha, always”")).toBeTruthy();
      expect(fake.calls).toContainEqual(["answerWeeklyFn", { week: "2026-12-07", answer: "Matcha, always", revision: "r1" }]);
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
    const del = within(post(/^Ask from Rosa/)).getByRole("button", { name: "Delete this post" });
    fireEvent.click(del);
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(fake.calls.some(([name]) => name === "deletePostFn")).toBe(false);
    fireEvent.click(del);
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

    it("keeps the page head's Write an article room, hidden and out of reach, until it knows who is looking", () => {
      fake.results = [new Promise(() => {})]; // the viewer never answers
      const { container } = renderWithQueries(<Page />, seed().filter(([k]) => k[0] !== "viewer"));
      const write = container.querySelector(".air-feed-write")!;
      expect(write.className).toContain("invisible");
      expect(write.getAttribute("aria-hidden")).toBe("true");
      expect(write.hasAttribute("inert")).toBe(true);
      expect(screen.queryByRole("link", { name: "Write an article" })).toBeNull();
    });

    it("draws the footer once the posts are in, and main takes no height of its own (member-pages-layout.test.tsx)", () => {
      renderWithQueries(<Page />, seed());
      expect(document.querySelector(".air")!.classList.contains("air-unsettled")).toBe(false);
      expect(screen.getByRole("main").className).not.toMatch(/\bmin-h-/);
      expect(screen.getByRole("link", { name: "Write an article" }).closest("p")!.className).not.toContain("invisible");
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
