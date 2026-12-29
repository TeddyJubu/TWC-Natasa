// @vitest-environment jsdom
// /my-articles' undriven controls: Edit on an existing article, picking and removing a cover, Back's unsaved
// confirmation, Unpublish, and the Publish error alert. The page's locked and layout states are in my-articles-route.test.tsx.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { Refusal } from "@/app/refusal";
import { fake } from "@/test/fake-fns";

const navigate = vi.hoisted(() => vi.fn());
const confirmMock = vi.hoisted(() => vi.fn());
type At = { pathname: string; search: Record<string, unknown> };
const blocker = vi.hoisted(() => ({ opts: undefined as { shouldBlockFn: (move: { current: At; next: At }) => Promise<boolean>; disabled?: boolean } | undefined }));
const store = vi.hoisted(() => ({
  mine: { articles: [] as Record<string, unknown>[], to: "wq" as string | null, allowance: { month: "2026-12", used: 0, limit: 2 } },
  calls: [] as unknown[],
  publishFail: null as Error | null,
}));

vi.mock("@/features/articles/fns", () => ({
  myArticlesFn: async () => { store.calls.push(["myArticlesFn"]); return store.mine; },
  publishArticleFn: async ({ data }: { data: { id: string } }) => {
    store.calls.push(["publishArticleFn", data]);
    if (store.publishFail) throw store.publishFail;
    return null;
  },
  unpublishArticleFn: async ({ data }: { data: { id: string } }) => { store.calls.push(["unpublishArticleFn", data]); return null; },
  articleFn: async () => null,
  memberArticlesFn: async () => [],
  removeArticleFn: async () => null,
  liftArticleLimitFn: async () => null,
}));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (...args: unknown[]) => Promise.resolve(confirmMock(...args)),
}));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs,
  useNavigate: () => navigate,
  useBlocker: (opts: typeof blocker.opts) => { blocker.opts = opts; return { status: "idle" }; },
}));

import { Route } from "@/routes/_authenticated/my-articles";

vi.spyOn(Route, "useRouteContext").mockReturnValue({ user: { id: "u1", name: "Rosa", email: "u1@x.test" } } as never);
const search = vi.spyOn(Route, "useSearch");
const Page = Route.options.component as React.ComponentType;

const article = (over: Record<string, unknown> = {}) => ({
  id: "a1", slug: "my-first-article", title: "My first article", excerpt: "Body words", body: "Body words",
  cover: undefined as string | undefined, publishedAt: "2026-12-01T12:00:00.000Z", status: "published", audience: "members", ...over,
});
const seed = (articles: Record<string, unknown>[]): [unknown[], unknown][] => {
  store.mine = { articles, to: "wq", allowance: { month: "2026-12", used: 1, limit: 2 } };
  return [
    [["viewer"], { signedIn: true, member: true, admin: false }],
    [["profile", "u1"], { profile: { full_name: "Rosa", status: "approved", catalogue_number: 1 }, avatarUrl: undefined }],
    [["articles", "mine"], store.mine],
  ];
};

beforeEach(() => {
  search.mockReturnValue({} as never);
  confirmMock.mockReset();
  store.calls = [];
  store.publishFail = null;
  store.mine = { articles: [], to: "wq", allowance: { month: "2026-12", used: 0, limit: 2 } };
});
afterEach(() => {
  cleanup();
  fake.reset();
  vi.clearAllMocks();
  navigate.mockReset();
});

describe("/my-articles controls", () => {
  it("Edit on an existing article opens its editor prefilled and Save changes sends id, title and body", async () => {
    const a1 = article();
    renderWithQueries(<Page />, seed([a1]));
    const row = screen.getByRole("link", { name: "My first article" }).closest("li")!;
    fireEvent.click(within(row).getByRole("button", { name: "Edit" }));
    expect(navigate).toHaveBeenCalledWith({ to: "/my-articles", search: { edit: "a1" } });
    cleanup();

    navigate.mockClear();
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([a1]));
    const form = screen.getByRole("form", { name: "Edit article" });
    expect((within(form).getByLabelText("Title") as HTMLInputElement).value).toBe("My first article");
    expect((within(form).getByLabelText("Your article") as HTMLTextAreaElement).value).toBe("Body words");
    expect(within(form).getByRole("button", { name: "Save changes" })).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Title"), { target: { value: "My first article, revised" } });
    fake.results = [{ ...a1, title: "My first article, revised" }];
    fireEvent.click(within(form).getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    const sent = fake.calls.find(([path]) => path === "/api/articles")![1] as FormData;
    expect([sent.get("id"), sent.get("title"), sent.get("body"), sent.get("removeCover")]).toEqual(["a1", "My first article, revised", "Body words", null]);
    // Saved, the editor leaves her history: Back never opens an empty form.
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/my-articles", search: {}, replace: true }));
  });

  it("takes a newer save from another tab for what she hasn't touched, and keeps her own words where both changed", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    const a1 = article({ revision: "r1" });
    const { queryClient } = renderWithQueries(<Page />, seed([a1]));
    const form = within(screen.getByRole("form", { name: "Edit article" }));
    const [title, body] = [form.getByLabelText("Title") as HTMLInputElement, form.getByLabelText("Your article") as HTMLTextAreaElement];
    const elsewhere = (over: object) => act(() => { queryClient.setQueryData(["articles", "mine"], { ...store.mine, articles: [{ ...a1, ...over }] }); });
    fireEvent.change(title, { target: { value: "Mine" } });
    elsewhere({ body: "Newer words", revision: "r2" });
    await waitFor(() => expect(body.value).toBe("Newer words"));
    expect(title.value).toBe("Mine");
    elsewhere({ title: "Theirs", body: "Newer words", revision: "r3" });
    fake.results = [{ id: "a1", slug: "my-first-article", title: "Mine", status: "published" }];
    fireEvent.click(form.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    const sent = fake.calls.find(([path]) => path === "/api/articles")![1] as FormData;
    expect([sent.get("title"), sent.get("body"), sent.get("was")]).toEqual(["Mine", "Newer words", "r2"]);
    await waitFor(() => expect(navigate).toHaveBeenCalled());
  });

  it("takes another tab's newer words when all she did was leave a space or a line at the end", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    const a1 = article({ revision: "r1" });
    const { queryClient } = renderWithQueries(<Page />, seed([a1]));
    const body = within(screen.getByRole("form", { name: "Edit article" })).getByLabelText("Your article") as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: `${body.value}\n` } });
    act(() => { queryClient.setQueryData(["articles", "mine"], { ...store.mine, articles: [{ ...a1, body: "Hours of new writing", revision: "r2" }] }); });
    await waitFor(() => expect(body.value).toBe("Hours of new writing"));
  });

  it("a save refused because an admin removed the article says it was removed, and keeps her words", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([article({ revision: "r1" })]));
    const form = within(screen.getByRole("form", { name: "Edit article" }));
    const body = form.getByLabelText("Your article") as HTMLTextAreaElement;
    fireEvent.change(body, { target: { value: "My words" } });
    store.mine = { ...store.mine, articles: [] };
    fake.results = [new Refusal("That article wasn’t found.", 404, "NOT_FOUND")];
    fireEvent.click(form.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/^This article has been removed, so it can’t be saved/)).toBeTruthy();
    expect(body.value).toBe("My words");
  });

  it("takes the same change saved in another tab as hers, and keeps her words to copy when the article is removed", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    const a1 = article({ revision: "r1" });
    const { queryClient } = renderWithQueries(<Page />, seed([a1]));
    const form = within(screen.getByRole("form", { name: "Edit article" }));
    const body = form.getByLabelText("Your article") as HTMLTextAreaElement;
    const listed = (articles: object[]) => act(() => { queryClient.setQueryData(["articles", "mine"], { ...store.mine, articles }); });
    fireEvent.change(body, { target: { value: "Body words, fixed" } });
    listed([{ ...a1, title: "Retitled there", body: "Body words, fixed", revision: "r2" }]);
    await waitFor(() => expect((form.getByLabelText("Title") as HTMLInputElement).value).toBe("Retitled there"));
    fake.results = [new Error("down")];
    fireEvent.click(form.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    expect((fake.calls.find(([path]) => path === "/api/articles")![1] as FormData).get("was")).toBe("r2");
    await waitFor(() => expect((form.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(body, { target: { value: "Unsaved words" } });
    listed([]);
    expect(await screen.findByText(/^This article has been removed, so it can’t be saved/)).toBeTruthy();
    expect(body.value).toBe("Unsaved words");
    expect((form.getByRole("button", { name: "Save changes" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("picks a cover photo and removes an existing cover, sending each choice", async () => {
    const withCover = article({ id: "a1", cover: "/media/feed/u1/article-1.jpg" });
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([withCover]));
    expect(await screen.findByRole("button", { name: "Remove the cover" })).toBeTruthy();
    screen.getByRole("button", { name: "Remove the cover" }).focus();
    fireEvent.click(screen.getByRole("button", { name: "Remove the cover" }));
    expect(screen.queryByRole("button", { name: "Remove the cover" })).toBeNull();
    expect((document.activeElement as HTMLInputElement).type).toBe("file");
    fake.results = [{ ...withCover, cover: undefined }];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    const removed = fake.calls.find(([path]) => path === "/api/articles")![1] as FormData;
    expect([removed.get("id"), removed.get("removeCover"), removed.get("cover")]).toEqual(["a1", "on", null]);
    cleanup();

    fake.reset();
    navigate.mockClear();
    const draft = article({ id: "a2", slug: "draft", title: "Draft", status: "draft", publishedAt: null, cover: undefined });
    search.mockReturnValue({ edit: "a2" } as never);
    renderWithQueries(<Page />, seed([draft]));
    const input = screen.getByLabelText("Cover photo") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "cover.png", { type: "image/png" })] } });
    expect(await screen.findByText("New cover: cover.png")).toBeTruthy();
    fake.results = [{ ...draft }];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    const picked = fake.calls.find(([path]) => path === "/api/articles")![1] as FormData;
    expect([picked.get("id"), (picked.get("cover") as File).name, picked.get("removeCover")]).toEqual(["a2", "cover.png", null]);
  });

  it("holds Save until the photo she picked is ready, and the last one picked counts", async () => {
    search.mockReturnValue({ edit: "a2" } as never);
    renderWithQueries(<Page />, seed([article({ id: "a2", status: "draft", publishedAt: null })]));
    const input = screen.getByLabelText("Cover photo") as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "one.png", { type: "image/png" })] } });
    const save = () => screen.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.submit(screen.getByRole("form", { name: "Edit article" })); // Enter in the title
    expect(fake.calls).toEqual([]);
    expect(await screen.findByText("New cover: one.png")).toBeTruthy();
    expect(save().disabled).toBe(false);
  });

  it("leaving while a save is on its way waits for it, and asks only if it fails", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([article()]));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Changed title" } });
    let done!: (v: unknown) => void;
    fake.results = [new Promise((r) => { done = r; })];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls).toHaveLength(1));
    const leave = blocker.opts!.shouldBlockFn({ current: { pathname: "/my-articles", search: { edit: "a1" } }, next: { pathname: "/feed", search: {} } });
    expect(confirmMock).not.toHaveBeenCalled();
    // Saved, the editor closes at once: it is not there to say the words are saved when the guard looks.
    navigate.mockImplementation(() => cleanup());
    done({ ...article(), title: "Changed title" });
    expect(await leave).toBe(false);
    navigate.mockReset();
    expect(confirmMock).not.toHaveBeenCalled();
  });

  it("Back, the page's own or the browser's, asks before dropping unsaved changes, stays on no, and leaves on yes", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([article()]));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Changed title" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to my articles" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/my-articles", search: {}, replace: false }));
    // Both are a move of the address that closes the editor, which the page's one guard asks about.
    const closing = { current: { pathname: "/my-articles", search: { edit: "a1" } }, next: { pathname: "/my-articles", search: {} } };
    expect(blocker.opts!.disabled).toBe(false);
    confirmMock.mockReturnValueOnce(false);
    await expect(blocker.opts!.shouldBlockFn(closing)).resolves.toBe(true);
    expect(confirmMock).toHaveBeenCalledWith("Leave this page? Your unsaved changes to this article will be lost.", "Leave", true, "Stay");
    confirmMock.mockReturnValueOnce(true);
    await expect(blocker.opts!.shouldBlockFn(closing)).resolves.toBe(false);
  });

  it("a save on its way still asks before leaving, holds the words still, and keeps them when it fails", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([article()]));
    const title = screen.getByLabelText("Title") as HTMLInputElement;
    const words = screen.getByLabelText("Your article") as HTMLTextAreaElement;
    fireEvent.change(title, { target: { value: "Changed title" } });
    let answer!: (value: unknown) => void;
    fake.results = [new Promise((done) => { answer = done; })];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(title.readOnly && words.readOnly).toBe(true));
    expect(blocker.opts!.disabled).toBe(false);
    answer(new Error("We couldn’t save that."));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect([title.value, title.readOnly, blocker.opts!.disabled]).toEqual(["Changed title", false, false]);
  });

  it("Unpublish sends the unpublish call and shows the article as taken down", async () => {
    const a1 = article();
    renderWithQueries(<Page />, seed([a1]));
    const row = screen.getByRole("link", { name: "My first article" }).closest("li")!;
    store.mine = { articles: [{ ...a1, status: "draft" }], to: "wq", allowance: { month: "2026-12", used: 0, limit: 2 } };
    fireEvent.click(within(row).getByRole("button", { name: "Unpublish" }));
    await waitFor(() => expect(store.calls).toContainEqual(["unpublishArticleFn", { id: "a1" }]));
    expect(await within(row).findByRole("button", { name: "Publish" })).toBeTruthy();
    expect(within(row).getByText("Taken down · All of TWC")).toBeTruthy();
  });

  it("sends who can see it only when she picks another, and says what public means", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    renderWithQueries(<Page />, seed([article()]));
    const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });
    expect(screen.getAllByRole<HTMLInputElement>("radio").map((r) => [r.value, r.checked])).toEqual([["area", false], ["members", true], ["public", false]]);
    expect(blocker.opts!.disabled).toBe(true);
    fireEvent.click(radio(/^Anyone with the link/));
    expect(screen.getByText(/^Anyone with the link can read this article/)).toBeTruthy();
    expect(blocker.opts!.disabled).toBe(false);
    fake.results = [article({ audience: "public" })];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    expect((fake.calls.find(([path]) => path === "/api/articles")![1] as FormData).get("audience")).toBe("public");
  });

  it("leaves the choice out of a save that didn't change it, and her constellation out for a member with none", async () => {
    search.mockReturnValue({ edit: "a1" } as never);
    const rows = seed([article()]);
    store.mine.to = null;
    renderWithQueries(<Page />, rows);
    expect(screen.getAllByRole<HTMLInputElement>("radio").map((r) => r.value)).toEqual(["members", "public"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Title" }), { target: { value: "Another title" } });
    fake.results = [article()];
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fake.calls.some(([path]) => path === "/api/articles")).toBe(true));
    expect((fake.calls.find(([path]) => path === "/api/articles")![1] as FormData).has("audience")).toBe(false);
  });

  it("Publish shows the server's error alert and comes back ready to try again", async () => {
    const draft = article({ id: "a2", slug: "draft", title: "Draft article", status: "draft", publishedAt: null });
    renderWithQueries(<Page />, seed([draft]));
    const row = screen.getByRole("link", { name: "Draft article" }).closest("li")!;
    store.publishFail = new Error("You’ve used all 2 articles this month.");
    fireEvent.click(within(row).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(store.calls).toContainEqual(["publishArticleFn", { id: "a2" }]));
    expect((await within(row).findByRole("alert")).textContent).toMatch(/used all 2 articles this month/);
    expect(within(row).getByRole("button", { name: "Publish" })).toBeTruthy();
  });
});
