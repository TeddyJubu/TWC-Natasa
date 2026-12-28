// @vitest-environment jsdom
// /admin/mail on the mail-app layout and the Inbox's Reply by email (design TWCN-17 §6), against faked server functions.
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { Refusal } from "@/app/refusal";

vi.mock("@/features/mail/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
const confirm = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/app/layout/confirm", async (orig) => ({ ...(await orig<object>()), askConfirm: confirm }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { QueryClientProvider } from "@tanstack/react-query";
import { MailPanel } from "./MailPanel";
import { putReplyDraft } from "./drafts";
import { forwardWords, greeting, sentWords } from "./words";
import { namesLine, person } from "./people";
import { InboxPanel } from "@/features/admin/panels";

const ACCOUNT = "club.owner@gmail.test";
const COUNTS = {
  inbox: { total: 3, unread: 2 }, starred: { total: 1, unread: 0 }, sent: { total: 4, unread: 0 }, archived: { total: 9, unread: 1 },
  all: { total: 12, unread: 3 }, spam: { total: 2, unread: 2 }, trash: { total: 0, unread: 0 },
};
const summary = (id: string, over: Record<string, unknown> = {}) => ({
  id, threadId: `t-${id}`, threadCount: 1, from: "Maya Chen <maya@x.test>", to: "info@thewomenscollective.club", subject: `About ${id}`,
  at: "2026-12-08T10:00:00.000Z", unread: false, inbox: true, sent: false, starred: false, spam: false, trash: false, attachments: false, ...over,
});
const ROWS = () => [summary("a", { unread: true }), summary("b", { threadCount: 3, attachments: true, from: "\"Rosa Diaz\" <rosa@x.test>" }), summary("c", { from: "ana@x.test" })];
const CLUB = ["info@thewomenscollective.club", "support@thewomenscollective.club", "hello@thewomenscollective.club", "northbrooklyn@thewomenscollective.club"];
const overview = (messages = ROWS(), over: Record<string, unknown> = {}) =>
  ({ account: ACCOUNT, club: CLUB, senders: CLUB, connected: true, syncedAt: "2026-12-08T12:00:00.000Z", error: null, messages, more: false, fetching: null, counts: COUNTS, ...over });
const detail = (id: string, over: Record<string, unknown> = {}) => ({
  ...summary(id, { threadId: "t-b" }), cc: "", replyTo: "maya@x.test", replyAllCc: [], text: `Text of ${id}\n<script>x</script>`, files: [],
  link: "https://mail.google.com/mail/?authuser=x#all/t-b", club: "info@thewomenscollective.club", replyFrom: "info@thewomenscollective.club", ...over,
});
const thread = (messages = [detail("b1"), detail("b2"), detail("b")], over: Record<string, unknown> = {}) =>
  ({ threadId: "t-b", subject: "About b", link: "https://mail.google.com/mail/?authuser=x#all/t-b", messages, ...over });
const key = (over: Record<string, unknown> = {}) => ["admin", "mail", { view: "inbox", threads: true, ...over }];
const seed = (data: unknown = overview()) => [[key(), data]] as [readonly unknown[], unknown][];
const counts = (mail: boolean) => ({ inbox: 1, applications: 0, reviews: 0, bookings: 0, mail });
const inboxMessage = { id: "m1", kind: "contact", name: "Rosa Diaz", email: "rosa@x.test", topic: "Press", business: null, collaboration_type: null,
  message: "Hello there", status: "new", created_at: "2026-12-01T09:00:00.000Z", replied_at: null, replied_by: null };

/** Opens row b (read, so nothing is asked again) and waits for its conversation. */
async function openB(t = thread()) {
  fake.results = [t];
  fireEvent.click(screen.getByRole("button", { name: /Rosa Diaz/ }));
  return screen.findByRole("article", { name: "About b" });
}
const calls = (name: string) => fake.calls.filter((c) => c[0] === name);

/** Below lg: the media query the panel watches matches. */
function phone(below = "64rem") {
  window.matchMedia = ((query: string) => ({
    matches: query.includes(below) || query.includes("reduce"), media: query, onchange: null,
    addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  fake.reset(); guard.mockReset(); confirm.mockClear(); localStorage.clear(); sessionStorage.clear();
  window.history.replaceState(null, "", "/admin/mail");
  delete (window as { matchMedia?: unknown }).matchMedia;
});
afterEach(cleanup);

describe("MailPanel", () => {
  it("offers Connect Gmail until it is connected, and sends the page to Google's consent", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, hash: "" });
    try {
      renderWithQueries(<MailPanel />, seed(overview([], { connected: false })));
      expect(screen.getByText(/Connect club.owner@gmail.test to see the club’s mail here/)).toBeTruthy();
      expect(screen.queryByRole("navigation", { name: "Mailboxes" })).toBeNull();
      fake.results = [{ url: "https://accounts.google.com/o/oauth2/v2/auth?state=s" }];
      fireEvent.click(screen.getByRole("button", { name: "Connect Gmail" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?state=s"));
      expect(fake.calls).toEqual([["connectGmailFn"]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("says how Connect went, from the address Google's return left, and clears it", async () => {
    window.history.replaceState(null, "", "/admin/mail#gmail-wrong-account");
    renderWithQueries(<MailPanel />, seed(overview([], { connected: false })));
    expect(await screen.findByText(/That Google account isn’t the club’s/)).toBeTruthy();
    expect(window.location.hash).toBe("");
  });

  it("says the club's mail is still being fetched, with how far it got, and that the last look failed", () => {
    renderWithQueries(<MailPanel />, seed(overview(ROWS(), { syncedAt: null, fetching: { done: 120, total: 387 } })));
    expect(screen.getByText(/Fetching the club’s mail from Gmail: 120 of 387 so far/)).toBeTruthy();
    expect(screen.queryByText(/Connect .* again/)).toBeNull();
    expect(screen.queryByText(/failed/)).toBeNull();
    cleanup();
    renderWithQueries(<MailPanel />, seed(overview([], { syncedAt: null, fetching: { done: 0, total: null }, error: "busy" })));
    expect(screen.getByText("Fetching the club’s mail from Gmail…")).toBeTruthy();
    expect(screen.getByText("The last look at Gmail failed; it tries again every minute.")).toBeTruthy();
    // Nothing in yet is not an empty mailbox.
    expect(screen.getByText("Still bringing the mail in from Gmail…")).toBeTruthy();
    expect(screen.queryByText("This mailbox is empty.")).toBeNull();
  });

  it("asks before Disconnect, then disconnects", async () => {
    renderWithQueries(<MailPanel />, seed());
    fake.results = [{ done: true }, overview([], { connected: false })];
    fireEvent.click(screen.getByRole("button", { name: "Disconnect Gmail" }));
    await waitFor(() => expect(fake.calls[0]).toEqual(["disconnectGmailFn"]));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/^Disconnect Gmail\?/), "Disconnect", true);
  });

  it("says what Gmail's refusal says, with Try again", async () => {
    fake.results = [new Refusal("Gmail didn’t answer. Try again in a minute.", 502, "GMAIL_UNAVAILABLE"), new Refusal("Gmail didn’t answer. Try again in a minute.", 502, "GMAIL_UNAVAILABLE")];
    renderWithQueries(<MailPanel />);
    expect(await screen.findByText("Gmail didn’t answer. Try again in a minute.")).toBeTruthy();
    fake.results = [overview()];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: /Rosa Diaz/ });
    expect(fake.calls.at(-1)).toEqual(["mailOverviewFn", { view: "inbox", threads: true }]);
  });

  it("lists the mailboxes with their unread counts, and switches mailbox", async () => {
    renderWithQueries(<MailPanel />, seed());
    const nav = screen.getByRole("navigation", { name: "Mailboxes" });
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(
      ["Inbox2, 2 unread", "Starred", "Sent", "Archived1, 1 unread", "All mail3, 3 unread", "Spam2, 2 unread", "Trash"]);
    expect(within(nav).getByRole("button", { name: /^Inbox/ }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByRole("heading", { level: 2, name: "Inbox" })).toBeTruthy();
    fake.results = [overview([summary("d", { inbox: false })])];
    fireEvent.click(within(nav).getByRole("button", { name: /^Archived/ }));
    expect(await screen.findByRole("heading", { level: 2, name: "Archived" })).toBeTruthy();
    await waitFor(() => expect(fake.calls).toEqual([["mailOverviewFn", { view: "archived", threads: true }]]));
    expect(within(nav).getByRole("button", { name: /^Archived/ }).getAttribute("aria-current")).toBe("true");
  });

  it("draws the list anew when another mailbox has answered, and keeps its rows and the focus through a refresh", async () => {
    const { queryClient } = renderWithQueries(<MailPanel />, seed());
    const list = () => screen.getByRole("list", { name: /^Conversations in/ });
    const first = list(), row = within(first).getByRole("button", { name: /Rosa Diaz/ });
    row.focus();
    queryClient.setQueryData(key(), overview([summary("new"), ...ROWS()]));
    await within(list()).findByRole("button", { name: /About new/ });
    expect(list()).toBe(first);
    expect(document.activeElement).toBe(row);
    // Until Archived answers, the Inbox's rows stay, stepped back.
    let answer!: (value: unknown) => void;
    fake.results = [new Promise((resolve) => { answer = resolve; })];
    fireEvent.click(within(screen.getByRole("navigation", { name: "Mailboxes" })).getByRole("button", { name: /^Archived/ }));
    await waitFor(() => expect(first.closest("[data-waiting]")).toBeTruthy());
    expect(list()).toBe(first);
    answer(overview([summary("d", { inbox: false })]));
    await screen.findByRole("button", { name: /About d/ });
    expect(list()).not.toBe(first);
    expect(list().closest("[data-waiting]")).toBeNull();
  });

  it("draws a row per conversation: who, when, the subject with its size, unread in bold, attachments; no preview line", () => {
    renderWithQueries(<MailPanel />, seed(overview([...ROWS(), summary("s", { sent: true, inbox: false, to: "Lena Ortiz <lena@x.test>, Kim <kim@x.test>" })])));
    const list = screen.getByRole("list", { name: "Conversations in Inbox" });
    const [a, b, c, s] = within(list).getAllByRole("button", { name: /About/ });
    expect(a!.textContent).toMatch(/^MCUnread, Maya Chen.*About a$/);
    expect(a!.querySelector(".font-semibold")).toBeTruthy();
    expect(b!.textContent).toMatch(/^RDRosa Diaz.*About b\(3\) messages, with attachments$/);
    expect(b!.querySelector(".font-semibold")).toBeNull();
    expect(c!.textContent).toMatch(/^Aana@x\.test/);
    expect(s!.textContent).toMatch(/To: Lena Ortiz and 1 other/);
    expect(screen.queryByText(/How do I join/)).toBeNull();
    // The focus ring is drawn inside the row, so the list's scroll box can't clip it (twMerge keeps the last offset).
    expect(a!.className).toContain("focus-visible:-outline-offset-2");
    expect(a!.className).not.toMatch(/(^|\s)focus-visible:outline-offset-2/);
  });

  it("says a dropped connection in the app's own words, never the browser's", async () => {
    renderWithQueries(<MailPanel />, seed());
    fake.results = [new TypeError("Failed to fetch"), new TypeError("Failed to fetch")];
    fireEvent.click(screen.getByRole("button", { name: /Rosa Diaz/ }));
    expect(await screen.findByText("We couldn’t reach the server. Check your connection and try again.", undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText("Failed to fetch")).toBeNull();
  });

  it("filters by Unread, searches on the server and sorts, each as the overview's filter", async () => {
    renderWithQueries(<MailPanel />, seed());
    // The tab is All, so it never shares its name with the All mail mailbox.
    expect(screen.getByRole("tab", { name: "All" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getAllByRole("button", { name: /^All mail/ })).toHaveLength(1);
    const unread = screen.getByRole("tab", { name: "Unread (2)" });
    fake.results = [overview([summary("a", { unread: true })])];
    fireEvent.click(unread);
    await waitFor(() => expect(fake.calls).toEqual([["mailOverviewFn", { view: "inbox", threads: true, unread: true }]]));
    expect(unread.getAttribute("aria-selected")).toBe("true");
    fake.results = [overview([summary("g", { subject: "Garden party" })])];
    fireEvent.change(screen.getByRole("searchbox", { name: "Search the club’s mail" }), { target: { value: " garden " } });
    await waitFor(() => expect(fake.calls.at(-1)).toEqual(["mailOverviewFn", { view: "inbox", threads: true, unread: true, q: "garden" }]));
    expect(await screen.findByRole("button", { name: /Garden party/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sort: Newest first" }));
    fake.results = [overview()];
    fireEvent.click(await screen.findByRole("menuitemradio", { name: "Oldest first" }));
    await waitFor(() => expect(fake.calls.at(-1)).toEqual(["mailOverviewFn", { view: "inbox", threads: true, unread: true, q: "garden", order: "oldest" }]));
    expect(screen.getByRole("button", { name: "Sort: Oldest first" })).toBeTruthy();
  });

  it("a search that fails keeps the search box and the mailboxes, and only the list says so", async () => {
    renderWithQueries(<MailPanel />, seed());
    const box = screen.getByRole<HTMLInputElement>("searchbox", { name: "Search the club’s mail" });
    fake.results = [new Refusal("Gmail is busy. Try again soon.", 409, "CONFLICT")];
    fireEvent.change(box, { target: { value: "garden" } });
    expect((await screen.findByRole("alert")).textContent).toBe("Gmail is busy. Try again soon.");
    expect(screen.getByRole("searchbox", { name: "Search the club’s mail" })).toBe(box);
    expect(box.value).toBe("garden");
    expect(screen.getByRole("navigation", { name: "Mailboxes" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Rosa Diaz/ })).toBeNull();
    fake.results = [overview([summary("g", { subject: "Garden party" })])];
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("button", { name: /Garden party/ })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("Mark unread closes the conversation and puts the focus on its row, else on the first one, else on the heading", async () => {
    for (const [left, lands] of [[ROWS(), /Rosa Diaz/], [[summary("a")], /About a/], [[], null]] as const) {
      renderWithQueries(<MailPanel />, seed());
      const article = await openB();
      const button = within(article).getByRole("button", { name: "Mark unread" });
      button.focus();
      fake.results = [undefined, overview([...left])];
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryByRole("article")).toBeNull());
      const list = screen.queryByRole("list", { name: "Conversations in Inbox" });
      await waitFor(() => expect(document.activeElement).toBe(lands ? within(list!).getAllByRole("button").find((b) => lands.test(b.textContent ?? "")) : screen.getByRole("heading", { level: 2, name: "Inbox" })));
      cleanup();
      fake.reset();
    }
  });

  it("says when nothing matches, and when the list was cut at 50", async () => {
    renderWithQueries(<MailPanel />, seed(overview([])));
    expect(screen.getByText("No messages")).toBeTruthy();
    expect(screen.getByText("This mailbox is empty.")).toBeTruthy();
    cleanup();
    renderWithQueries(<MailPanel />, seed(overview(ROWS(), { more: true })));
    expect(screen.getByText("Showing the newest 3. Search to find older mail.")).toBeTruthy();
  });

  it("moves through the rows with the arrow keys, one tab stop for the list", () => {
    renderWithQueries(<MailPanel />, seed());
    const list = screen.getByRole("list", { name: "Conversations in Inbox" });
    const rows = within(list).getAllByRole("button", { name: /About/ });
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    rows[0]!.focus();
    fireEvent.keyDown(rows[0]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1]!, { key: "ArrowDown" });
    fireEvent.keyDown(rows[2]!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[2]);
    fireEvent.keyDown(rows[2]!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows[1]);
    expect(rows.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    fireEvent.keyDown(rows[1]!, { key: "Home" });
    expect(document.activeElement).toBe(rows[0]);
    // Enter on the focused row is the button's own: it opens the conversation.
    expect(rows[0]!.tagName).toBe("BUTTON");
  });

  it("opens a conversation with its earlier messages folded, as text, and unfolds them", async () => {
    renderWithQueries(<MailPanel />, seed());
    expect(screen.getByText("No message selected")).toBeTruthy();
    const t = thread([detail("b1", { from: "Ana Ruiz <ana@x.test>" }), detail("b2"), detail("b", { replyTo: "maya.reply@x.test",
      files: [{ part: "1", name: "cv.pdf", size: 120_000, type: "application/pdf" }] })]);
    const article = await openB(t);
    expect(fake.calls).toEqual([["openThreadFn", { id: "b" }]]);
    expect(within(article).getByRole("heading", { level: 2, name: "About b" })).toBeTruthy();
    expect(within(article).getByText("Reply-To: maya.reply@x.test")).toBeTruthy();
    expect(within(article).getByText(/Text of b\b/)).toBeTruthy();
    expect(within(article).queryByText(/Text of b1/)).toBeNull();
    const fold = within(article).getByRole("button", { name: "2 earlier messages" });
    expect(fold.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(within(article).getByRole("region", { name: /^Ana Ruiz/ })).toBeTruthy();
    expect(within(article).getByText(/Text of b1/)).toBeTruthy();
    // Plain text: the markup is shown as words, never run.
    expect(within(article).getAllByText(/<script>x<\/script>/)).toHaveLength(3);
    expect(document.querySelector("script")).toBeNull();
    const file = within(article).getByRole("link", { name: "cv.pdf" });
    expect(file.getAttribute("href")).toBe("/api/gmail/attachment/b/1");
    expect(file.hasAttribute("download")).toBe(true);
    expect(screen.getByRole("button", { name: /Rosa Diaz/ }).getAttribute("aria-current")).toBe("true");
  });

  it("opens the message named in ?message=... and fills its reply composer from Eve's handed-over draft", async () => {
    putReplyDraft("b", "A reply from Eve");
    fake.results = [thread()];
    renderWithQueries(<MailPanel message="b" />, seed());
    const article = await screen.findByRole("article", { name: "About b" });
    expect(calls("openThreadFn")).toEqual([["openThreadFn", { id: "b" }]]);
    const box = within(article).getByLabelText<HTMLTextAreaElement>("Reply to maya@x.test from info@thewomenscollective.club");
    await waitFor(() => expect(box.value).toBe("A reply from Eve"));
    expect(sessionStorage.getItem("twc-mail-reply-draft:b")).toBeNull();
  });

  it("asks before Eve's handed-over reply replaces words already typed in that composer, and keeps them on Keep mine", async () => {
    putReplyDraft("b", "A reply from Eve");
    confirm.mockImplementationOnce(async () => false);
    const { rerender, queryClient } = renderWithQueries(<MailPanel />, seed());
    const article = await openB();
    const box = within(article).getByLabelText<HTMLTextAreaElement>("Reply to maya@x.test from info@thewomenscollective.club");
    fireEvent.change(box, { target: { value: "My own words" } });
    fake.results = [thread()];
    rerender(<QueryClientProvider client={queryClient}><MailPanel message="b" /></QueryClientProvider>);
    await waitFor(() => expect(confirm).toHaveBeenCalledWith("Replace the reply you’re writing with Eve’s?", "Replace", true, "Keep mine"));
    const again = await screen.findByRole("article", { name: "About b" });
    expect(within(again).getByLabelText<HTMLTextAreaElement>("Reply to maya@x.test from info@thewomenscollective.club").value).toBe("My own words");
  });

  it("asks the lists again once an unread conversation is opened, since Gmail now has it read", async () => {
    renderWithQueries(<MailPanel />, seed());
    fake.results = [thread([detail("a")], { threadId: "t-a", subject: "About a" }), overview()];
    fireEvent.click(screen.getByRole("button", { name: /Maya Chen/ }));
    await screen.findByRole("article", { name: "About a" });
    await waitFor(() => expect(fake.calls).toEqual([["openThreadFn", { id: "a" }], ["mailOverviewFn", { view: "inbox", threads: true }]]));
  });

  it("while a change is on its way the pressed button turns and keeps the focus, and the rest of the bar waits", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB();
    let answer!: (value: unknown) => void;
    fake.results = [new Promise((resolve) => { answer = resolve; }), overview()];
    const archive = within(article).getByRole("button", { name: "Archive" });
    archive.focus();
    fireEvent.click(archive);
    await waitFor(() => expect(archive.getAttribute("aria-busy")).toBe("true"));
    expect(document.activeElement).toBe(archive);
    const trash = within(article).getByRole("button", { name: "Trash" });
    expect(trash.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(trash);
    fireEvent.click(archive);
    answer({ done: true });
    expect(await within(article).findByRole("button", { name: "Move to inbox" })).toBeTruthy();
    expect(calls("changeMailFn")).toEqual([["changeMailFn", { id: "b", action: "archive", thread: true }]]);
  });

  it("stars, archives, trashes and restores the whole conversation, and stars from the list", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB();
    const bar = (name: string) => within(article).getByRole("button", { name });
    // The bar waits (keeping the focus) until the lists have been asked again; the next click waits for it to be free.
    const ready = (name: string) => waitFor(() => expect(bar(name).getAttribute("aria-disabled")).toBeNull());
    fake.results = [{ done: true }, overview()];
    fireEvent.click(bar("Star"));
    expect(await within(article).findByRole("button", { name: "Unstar" })).toBeTruthy();
    expect(bar("Unstar").getAttribute("aria-pressed")).toBe("true");
    fake.results = [{ done: true }, overview()];
    await ready("Archive");
    fireEvent.click(bar("Archive"));
    expect(await within(article).findByRole("button", { name: "Move to inbox" })).toBeTruthy();
    fake.results = [{ done: true }, overview()];
    await ready("Trash");
    fireEvent.click(bar("Trash"));
    expect(await within(article).findByRole("button", { name: "Restore" })).toBeTruthy();
    // In Trash it can only come out, or be marked read or unread: no star, archive, reply or forward.
    for (const gone of ["Star", "Unstar", "Archive", "Move to inbox", "Reply", "Forward"]) expect(within(article).queryByRole("button", { name: gone })).toBeNull();
    fake.results = [{ done: true }, overview()];
    await ready("Restore");
    fireEvent.click(bar("Restore"));
    expect(await within(article).findByRole("button", { name: "Trash" })).toBeTruthy();
    expect(calls("changeMailFn")).toEqual([
      ["changeMailFn", { id: "b", action: "star", thread: true }], ["changeMailFn", { id: "b", action: "archive", thread: true }],
      ["changeMailFn", { id: "b", action: "trash", thread: true }], ["changeMailFn", { id: "b", action: "untrash", thread: true }],
    ]);
    const star = within(screen.getByRole("list", { name: "Conversations in Inbox" })).getAllByRole("button", { name: "Star" })[2]!;
    expect(star.getAttribute("aria-pressed")).toBe("false");
    await ready("Trash");
    fake.results = [{ done: true }, overview()];
    fireEvent.click(star);
    await waitFor(() => expect(calls("changeMailFn").at(-1)).toEqual(["changeMailFn", { id: "c", action: "star", thread: true }]));
  });

  it("marks the conversation unread and goes back to no message selected", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB();
    fake.results = [{ done: true }, overview()];
    fireEvent.click(within(article).getByRole("button", { name: "Mark unread" }));
    expect(await screen.findByText("No message selected")).toBeTruthy();
    expect(calls("changeMailFn")).toEqual([["changeMailFn", { id: "b", action: "unread", thread: true }]]);
  });

  it("reports spam from More, and in Spam offers Not spam with no attachments shown", async () => {
    renderWithQueries(<MailPanel />, seed());
    let article = await openB();
    fireEvent.click(within(article).getByRole("button", { name: "More" }));
    expect((await screen.findByRole("menuitem", { name: "Open in Gmail" })).getAttribute("href")).toBe("https://mail.google.com/mail/?authuser=x#all/t-b");
    fake.results = [{ done: true }, overview()];
    fireEvent.click(screen.getByRole("menuitem", { name: "Report spam" }));
    await waitFor(() => expect(calls("changeMailFn")).toEqual([["changeMailFn", { id: "b", action: "spam", thread: true }]]));
    cleanup();
    fake.reset();
    renderWithQueries(<MailPanel />, seed());
    const spam = (id: string) => detail(id, { spam: true, inbox: false, files: [{ part: "1", name: "invoice.zip", size: 9_000, type: "application/zip" }] });
    article = await openB(thread([spam("b")]));
    expect(within(article).queryByRole("link", { name: "invoice.zip" })).toBeNull();
    for (const gone of ["Archive", "Move to inbox", "Star", "Reply", "Reply all", "Forward"]) expect(within(article).queryByRole("button", { name: gone })).toBeNull();
    expect(within(article).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(article).getByRole("button", { name: "More" }));
    expect(screen.queryByRole("menuitem", { name: "Report spam" })).toBeNull();
    fake.results = [{ done: true }, overview()];
    fireEvent.click(await screen.findByRole("menuitem", { name: "Not spam" }));
    await waitFor(() => expect(calls("changeMailFn")).toEqual([["changeMailFn", { id: "b", action: "notspam", thread: true }]]));
  });

  it("replies to the newest message, says a missing Sent copy plainly, and keeps a draft per conversation", async () => {
    renderWithQueries(<MailPanel />, seed());
    let article = await openB();
    // Without anyone else on it there is no Reply all, nowhere.
    expect(within(article).queryByRole("button", { name: "Reply all" })).toBeNull();
    expect(within(article).queryByRole("switch")).toBeNull();
    const box = within(article).getByLabelText("Reply to maya@x.test from info@thewomenscollective.club");
    fireEvent.click(within(article).getByRole("button", { name: "Reply" }));
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: "Half a thought" } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [thread([detail("c")], { threadId: "t-c", subject: "About c" })];
    fireEvent.click(screen.getByRole("button", { name: /ana@x.test/ }));
    await screen.findByRole("article", { name: "About c" });
    article = await openB();
    const again = within(article).getByLabelText<HTMLTextAreaElement>("Reply to maya@x.test from info@thewomenscollective.club");
    expect(again.value).toBe("Half a thought");
    fake.results = [{ sent: true, copied: false }, overview()];
    fireEvent.click(within(article).getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/the copy in Gmail’s Sent is missing/)).toBeTruthy();
    expect(screen.getByText(/Don’t send it again/)).toBeTruthy();
    expect(calls("replyMailFn")).toEqual([["replyMailFn", { id: "b", text: "Half a thought", all: false }]]);
    await waitFor(() => expect(guard).toHaveBeenLastCalledWith(false, "your reply"));
  });

  it("a conversation opened again while its reply goes can't send it twice, and says when it has gone", async () => {
    renderWithQueries(<MailPanel />, seed());
    let article = await openB();
    const box = () => within(article).getByLabelText<HTMLTextAreaElement>("Reply to maya@x.test from info@thewomenscollective.club");
    let answered!: (value: unknown) => void;
    fireEvent.change(box(), { target: { value: "On my way" } });
    fake.results = [new Promise((done) => { answered = done; }), thread([detail("c")], { threadId: "t-c", subject: "About c" })];
    fireEvent.click(within(article).getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls("replyMailFn")).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: /ana@x.test/ }));
    await screen.findByRole("article", { name: "About c" });
    article = await openB();
    expect(box().value).toBe("On my way");
    expect(within(article).getByRole("button", { name: "Sending…" })).toBeTruthy();
    fireEvent.submit(box().closest("form")!);
    fake.results = [overview()];
    answered({ sent: true, copied: true });
    expect(await screen.findByText("Sent. It’s in Gmail’s Sent too.")).toBeTruthy();
    expect(box().value).toBe("");
    expect(calls("replyMailFn")).toHaveLength(1);
  });

  it("replies to all with the copies shown first", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB(thread([detail("b1"), detail("b", { replyAllCc: ["rosa@x.test", "ana@x.test"] })]));
    const all = within(article).getByRole("switch", { name: "Reply all" });
    expect(all.getAttribute("aria-checked")).toBe("false");
    expect(within(article).queryByText("rosa@x.test, ana@x.test")).toBeNull();
    fireEvent.click(within(article).getByRole("button", { name: "Reply all" }));
    expect(all.getAttribute("aria-checked")).toBe("true");
    expect(within(article).getByText("rosa@x.test, ana@x.test")).toBeTruthy();
    fireEvent.change(within(article).getByLabelText("Reply to maya@x.test from info@thewomenscollective.club"), { target: { value: "Thanks, all" } });
    fake.results = [{ sent: true, copied: true }, overview()];
    fireEvent.click(within(article).getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Sent. It’s in Gmail’s Sent too.")).toBeTruthy();
    expect(calls("replyMailFn")).toEqual([["replyMailFn", { id: "b", text: "Thanks, all", all: true }]]);
  });

  it("forwards the newest message with a note, and says how many attachments went", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB();
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    const dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    expect(within(dialog).queryByLabelText("Subject")).toBeNull();
    expect(within(dialog).getByText(/^It forwards Maya Chen’s message of (?!.*earlier one).*\. Your note goes first/)).toBeTruthy();
    const send = within(dialog).getByRole("button", { name: "Forward" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    expect(within(dialog).getByLabelText("To").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(within(dialog).getByLabelText("To"));
    expect(calls("forwardMailFn")).toEqual([]);
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: " lena@example.test, kim@example.test " } });
    fireEvent.change(within(dialog).getByLabelText("Cc"), { target: { value: "jo@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Your note (optional)"), { target: { value: "For the panel" } });
    expect(guard).toHaveBeenCalledWith(true, "your message");
    fake.results = [{ sent: true, copied: true, attachments: 2 }, overview()];
    fireEvent.click(send);
    expect(await within(dialog).findByText("Its 2 attachments went with it. Sent. It’s in Gmail’s Sent too.")).toBeTruthy();
    expect(calls("forwardMailFn")).toEqual([["forwardMailFn", { id: "b", to: "lena@example.test, kim@example.test", cc: "jo@example.test", text: "For the panel" }]]);
    expect(within(dialog).queryByRole("button", { name: "Forward" })).toBeNull();
  });

  it("composes a new message: the server's refusal in its words, then the missing-copy wording", async () => {
    renderWithQueries(<MailPanel />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: "lena@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Subject"), { target: { value: "Spring salon" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Join us?" } });
    fake.results = [new Refusal("“lena@example” isn’t an email address.", 400, "INVALID")];
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await within(dialog).findByText("“lena@example” isn’t an email address.")).toBeTruthy();
    fake.results = [{ sent: true, copied: false }, overview()];
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await within(dialog).findByText(sentWords({ sent: true, copied: false }))).toBeTruthy();
    expect(calls("composeMailFn")).toEqual([
      ["composeMailFn", { to: "lena@example.test", subject: "Spring salon", text: "Join us?" }],
      ["composeMailFn", { to: "lena@example.test", subject: "Spring salon", text: "Join us?" }],
    ]);
    // The composer's own last word (the mocked hook runs on every render, and the mailbox refetch after the send can
    // re-render the panel's "your reply" guard after it, on a slow server).
    expect(guard.mock.calls.filter(([, what]) => what === "your message").at(-1)).toEqual([false, "your message"]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("marks each wrong field itself and focuses the first: every bad address named, an empty Subject and Message", async () => {
    renderWithQueries(<MailPanel />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    const to = within(dialog).getByLabelText("To");
    const send = within(dialog).getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(false);
    fireEvent.change(to, { target: { value: "not-an-address, ana@, lena@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Cc"), { target: { value: "jo@" } });
    fireEvent.click(send);
    expect(to.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(to.getAttribute("aria-describedby")!)?.textContent).toBe("“not-an-address” and “ana@” aren’t email addresses.");
    expect(document.activeElement).toBe(to);
    const cc = within(dialog).getByLabelText("Cc");
    expect(document.getElementById(cc.getAttribute("aria-describedby")!)?.textContent).toBe("“jo@” isn’t an email address.");
    const subject = within(dialog).getByLabelText("Subject");
    expect(subject.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(subject.getAttribute("aria-describedby")!)?.textContent).toBe("Add a subject.");
    expect(within(dialog).getByLabelText("Message").getAttribute("aria-invalid")).toBe("true");
    // Mending a field clears its own mark; the next press focuses the first still wrong.
    fireEvent.change(to, { target: { value: "lena@example.test" } });
    expect(to.getAttribute("aria-invalid")).toBeNull();
    expect(to.getAttribute("aria-describedby")).toBeNull();
    fireEvent.change(cc, { target: { value: "" } });
    fireEvent.click(send);
    expect(document.activeElement).toBe(subject);
    expect(calls("composeMailFn")).toEqual([]);
  });

  it("asks before closing Compose or Forward with words typed: Keep draft brings them back, Discard drops them", async () => {
    renderWithQueries(<MailPanel />, seed());
    const openCompose = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Compose" }));
      return screen.findByRole("dialog", { name: "New message" });
    };
    // Nothing typed: it closes without a question.
    fireEvent.click(within(await openCompose()).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    // Escape with words typed asks; Keep draft (the safe answer) closes it and Compose opens with them again.
    let dialog = await openCompose();
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: "lena@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Join us?" } });
    confirm.mockResolvedValueOnce(false);
    fireEvent.keyDown(within(dialog).getByLabelText("Message"), { key: "Escape" });
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0] as unknown[]).toEqual(["Discard this message? Or keep it as a draft: Compose opens with it again.", "Discard", true, "Keep draft"]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(guard).toHaveBeenLastCalledWith(true, "your message");
    dialog = await openCompose();
    expect((within(dialog).getByLabelText("To") as HTMLInputElement).value).toBe("lena@example.test");
    expect((within(dialog).getByLabelText("Message") as HTMLTextAreaElement).value).toBe("Join us?");
    // The ✕ asks too; Discard drops the words.
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(2);
    dialog = await openCompose();
    expect((within(dialog).getByLabelText("To") as HTMLInputElement).value).toBe("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // Forward keeps its own draft, by message, and Cancel asks.
    const article = await openB();
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    fireEvent.change(within(dialog).getByLabelText("Your note (optional)"), { target: { value: "For the panel" } });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect((confirm.mock.calls.at(-1) as unknown[] | undefined)?.[0]).toBe("Discard this message? Or keep it as a draft: Forward opens with it again.");
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    expect((within(dialog).getByLabelText("Your note (optional)") as HTMLTextAreaElement).value).toBe("For the panel");
  });

  it("can't be closed while it sends, so a sent message is never kept as a draft", async () => {
    renderWithQueries(<MailPanel />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: "lena@example.test" } });
    fireEvent.change(within(dialog).getByLabelText("Subject"), { target: { value: "Spring salon" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Join us?" } });
    let answer!: (value: unknown) => void;
    fake.results = [new Promise((resolve) => { answer = resolve; }), overview()];
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    const cancel = await within(dialog).findByRole("button", { name: "Cancel" });
    await waitFor(() => expect((cancel as HTMLButtonElement).disabled).toBe(true));
    expect((within(dialog).getByRole("button", { name: "Close" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(within(dialog).getByLabelText("Message"), { key: "Escape" });
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "New message" })).toBeTruthy();
    answer({ sent: true, copied: true });
    fireEvent.click(await within(dialog).findByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    const again = await screen.findByRole("dialog", { name: "New message" });
    expect((within(again).getByLabelText("To") as HTMLInputElement).value).toBe("");
  });

  it("keeps guarding a kept draft while another editor is open blank, and reopens a Forward kept for an earlier message", async () => {
    renderWithQueries(<MailPanel />, seed());
    let article = await openB();
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    let dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    fireEvent.change(within(dialog).getByLabelText("Your note (optional)"), { target: { value: "For the panel" } });
    confirm.mockResolvedValueOnce(false);
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    await screen.findByRole("dialog", { name: "New message" });
    expect(guard).toHaveBeenLastCalledWith(true, "your message");
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // A reply has come in since: the conversation's newest is b3 now, and Forward opens the draft kept for b.
    fake.results = [thread([detail("c")], { threadId: "t-c", subject: "About c" })];
    fireEvent.click(screen.getByRole("button", { name: /ana@x\.test/ }));
    await screen.findByRole("article", { name: "About c" });
    article = await openB(thread([detail("b1"), detail("b2"), detail("b"), detail("b3")]));
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    expect((within(dialog).getByLabelText("Your note (optional)") as HTMLTextAreaElement).value).toBe("For the panel");
    // The dialog says which message it forwards, and that it isn't the newest.
    expect(within(dialog).getByText(/^It forwards Maya Chen’s message of .*, an earlier one in this conversation: your kept draft is for it\./)).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: "lena@example.test" } });
    fake.results = [{ sent: true, copied: true, attachments: 0 }, overview()];
    fireEvent.click(within(dialog).getByRole("button", { name: "Forward" }));
    await within(dialog).findByRole("button", { name: "Done" });
    expect(calls("forwardMailFn")).toEqual([["forwardMailFn", { id: "b", to: "lena@example.test", text: "For the panel" }]]);
  });

  it("narrows the list to one club address, as the overview's filter, and back to all (TWCN-25)", async () => {
    const NB = "northbrooklyn@thewomenscollective.club";
    renderWithQueries(<MailPanel />, seed());
    const picker = screen.getByRole("combobox", { name: "Club address" });
    expect(picker.textContent).toContain("All addresses");
    expect(selectOptions(picker).map((o) => o.textContent)).toEqual(["All addresses", "info@", "support@", "hello@", "northbrooklyn@"]);
    fake.results = [overview([], { counts: { ...COUNTS, inbox: { total: 0, unread: 0 } } })];
    chooseValue(picker, NB);
    expect(await screen.findByText(`Nothing for ${NB} here.`)).toBeTruthy();
    expect(calls("mailOverviewFn").at(-1)).toEqual(["mailOverviewFn", { view: "inbox", threads: true, address: NB }]);
    fake.results = [overview()];
    chooseValue(screen.getByRole("combobox", { name: "Club address" }), "all");
    await waitFor(() => expect(screen.getByRole("button", { name: /Rosa Diaz/ })).toBeTruthy());
    expect(screen.getByRole("combobox", { name: "Club address" }).textContent).toContain("All addresses");
  });

  it("offers no address choice when the club has one address", () => {
    renderWithQueries(<MailPanel />, seed(overview(ROWS(), { club: ["info@thewomenscollective.club"], senders: ["info@thewomenscollective.club"] })));
    expect(screen.queryByRole("combobox", { name: "Club address" })).toBeNull();
  });

  it("shows which club address each message came to, and replies and forwards from it under its name (TWCN-25)", async () => {
    const NB = "northbrooklyn@thewomenscollective.club";
    renderWithQueries(<MailPanel />, seed());
    const article = await openB(thread([detail("b1"), detail("b", { club: NB, replyFrom: NB })]));
    expect(within(article).getAllByText(NB).map((el) => el.closest("p")?.textContent)).toContain(`Came to${NB}`);
    expect(within(article).getByLabelText(`Reply to maya@x.test from ${NB}`)).toBeTruthy();
    expect(within(article).getByText("It goes out as “The Women's Collective — North Brooklyn”, in the same conversation, and lands in Gmail’s Sent.")).toBeTruthy();
    fireEvent.click(within(article).getByRole("button", { name: "Forward" }));
    const dialog = await screen.findByRole("dialog", { name: "Forward “About b”" });
    expect(within(dialog).getByText(new RegExp(`It goes out from ${NB}, the address it came to, as “The Women's Collective — North Brooklyn”, and lands in Gmail’s Sent\\.$`))).toBeTruthy();
    expect(within(dialog).queryByRole("combobox")).toBeNull();
  });

  it("says a message the club sent went out from its club address", async () => {
    renderWithQueries(<MailPanel />, seed());
    const article = await openB(thread([detail("b", { sent: true, inbox: false, club: "hello@thewomenscollective.club", to: "Lena Ortiz <lena@x.test>, Kim <kim@x.test>" })]));
    expect(within(article).getByText("Lena Ortiz and 1 other").closest("p")!.textContent).toBe("To: Lena Ortiz and 1 other");
    expect(within(article).getByText("hello@thewomenscollective.club").closest("p")!.textContent).toBe("Sent fromhello@thewomenscollective.club");
  });

  it("draws each club address's mark beside it: its constellation's colour, the club's white stars for the rest (TWCN-27)", async () => {
    const NB = "northbrooklyn@thewomenscollective.club";
    // The mark: three white stars on a disc, decorative: the constellation's colour through [data-con], else ink.
    const marks = (el: Element) => [...el.querySelectorAll("svg[viewBox='64 64 384 384']")].map((svg) => {
      expect(svg.getAttribute("aria-hidden")).toBe("true");
      expect([...svg.querySelectorAll("polygon")].map((p) => p.getAttribute("class"))).toEqual(Array(3).fill("fill-sb-paper"));
      const con = svg.getAttribute("data-con");
      expect(svg.querySelector("circle")!.getAttribute("class")).toBe(con ? "fill-(--con)" : "fill-sb-ink");
      return con ?? "club";
    });
    renderWithQueries(<MailPanel />, seed());
    const picker = screen.getByRole("combobox", { name: "Club address" });
    expect(marks(picker)).toEqual([]);
    expect(selectOptions(picker).map((o) => [o.textContent, marks(o)])).toEqual([["All addresses", []], ["info@", ["club"]], ["support@", ["club"]], ["hello@", ["club"]], ["northbrooklyn@", ["nb"]]]);
    fake.results = [overview()];
    chooseValue(picker, NB);
    await waitFor(() => expect(marks(screen.getByRole("combobox", { name: "Club address" }))).toEqual(["nb"]));

    const article = await openB(thread([detail("b", { club: NB, replyFrom: NB })]));
    expect(marks(within(article).getByText(NB, { selector: "p > span > span" }).closest("p")!)).toEqual(["nb"]);
    expect(marks(within(article).getByText(`from`, { exact: false, selector: "label > span" }))).toEqual(["nb"]);

    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    const dialog = await screen.findByRole("dialog", { name: "New message" });
    const from = within(dialog).getByRole("combobox", { name: "From" });
    expect(marks(from)).toEqual(["club"]);
    expect(selectOptions(from).map((o) => marks(o)[0])).toEqual(["club", "club", "club", "nb"]);
    chooseValue(from, NB);
    await waitFor(() => expect(marks(within(dialog).getByRole("combobox", { name: "From" }))).toEqual(["nb"]));
  });

  it("composes From the club address chosen, EMAIL_FROM's first by default, and keeps the choice with a kept draft (TWCN-25)", async () => {
    const NB = "northbrooklyn@thewomenscollective.club";
    confirm.mockResolvedValueOnce(false);
    renderWithQueries(<MailPanel />, seed());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    let dialog = await screen.findByRole("dialog", { name: "New message" });
    const from = within(dialog).getByRole("combobox", { name: "From" });
    expect(from.textContent).toContain("info@thewomenscollective.club");
    expect(selectOptions(from).map((o) => o.textContent)).toEqual(CLUB);
    expect(within(dialog).getByText("It goes out as “The Women's Collective”.")).toBeTruthy();
    chooseValue(from, NB);
    expect(await within(dialog).findByText("It goes out as “The Women's Collective — North Brooklyn”.")).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("To"), { target: { value: "lena@example.test" } });
    // Keep draft: the From comes back with the words.
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Compose" }));
    dialog = await screen.findByRole("dialog", { name: "New message" });
    expect(within(dialog).getByRole("combobox", { name: "From" }).textContent).toContain(NB);
    fireEvent.change(within(dialog).getByLabelText("Subject"), { target: { value: "Spring salon" } });
    fireEvent.change(within(dialog).getByLabelText("Message"), { target: { value: "Join us?" } });
    fake.results = [{ sent: true, copied: true }, overview()];
    fireEvent.click(within(dialog).getByRole("button", { name: "Send" }));
    expect(await within(dialog).findByText("Sent. It’s in Gmail’s Sent too.")).toBeTruthy();
    expect(calls("composeMailFn")).toEqual([["composeMailFn", { from: NB, to: "lena@example.test", subject: "Spring salon", text: "Join us?" }]]);
  });

  it("sizes the panes with two named splitters the keyboard moves", async () => {
    // jsdom lays nothing out: the panes share a 1200px row, as at 1440px beside the sidebar.
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, right: 1200, bottom: 700, width: 1200, height: 700, toJSON: () => ({}) });
    onTestFinished(() => rect.mockRestore());
    renderWithQueries(<MailPanel />, seed());
    // The group measures itself once it is in the page, then names each handle's range.
    await waitFor(() => expect(screen.getByRole("separator", { name: "Resize the list" }).getAttribute("aria-valuenow")).not.toBeNull());
    const boxes = screen.getByRole("separator", { name: "Resize mailboxes" });
    const list = screen.getByRole("separator", { name: "Resize the list" });
    expect(boxes.getAttribute("aria-orientation")).toBe("vertical");
    expect(list.getAttribute("aria-valuemin")).not.toBeNull();
    expect(list.getAttribute("aria-valuemax")).not.toBeNull();
    const before = Number(list.getAttribute("aria-valuenow"));
    list.focus();
    fireEvent.keyDown(list, { key: "ArrowRight" });
    fireEvent.keyUp(list, { key: "ArrowRight" });
    expect(Number(list.getAttribute("aria-valuenow"))).toBeGreaterThan(before);
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    fireEvent.keyDown(list, { key: "ArrowLeft" });
    fireEvent.keyUp(list, { key: "ArrowLeft" });
    expect(Number(list.getAttribute("aria-valuenow"))).toBeLessThan(before);
    // The sizes are kept for the next visit.
    expect(Object.keys(localStorage).some((k) => k.includes("twc-admin-mail"))).toBe(true);
  });

  it("below lg: the list, then the conversation with Back, and the mailboxes in a drawer", async () => {
    phone();
    renderWithQueries(<MailPanel />, seed());
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.queryByText("No message selected")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Mailboxes" })).toBeNull();
    fake.results = [thread()];
    fireEvent.click(screen.getByRole("button", { name: /Rosa Diaz/ }));
    await screen.findByRole("article", { name: "About b" });
    expect(screen.queryByRole("list", { name: "Conversations in Inbox" })).toBeNull();
    const back = screen.getByRole("button", { name: "Back to Inbox" });
    expect(document.activeElement).toBe(back);
    fireEvent.click(back);
    expect(screen.queryByRole("article")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Rosa Diaz/ })));
    // The first screen is the list: only the sync line above it; the account and Disconnect are in the drawer.
    expect(screen.getByText(/In step with Gmail/)).toBeTruthy();
    expect(screen.queryByText(ACCOUNT)).toBeNull();
    expect(screen.queryByRole("button", { name: "Disconnect Gmail" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mailboxes" }));
    const drawer = await screen.findByRole("dialog", { name: "Mailboxes" });
    expect(within(drawer).getByRole("button", { name: "Compose" })).toBeTruthy();
    expect(within(drawer).getByText(ACCOUNT)).toBeTruthy();
    expect(within(drawer).getByText("Only mail to or from the club’s addresses shows here.")).toBeTruthy();
    expect(within(drawer).getByRole("button", { name: "Disconnect Gmail" })).toBeTruthy();
    fake.results = [overview([summary("s", { sent: true, inbox: false, to: "Lena Ortiz <lena@x.test>" })])];
    fireEvent.click(within(within(drawer).getByRole("navigation", { name: "Mailboxes" })).getByRole("button", { name: "Sent" }));
    expect(await screen.findByRole("heading", { level: 2, name: "Sent" })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Mailboxes" })).toBeNull());
    expect(fake.calls.at(-1)).toEqual(["mailOverviewFn", { view: "sent", threads: true }]);
  });

  it("from lg to xl: the list and the conversation take turns in a pane sized to the screen, the mailboxes in the drawer", async () => {
    phone("80rem");
    renderWithQueries(<MailPanel />, seed());
    expect(screen.queryByRole("separator")).toBeNull();
    expect(screen.getByText(ACCOUNT)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Disconnect Gmail" })).toBeTruthy();
    const pane = screen.getByRole("list", { name: "Conversations in Inbox" }).closest("[class*='--mail-top']")!;
    expect(pane).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mailboxes" })).toBeTruthy();
    fake.results = [thread()];
    fireEvent.click(screen.getByRole("button", { name: /Rosa Diaz/ }));
    await screen.findByRole("article", { name: "About b" });
    expect(screen.queryByRole("list", { name: "Conversations in Inbox" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Back to Inbox" }));
  });

  it("reads names from the raw headers, and says a forward's attachments", () => {
    expect(person("\"Lee, Maya\" <maya@x.test>")).toEqual({ name: "Lee, Maya", address: "maya@x.test" });
    expect(person("maya@x.test")).toEqual({ name: "maya@x.test", address: "maya@x.test" });
    expect(namesLine("A <a@x.test>, \"B, C\" <b@x.test>, d@x.test")).toBe("A and 2 others");
    expect(forwardWords({ sent: true, copied: true, attachments: 1 })).toBe("Its 1 attachment went with it. Sent. It’s in Gmail’s Sent too.");
    expect(forwardWords({ sent: true, copied: false, attachments: 0 })).toMatch(/^Sent, but the copy/);
  });
});

describe("Reply by email on the Inbox", () => {
  it("is not there while admin Mail is off", () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts(false)]]);
    expect(screen.queryByText("Reply by email")).toBeNull();
  });

  it("sends only her message's id and the words, then shows who replied", async () => {
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [inboxMessage]], [["admin", "counts"], counts(true)]]);
    const row = screen.getByRole("article", { name: "Rosa Diaz" });
    const box = within(row).getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    expect(box.value).toBe("Hi Rosa,\n\n");
    fireEvent.change(box, { target: { value: "Hi Rosa,\n\nYes, let’s talk." } });
    expect(guard).toHaveBeenLastCalledWith(true, "your reply");
    fake.results = [{ sent: true, copied: true }, [{ ...inboxMessage, replied_at: "2026-12-08T12:00:00.000Z", replied_by: "Nat" }]];
    fireEvent.click(within(row).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(within(screen.getByRole("article", { name: "Rosa Diaz" })).getByText(/Replied .* by Nat/)).toBeTruthy());
    expect(fake.calls[0]).toEqual(["replyToInboxFn", { id: "m1", text: "Hi Rosa,\n\nYes, let’s talk." }]);
  });

  it("keeps an unsent reply while its message is archived, searched away or in the other view", async () => {
    const message = { ...inboxMessage, id: "m-kept" };
    const seeded = () => renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [message]], [["admin", "counts"], counts(true)]]);
    const box = () => within(screen.getByRole("article", { name: "Rosa Diaz" })).getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    seeded();
    fireEvent.change(box(), { target: { value: "Hi Rosa,\n\nHalf a thought" } });
    fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Rosa Diaz" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^Needs attention/ }));
    await waitFor(() => expect(box().value).toBe("Hi Rosa,\n\nHalf a thought"));
    fireEvent.change(box(), { target: { value: greeting("Rosa Diaz") } });
  });

  it("a row brought back while its reply is still going can't send it again, and empties once it has gone", async () => {
    const message = { ...inboxMessage, id: "m-going" };
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [message]], [["admin", "counts"], counts(true)]]);
    const row = () => within(screen.getByRole("article", { name: "Rosa Diaz" }));
    const box = () => row().getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    let answered!: (value: unknown) => void;
    fake.results = [new Promise((done) => { answered = done; }), [message]];
    fireEvent.change(box(), { target: { value: "Hi Rosa,\n\nSee you there" } });
    fireEvent.click(row().getByRole("button", { name: "Send reply" }));
    fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Rosa Diaz" })).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: /^Needs attention/ }));
    await waitFor(() => expect(box().value).toContain("See you there"));
    expect(box().readOnly).toBe(true);
    fireEvent.submit(box().closest("form")!);
    answered({ sent: true, copied: true });
    await waitFor(() => expect(box().value).toBe(greeting("Rosa Diaz")));
    expect(fake.calls.filter(([name]) => name === "replyToInboxFn")).toHaveLength(1);
  });

  it("a reply that fails while its row is away says so when the row is back, with her words", async () => {
    const message = { ...inboxMessage, id: "m-failed" };
    renderWithQueries(<InboxPanel />, [[["admin", "inbox"], [message]], [["admin", "counts"], counts(true)]]);
    const row = () => within(screen.getByRole("article", { name: "Rosa Diaz" }));
    const box = () => row().getByLabelText("Your reply to rosa@x.test") as HTMLTextAreaElement;
    let fail!: (why: Error) => void;
    const refused = new Promise((_, no) => { fail = no; });
    refused.catch(() => undefined); // it may fail before the slow server hands it over
    fake.results = [refused];
    fireEvent.change(box(), { target: { value: "Hi Rosa,\n\nNever sent" } });
    fireEvent.click(row().getByRole("button", { name: "Send reply" }));
    fireEvent.click(screen.getByRole("button", { name: /^Archived/ }));
    await waitFor(() => expect(screen.queryByRole("article", { name: "Rosa Diaz" })).toBeNull());
    fail(new Error("Gmail is down"));
    fireEvent.click(screen.getByRole("button", { name: /^Needs attention/ }));
    await waitFor(() => expect(row().getByRole("alert")).toBeTruthy());
    expect(box().value).toContain("Never sent");
    expect(box().readOnly).toBe(false);
    fireEvent.change(box(), { target: { value: greeting("Rosa Diaz") } });
  });

  it("greets a plain first name, and says a reply's outcome", () => {
    expect(greeting("Rosa Diaz")).toBe("Hi Rosa,\n\n");
    expect(greeting("http://spam.test")).toBe("Hi,\n\n");
    expect(sentWords({ sent: true, copied: true })).toBe("Sent. It’s in Gmail’s Sent too.");
    expect(sentWords({ sent: true, copied: false })).toMatch(/Don’t send it again/);
  });
});
