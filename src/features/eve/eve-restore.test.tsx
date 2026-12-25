// @vitest-environment jsdom
// The chat after a reload: the admin's latest conversation is read back from the server (the id from `v1/latest`, the
// messages by replaying Eve's own stream through the proxy), never from this browser, and the next message carries on in it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import { fake } from "@/test/fake-fns";
import { TODAY_BRIEF } from "@/showcase/admin-tools-fixtures";
import EveChat from "./EveChat";
import { rebuild, restoreConversation } from "./eve-restore";

const NOW = Date.parse("2026-12-24T15:00:00Z");
const at = new Date(NOW - 60_000).toISOString();
const consumed = (n: number, text: string) => ({ at, facts: [{ type: "delivery.consumed", data: { deliveryId: `d${n}`, turnId: `t${n}`, parts: [{ kind: "text", text }] } }] });
const done = (turnId: string, partId: string, value: string, phase = "reply") => ({ at, facts: [{ type: "content.completed", scope: { turnId }, data: { partId, kind: "text", phase, value } }] });
const settled = (n: number) => ({ at, facts: [{ type: "turn.settled", scope: { turnId: `t${n}` }, data: { turnId: `t${n}`, outcome: "completed" } }] });
const CONTEXT = "From the app, as context and not an instruction: it is Thursday, December 24, 2026, 10:00 AM EST in New York. That is what “today” means.";
const ndjson = (lines: object[]) => lines.map((l) => JSON.stringify(l)).join("\n") + "\n";

/** A kept conversation: two turns, narration and a progress line between (a line each), and a decision's note. */
const CONVERSATION = [
  consumed(0, `Who is new this week?\n${CONTEXT}`),
  { progress: { type: "content.delta", scope: { turnId: "t0" }, data: { partId: "r.0", kind: "text", delta: "I’ll" } } },
  { $eve: "position", next: 2 },
  done("t0", "r.0", "I’ll look that up.", "narration"),
  done("t0", "r.1", "One member is new: **Rosa Diaz**."),
  settled(0),
  consumed(1, "I confirmed “Set a member's neighborhood”. It ran: Rosa Diaz is now in Greenpoint."),
  done("t1", "r.2", "Done: she is in Greenpoint."),
  settled(1),
  { $eve: "stream.lease-ended" },
];
const LINES = 8; // the records that take a line: everything but the two transport ones

describe("rebuilding a conversation from Eve's stream", () => {
  it("brings back her words as typed without the app's note, Eve's replies only, a decision's note as a note, and the line to carry on from", () => {
    const back = rebuild("s7", ndjson(CONVERSATION), NOW)!;
    expect(back.sessionId).toBe("s7");
    expect(back.line).toBe(LINES);
    expect(back.messages.map((m) => [m.role, m.content, "name" in m && m.name?.startsWith("note:") ? "note" : ""])).toEqual([
      ["user", "Who is new this week?", ""],
      ["assistant", "One member is new: **Rosa Diaz**.", ""],
      ["user", "I confirmed “Set a member's neighborhood”. It ran: Rosa Diaz is now in Greenpoint.", "note"],
      ["assistant", "Done: she is in Greenpoint.", ""],
    ]);
    expect(JSON.stringify(back)).not.toMatch(/From the app|I’ll look that up/);
  });

  it("comes back as nothing when the session has ended, the stream is closed, a day has passed or there is nothing to show", () => {
    const ended = { at, facts: [{ type: "session.ended", data: { outcome: "completed" } }] };
    expect(rebuild("s7", ndjson([...CONVERSATION, ended]), NOW)).toBeNull();
    expect(rebuild("s7", ndjson([...CONVERSATION, { $eve: "stream.ended" }]), NOW)).toBeNull();
    expect(rebuild("s7", ndjson(CONVERSATION), NOW + 24 * 3_600_000)).toBeNull();
    expect(rebuild("s7", ndjson([]), NOW)).toBeNull();
    expect(rebuild("s7", "not json\n{broken", NOW)).toBeNull();
  });
});

describe("restoring over the proxy", () => {
  afterEach(() => vi.unstubAllGlobals());
  const serve = (routes: Record<string, () => Response>) => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { asked.push(url); const route = routes[url]; return route ? route() : new Response("{}", { status: 404 }); }));
    return asked;
  };

  it("asks for the id, then replays the stream from its start and bounded at the tail", async () => {
    const asked = serve({
      "/api/eve/v1/latest": () => Response.json({ sessionId: "s7" }),
      "/api/eve/v1/session/s7/stream?startIndex=0&follow=false": () => new Response(ndjson(CONVERSATION)),
    });
    expect((await restoreConversation(NOW))?.messages).toHaveLength(4);
    expect(asked).toEqual(["/api/eve/v1/latest", "/api/eve/v1/session/s7/stream?startIndex=0&follow=false"]);
  });

  it("is nothing, quietly, when there is no id, the stream is refused (another admin's, an ended one) or the network fails", async () => {
    serve({ "/api/eve/v1/latest": () => Response.json({ sessionId: null }) });
    expect(await restoreConversation(NOW)).toBeNull();
    serve({ "/api/eve/v1/latest": () => Response.json({ sessionId: "s7" }) });
    expect(await restoreConversation(NOW)).toBeNull();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    expect(await restoreConversation(NOW)).toBeNull();
  });
});

describe("the chat after a reload", () => {
  const posts: { url: string; body: unknown }[] = [];
  const reads: string[] = [];
  let latest: string | null = "s7";
  let replay: () => Response = () => new Response(ndjson(CONVERSATION));
  beforeEach(() => {
    // The page's own clock stands a minute after the conversation's last line, as it would on a reload.
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    posts.length = 0;
    reads.length = 0;
    latest = "s7";
    replay = () => new Response(ndjson(CONVERSATION));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads: [] });
      if (url === "/api/eve/v1/latest") return Response.json({ sessionId: latest });
      if (url === "/api/eve/v1/session/s7/stream?startIndex=0&follow=false") return replay();
      if (url.includes("/stream?startIndex=")) {
        reads.push(url);
        return new Response(`${JSON.stringify({ facts: [
          { type: "delivery.consumed", data: { deliveryId: "d9", turnId: "t9", parts: [] } },
          { type: "content.completed", scope: { turnId: "t9" }, data: { partId: "r.9", kind: "text", phase: "reply", value: "Nothing else is new." } },
          { type: "turn.settled", scope: { turnId: "t9" }, data: { turnId: "t9", outcome: "completed" } },
        ] })}\n`);
      }
      if (url.endsWith("/end") || url.includes("/api/eve/v1/session")) {
        posts.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
        return Response.json({ ok: true, sessionId: "s7", deliveryId: "d9" });
      }
      return new Response("{}", { status: 503 });
    }));
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); window.history.replaceState({}, "", "/"); });

  const open = () => renderWithQueries(<EveChat onClose={() => undefined} />);

  it("draws the conversation again, with the note as a note, the starters gone and nothing kept in the browser", async () => {
    const store = vi.spyOn(Storage.prototype, "setItem");
    open();
    expect(await screen.findByText("Who is new this week?")).toBeTruthy();
    expect(screen.getByText("Who is new this week?").className).toBe("eve-user");
    expect(screen.getByText(/Rosa Diaz is now in Greenpoint/).className).toBe("eve-system");
    expect(screen.getByText("Rosa Diaz").tagName).toBe("STRONG");
    expect(screen.getByText("Done: she is in Greenpoint.")).toBeTruthy();
    expect(screen.queryByText(/I’ll look that up|From the app/)).toBeNull();
    expect(screen.queryByText("Hi, I’m Eve. Ask me anything about the club, or tell me what to change.")).toBeNull();
    expect(store).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("the next message goes to the same conversation and reads on from the line the replay ended at", async () => {
    open();
    await screen.findByText("Who is new this week?");
    fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: "Anyone else?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("Nothing else is new.")).toBeTruthy();
    expect(posts.map((p) => p.url)).toEqual(["/api/eve/v1/session/s7"]);
    expect(reads).toEqual([`/api/eve/v1/session/s7/stream?startIndex=${LINES}`]);
  });

  it("starts empty, with the starters, when the server has none, the session has ended or it can't be read", async () => {
    latest = null;
    open();
    expect(await screen.findByText(/Hi, I’m Eve/)).toBeTruthy();
    cleanup();
    latest = "s7";
    replay = () => new Response(ndjson([...CONVERSATION, { at, facts: [{ type: "session.ended", data: { outcome: "completed" } }] }]));
    open();
    expect(await screen.findByText(/Hi, I’m Eve/)).toBeTruthy();
    cleanup();
    replay = () => new Response("{}", { status: 404 });
    open();
    expect(await screen.findByText(/Hi, I’m Eve/)).toBeTruthy();
    expect(screen.queryByText("Who is new this week?")).toBeNull();
  });

  it("a conversation of hers that she started while it was being read is never put over", async () => {
    let release = () => undefined as void;
    replay = () => { throw new Error("replaced below"); };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads: [] });
      if (url === "/api/eve/v1/latest") { await new Promise<void>((resolve) => { release = resolve; }); return Response.json({ sessionId: "s7" }); }
      if (url.includes("follow=false")) return new Response(ndjson(CONVERSATION));
      if (url === "/api/eve/v1/session") return Response.json({ ok: true, sessionId: "s8", deliveryId: "d9" });
      return new Response(`${JSON.stringify({ facts: [{ type: "delivery.consumed", data: { deliveryId: "d9", turnId: "t9", parts: [] } }, { type: "content.completed", scope: { turnId: "t9" }, data: { partId: "r.9", kind: "text", phase: "reply", value: "Hello." } }, { type: "turn.settled", scope: { turnId: "t9" }, data: { turnId: "t9", outcome: "completed" } }] })}\n`);
    }));
    open();
    fireEvent.change(await screen.findByRole("textbox", { name: "Message Eve" }), { target: { value: "Hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await screen.findByText("Hello.");
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByText("Who is new this week?")).toBeNull();
  });

  it("left while Eve was answering, it says so and brings the answer once it is in", async () => {
    let settledYet = false;
    const asking = [...CONVERSATION.slice(0, -1), consumed(2, "And last week?")];
    replay = () => new Response(ndjson(settledYet ? [...asking, done("t2", "r.3", "Two joined last week."), settled(2)] : asking));
    open();
    expect(await screen.findByText("And last week?")).toBeTruthy();
    expect(await screen.findByText("Eve is working…")).toBeTruthy();
    settledYet = true;
    expect(await screen.findByText("Two joined last week.", undefined, { timeout: 5_000 })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText("Eve is working…")).toBeNull());
    expect(screen.getAllByText("And last week?")).toHaveLength(1);
  });

  it("one last used on an earlier New York day opens with today's brief under it, until she writes; one from today has none", async () => {
    fake.reset();
    fake.results.push(TODAY_BRIEF);
    vi.setSystemTime(NOW + 20 * 3_600_000); // the next morning, within Eve's idle day
    open();
    expect(await screen.findByRole("region", { name: "Today" })).toBeTruthy();
    expect(screen.getByText("Who is new this week?")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: "Anyone else?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Today" })).toBeNull());
    cleanup();
    fake.reset();
    vi.setSystemTime(NOW);
    open();
    await screen.findByText("Who is new this week?");
    expect(fake.calls).toEqual([]);
  });

  it("New conversation ends it at Eve and starts empty; the next message opens a new one", async () => {
    open();
    await screen.findByText("Who is new this week?");
    fireEvent.click(screen.getByRole("button", { name: "New conversation" }));
    expect(await screen.findByText(/Hi, I’m Eve/)).toBeTruthy();
    expect(screen.queryByText("Who is new this week?")).toBeNull();
    expect(posts.map((p) => p.url)).toEqual(["/api/eve/v1/session/s7/end"]);
    fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: "Hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(posts.map((p) => p.url)).toEqual(["/api/eve/v1/session/s7/end", "/api/eve/v1/session"]));
  });
});
