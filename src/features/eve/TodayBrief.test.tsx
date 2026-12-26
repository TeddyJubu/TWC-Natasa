// @vitest-environment jsdom
// The "Today" brief in Eve's empty chat: it draws what the server gave, its buttons only send an ordinary message, and it
// never blocks the message field. Every name and address here is made up.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderWithQueries } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { TODAY_BRIEF, TODAY_CAL_DOWN, TODAY_QUIET } from "@/showcase/admin-tools-fixtures";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat, { ChatView } from "./EveChat";
import { setSiteNavigator } from "./site-nav";
import { TodayBrief } from "./TodayBrief";
import { askEve, type TodayBrief as Brief } from "./today";

beforeEach(() => fake.reset());
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the brief as drawn", () => {
  it("says it is looking while it loads, and says so quietly when it can't be read, with a way to try again", async () => {
    const { rerender } = renderWithQueries(<TodayBrief view={{ state: "loading" }} onAsk={() => {}} />);
    // The loading line shows itself after a short delay, so a quick read never flickers.
    expect(await screen.findByText("Looking at today…")).toBeTruthy();
    const retry = vi.fn();
    rerender(<TodayBrief view={{ state: "failed" }} onAsk={() => {}} onRetry={retry} />);
    expect(screen.getByText(/couldn’t be loaded just now/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("says a quiet day in one warm line", () => {
    renderWithQueries(<TodayBrief view={{ state: "ready", brief: TODAY_QUIET }} onAsk={() => {}} />);
    expect(screen.getByText(/^A quiet day/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Today" })).toBeNull();
  });

  it("lists what waits, what is coming and what went wrong, each item linked to its page", () => {
    renderWithQueries(<TodayBrief view={{ state: "ready", brief: TODAY_BRIEF }} onAsk={() => {}} />);
    const region = screen.getByRole("region", { name: "Today" });
    expect(within(region).getAllByRole("heading").map((h) => h.textContent?.replace(/\s+\d+$/, ""))).toEqual(["Waiting on you", "Coming up", "Went wrong"]);
    const rows = within(region).getAllByRole("listitem");
    // Oldest first, as the server ordered them.
    expect(rows.slice(0, 5).map((r) => r.textContent)).toEqual([
      expect.stringContaining("Priya Anand"), expect.stringContaining("Lena Marsh"), expect.stringContaining("Dana Whitfield"),
      expect.stringContaining("Mei Okafor"), expect.stringContaining("Sofia Reyes"),
    ]);
    const open = within(rows[0]!).getByRole("link", { name: /Open/ });
    expect(open.getAttribute("href")).toBe("/admin/applications");
    expect(within(region).getByRole("link", { name: "Thursday supper" }).getAttribute("href")).toBe("/admin/events/evt-1");
    expect(within(region).getByText(/Tomorrow, 6:30 PM · 18 going/)).toBeTruthy();
    expect(within(region).getByText(/No RSVPs yet/)).toBeTruthy();
    expect(within(region).getByText(/RSVPs elsewhere/)).toBeTruthy();
    expect(within(region).getByRole("link", { name: /2 emails couldn’t be delivered/ }).getAttribute("href")).toBe("/admin/activity?q=gave%20up%20sending");
  });

  it("shows the five and a link to the rest, and says plainly when one source couldn't be read", () => {
    renderWithQueries(<TodayBrief view={{ state: "ready", brief: TODAY_CAL_DOWN }} onAsk={() => {}} />);
    expect(screen.getByRole("link", { name: /See 3 more/ }).getAttribute("href")).toBe("/admin");
    expect(screen.getAllByRole("button", { name: /for / })).toHaveLength(5);
    expect(screen.getByText("Events couldn’t be read just now.")).toBeTruthy();
    // Nothing went wrong, so that part is left out; the others stand.
    expect(screen.queryByRole("heading", { name: /Went wrong/ })).toBeNull();
    expect(screen.getByText("Priya Anand")).toBeTruthy();
  });

  it("each button sends one ordinary message naming the person and the record, and does nothing else", () => {
    const sent: string[] = [];
    const fetched = vi.fn();
    vi.stubGlobal("fetch", fetched);
    renderWithQueries(<TodayBrief view={{ state: "ready", brief: TODAY_BRIEF }} onAsk={(m) => sent.push(m)} />);
    fireEvent.click(screen.getByRole("button", { name: "Prepare approval for Priya Anand" }));
    fireEvent.click(screen.getByRole("button", { name: "Draft reply for Lena Marsh" }));
    expect(sent).toEqual([
      "Show me Priya Anand’s application (id app-0001) and prepare the approval.",
      "Draft a reply to Lena Marsh’s contact message (id msg-0002) for me to check.",
    ]);
    expect(fetched).not.toHaveBeenCalled();
  });

  it("its links move with the app's router, so the chat stays open", () => {
    const gone: string[] = [];
    const drop = setSiteNavigator((path) => gone.push(path));
    renderWithQueries(<TodayBrief view={{ state: "ready", brief: TODAY_BRIEF }} onAsk={() => {}} />);
    fireEvent.click(screen.getByRole("link", { name: "Thursday supper" }));
    fireEvent.click(screen.getByRole("link", { name: /See 3 more/ }));
    drop();
    expect(gone).toEqual(["/admin/events/evt-1", "/admin"]);
  });

  it("two people with one name get two different messages", () => {
    const [first] = TODAY_BRIEF.waiting.items;
    expect(askEve(first!)).not.toBe(askEve({ ...first!, id: "app-0099" }));
  });

  it("holds none of what the server must never send", () => {
    const text = JSON.stringify(TODAY_BRIEF);
    expect(text).not.toMatch(/@|\+\d|https?:\/\/|token|phone|address/i);
  });
});

const quiet: Brief = TODAY_QUIET;
const chat = (brief: Parameters<typeof ChatView>[0]["brief"]) => (
  <ChatView messages={[]} isRunning={false} proposals={[]} busyId={null} notice={null} undos={[]} draft="" setDraft={() => {}} onSend={() => {}} onStop={() => {}} onClose={() => {}} onDecide={() => {}} onUndo={() => {}} brief={brief} />
);

describe("the brief in the empty chat", () => {
  it("sits under the greeting with the message field in view, in every state", () => {
    for (const view of [{ state: "loading" }, { state: "failed" }, { state: "ready", brief: TODAY_BRIEF }, { state: "ready", brief: quiet }] as const) {
      const { unmount } = renderWithQueries(chat(view));
      expect(screen.getByRole("textbox", { name: "Message Eve" })).toBeTruthy();
      expect((screen.getByRole("button", { name: "Send message" }) as HTMLButtonElement).disabled).toBe(true);
      unmount();
    }
  });

  it("is left out when there is none to draw, and no starter repeats it", () => {
    renderWithQueries(chat(undefined));
    expect(screen.queryByRole("region", { name: "Today" })).toBeNull();
    expect(screen.queryByText(/What’s waiting on me today/)).toBeNull();
  });
});

/** Eve's routes as the server answers them: no proposals, and the chat's own post is captured. */
function serve() {
  const sent: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: [], undos: [], downloads: [] });
    if (url === "/api/eve/v1/latest") return Response.json({ sessionId: null });
    sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response("{}", { status: 503 });
  }));
  return sent;
}

describe("the brief in the open chat", () => {
  it("is read when the chat opens, without asking the model, and its button sends an ordinary message", async () => {
    const sent = serve();
    fake.results.push(TODAY_BRIEF);
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Prepare approval for Priya Anand" }));
    await waitFor(() => expect(sent.find((s) => s.url.startsWith("/api/eve/"))?.body).toMatchObject({ message: "Show me Priya Anand’s application (id app-0001) and prepare the approval." }));
    // The brief was one plain read; nothing was prepared or decided from it.
    expect(fake.calls).toEqual([["todayBriefFn"]]);
    expect(sent.filter((s) => s.url === "/api/eve-proposals")).toEqual([]);
  });

  it("a failed read is quiet, leaves the message field usable, and Try again reads it again", async () => {
    serve();
    fake.results.push(new Error("down"), new Error("down"), TODAY_BRIEF);
    renderWithQueries(<EveChat onClose={() => {}} />);
    await screen.findByText(/couldn’t be loaded just now/);
    expect((screen.getByRole("textbox", { name: "Message Eve" }) as HTMLTextAreaElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("region", { name: "Today" });
  });

  it("is read again when the chat is opened again, never on a timer", async () => {
    serve();
    fake.results.push(TODAY_BRIEF, TODAY_QUIET);
    const { queryClient, rerender } = renderWithQueries(<EveChat open onClose={() => {}} />);
    await screen.findByRole("region", { name: "Today" });
    const wrap = (open: boolean) => <QueryClientProvider client={queryClient}><EveChat open={open} onClose={() => {}} /></QueryClientProvider>;
    rerender(wrap(false));
    rerender(wrap(true));
    await screen.findByText(/^A quiet day/);
    expect(fake.calls).toEqual([["todayBriefFn"], ["todayBriefFn"]]);
  });
});
