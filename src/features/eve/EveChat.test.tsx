// @vitest-environment jsdom
// Undo after a confirmed change stays offered while the admin goes on talking to Eve (TWCN-20): it is kept apart from
// the passing notice, which her next message clears. A decision keeps keyboard focus in the panel and says what it did
// (TWCN-21).
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { renderWithQueries } from "@/test/dom";
import { holdUnsavedWork } from "@/app/layout/unsaved-work";
vi.mock("./fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
import EveChat from "./EveChat";
import { MAX_MESSAGE_BYTES, MESSAGE_TOO_LONG } from "./limits";

const PROPOSAL = {
  id: "p1", label: "Set a member's neighborhood", area: "people", notifies: false, destructive: false, expiresAt: "2099-01-01T00:00:00.000Z",
  target: "Member: Rosa", rows: [{ label: "Neighborhood", before: "None", after: "Greenpoint" }], emails: "", notes: [], seen: "s1",
};

const UNDO = { id: "p1", label: PROPOSAL.label, text: "Done: Set a member's neighborhood. Member: Rosa; Neighborhood: None → Greenpoint." };

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState({}, "", "/"); });

describe("Eve's Undo", () => {
  it("stays after her next message, and prepares the undo when clicked", async () => {
    let waiting = [PROPOSAL];
    let undos: unknown[] = [];
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: waiting, undos });
      if (url === "/api/eve-proposals") {
        const body = JSON.parse(String(init?.body)) as { decision: string };
        posts.push(body);
        undos = body.decision === "confirm" ? [UNDO] : [];
        if (body.decision === "confirm") { waiting = []; return Response.json({ ok: true, label: PROPOSAL.label, undo: true }); }
        return Response.json({ ok: true, label: PROPOSAL.label, proposalId: "p2" });
      }
      return new Response("{}", { status: 503 });
    }));
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    const undo = await screen.findByRole("button", { name: `Undo: ${PROPOSAL.label}` });
    fireEvent.change(screen.getByRole("textbox", { name: "Message Eve" }), { target: { value: "Show me Rosa" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(screen.queryByText(/^Done:|Greenpoint/)).toBeTruthy());
    expect(screen.getByRole("button", { name: `Undo: ${PROPOSAL.label}` })).toBe(undo);
    fireEvent.click(undo);
    await waitFor(() => expect(posts).toContainEqual({ id: "p1", decision: "undo" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: `Undo: ${PROPOSAL.label}` })).toBeNull());
  });
});

/** Eve's proposals route and her chat route, answering as the server would; returns what the chat sent. */
function serve(decided: Record<string, unknown>, after: unknown[] = [], first: unknown[] = [PROPOSAL], undone: unknown[] = []) {
  let waiting: unknown[] = first;
  let undos = undone;
  const sent: { url: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: waiting, undos });
    // The chat asks which conversation the server kept for her on opening (eve-restore.ts): none here.
    if (url === "/api/eve/v1/latest") return Response.json({ sessionId: null });
    sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
    if (url === "/api/eve-proposals") { waiting = after; undos = decided.undo ? [...undos, UNDO] : undos; return Response.json(decided); }
    return new Response("{}", { status: 503 });
  }));
  return sent;
}

describe("after a decision", () => {
  it("focus lands on the line that says what was done, naming what and how, said once (ADM-5, ADM-10)", async () => {
    serve({ ok: true, label: PROPOSAL.label, undo: true });
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    const said = "Done: Set a member's neighborhood. Member: Rosa; Neighborhood: None → Greenpoint.";
    await waitFor(() => expect(document.activeElement?.textContent).toBe(said));
    expect(screen.getAllByText(/^Done:/)).toHaveLength(1);
    expect(document.activeElement?.closest(".eve-log")).toBeTruthy();
  });

  it("a cancel puts focus on its outcome line, and Undo on the card it prepared (ADM-5)", async () => {
    serve({ ok: false, label: PROPOSAL.label });
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(`Cancelled: ${PROPOSAL.label}.`));
    cleanup();

    const back = { ...PROPOSAL, id: "p2", rows: [{ label: "Neighborhood", before: "Greenpoint", after: "None" }] };
    let decided: Record<string, unknown> = { ok: true, label: PROPOSAL.label, undo: true };
    let waiting: unknown[] = [PROPOSAL];
    let undos: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: waiting, undos });
      if (url === "/api/eve-proposals") {
        const body = JSON.parse(String(init?.body)) as { decision: string };
        undos = body.decision === "confirm" ? [UNDO] : [];
        if (body.decision === "confirm") { waiting = []; return Response.json(decided); }
        waiting = [back]; decided = {};
        return Response.json({ ok: true, label: PROPOSAL.label, proposalId: "p2" });
      }
      return new Response("{}", { status: 503 });
    }));
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    fireEvent.click(await screen.findByRole("button", { name: `Undo: ${PROPOSAL.label}` }));
    await waitFor(() => expect(document.activeElement?.getAttribute("data-focus")).toBe("card-p2"));
  });

  it("tells Eve in a note of its own, not as the admin's message, naming the proposal for the proxy (ADM-9)", async () => {
    const note = "I confirmed “Set a member's neighborhood”. It succeeded.";
    const sent = serve({ ok: true, label: PROPOSAL.label, note });
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(sent.find((s) => s.url.startsWith("/api/eve/"))?.body).toEqual({ message: note, note: "p1" }));
    const line = await screen.findByText(note);
    expect(line.className).toBe("eve-system");
    expect(document.querySelector(".eve-user")).toBeNull();
  });
});

describe("what the server still lets her undo", () => {
  it("is there when the chat opens, the newest three in view and the rest folded away", async () => {
    const undos = ["One", "Two", "Three", "Four", "Five"].map((text, i) => ({ id: `u${i}`, label: text, text: `Done: ${text}.` }));
    serve({}, [], [], undos);
    renderWithQueries(<EveChat onClose={() => {}} />);
    await screen.findByText("Done: Five.");
    const folded = screen.getByText("2 earlier changes you can undo").closest("details")!;
    expect(["One", "Two", "Three", "Four", "Five"].map((name) => folded.contains(screen.getByText(`Done: ${name}.`)))).toEqual([true, true, false, false, false]);
  });

  it("an answer that arrives late never brings back what a newer one took away", async () => {
    const answers: ((value: Response) => void)[] = [];
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    vi.stubGlobal("fetch", vi.fn((url: string) => url === "/api/eve/v1/latest" ? Promise.resolve(Response.json({ sessionId: null })) : new Promise<Response>((resolve) => { answers.push(resolve); })));
    renderWithQueries(<EveChat onClose={() => {}} />);
    vi.advanceTimersByTime(2_600);
    vi.useRealTimers();
    expect(answers).toHaveLength(2);
    answers[1]!(Response.json({ proposals: [], undos: [{ ...UNDO, text: "newer" }] }));
    await screen.findByText("newer");
    answers[0]!(Response.json({ proposals: [PROPOSAL], undos: [] }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByText("newer")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
  });
});

describe("a one-time link", () => {
  it("stays through her next message and decision until she dismisses it, and never goes to Eve", async () => {
    const url = "https://club.test/review?t=SECRET";
    const second = { ...PROPOSAL, id: "p2", label: "Add a private note" };
    const sent = serve({ ok: true, label: PROPOSAL.label, result: { url }, note: "I confirmed it. It succeeded." }, [second]);
    renderWithQueries(<EveChat onClose={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Confirm" }));
    const box = await screen.findByRole("group", { name: `One-time link: ${PROPOSAL.label}` });
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
    const eves = () => sent.filter((s) => s.url.startsWith("/api/eve/"));
    await waitFor(() => expect(eves()).toHaveLength(1));
    const field = screen.getByRole("textbox", { name: "Message Eve" });
    await waitFor(() => { fireEvent.change(field, { target: { value: "Thanks" } }); fireEvent.click(screen.getByRole("button", { name: "Send message" })); expect(eves().length).toBeGreaterThan(1); });
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(sent).toContainEqual({ url: "/api/eve-proposals", body: { id: "p2", decision: "cancel" } }));
    expect((screen.getByRole("textbox", { name: "One-time link" }) as HTMLInputElement).value).toBe(url);
    expect(JSON.stringify(sent)).not.toContain("SECRET");
    expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }])).not.toContain("SECRET");
    fireEvent.click(screen.getByRole("button", { name: `Dismiss the link: ${PROPOSAL.label}` }));
    expect(screen.queryByRole("textbox", { name: "One-time link" })).toBeNull();
    expect(document.activeElement).toBe(field);
  });
});

describe("the page behind the chat", () => {
  it("a card for the record it edits warns while it has unsaved edits, and only then", async () => {
    window.history.replaceState({}, "", "/admin/forms/ab12cd34");
    serve({}, [], [{ ...PROPOSAL, area: "forms", page: "/admin/forms/ab12cd34" }, { ...PROPOSAL, id: "p2", area: "forms", page: "/admin/forms/zz12cd34" }]);
    renderWithQueries(<EveChat onClose={() => {}} />);
    await screen.findAllByRole("button", { name: "Confirm" });
    expect(screen.queryByText(/unsaved edits/)).toBeNull();
    let release = () => {};
    act(() => { release = holdUnsavedWork(); });
    expect(screen.getAllByText(/^You have unsaved edits to this form on this page/)).toHaveLength(1);
    act(() => release());
    expect(screen.queryByText(/unsaved edits/)).toBeNull();
  });
});

describe("opening Eve", () => {
  it("puts focus in the message field every time (ADM-13)", async () => {
    serve({});
    const { rerender, queryClient } = renderWithQueries(<EveChat open onClose={() => {}} />);
    const shown = (open: boolean) => rerender(<QueryClientProvider client={queryClient}><EveChat open={open} onClose={() => {}} /></QueryClientProvider>);
    const field = screen.getByRole("textbox", { name: "Message Eve" });
    await waitFor(() => expect(document.activeElement).toBe(field));
    shown(false);
    field.blur();
    shown(true);
    await waitFor(() => expect(document.activeElement).toBe(field));
  });
});

describe("Open in composer", () => {
  it("hands a reply's text to the Mail page in this tab, cancels the card, and keeps the text out of the URL", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, hash: "" });
    sessionStorage.clear();
    const REPLY = { ...PROPOSAL, id: "p-reply", label: "Reply to a Gmail message", composer: { id: "m1", text: "A long reply to edit" } };
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: [REPLY] });
      if (url === "/api/eve-proposals") { posts.push(JSON.parse(String(init?.body ?? "{}"))); return Response.json({ ok: false, label: REPLY.label }); }
      return new Response("{}", { status: 503 });
    }));
    try {
      renderWithQueries(<EveChat onClose={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open in composer" }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("/admin/mail?message=m1"));
      expect(String(assign.mock.calls[0]![0])).not.toContain("A long reply");
      expect(sessionStorage.getItem("twc-mail-reply-draft:m1")).toBe("A long reply to edit");
      expect(posts).toContainEqual({ id: "p-reply", decision: "cancel" });
    } finally {
      vi.unstubAllGlobals();
      sessionStorage.clear();
    }
  });

  it("stays in the chat when the card couldn't be cancelled, so the reply can't be sent twice", async () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign, hash: "" });
    sessionStorage.clear();
    const REPLY = { ...PROPOSAL, id: "p-reply", label: "Reply to a Gmail message", composer: { id: "m1", text: "A long reply to edit" } };
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
      (url === "/api/eve-proposals" && init?.method !== "POST" ? Response.json({ proposals: [REPLY] }) : new Response("{}", { status: 503 }))));
    try {
      renderWithQueries(<EveChat onClose={() => {}} />);
      fireEvent.click(await screen.findByRole("button", { name: "Open in composer" }));
      await screen.findByText(/wasn’t cancelled/);
      expect(assign).not.toHaveBeenCalled();
      expect(sessionStorage.getItem("twc-mail-reply-draft:m1")).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      sessionStorage.clear();
    }
  });
});

describe("the message field", () => {
  it("keeps a message too long for Eve, says the limit and sends nothing", async () => {
    const sent = serve({});
    renderWithQueries(<EveChat onClose={() => {}} />);
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Eve" });
    const long = "é".repeat(MAX_MESSAGE_BYTES / 2);
    fireEvent.change(field, { target: { value: long } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect((await screen.findByRole("alert")).textContent).toBe(MESSAGE_TOO_LONG);
    expect(field.value).toBe(long);
    expect(sent).toEqual([]);
  });

  it("Enter sends, but not the Enter that confirms a typed candidate, which Safari reports as key code 229", async () => {
    const sent = serve({});
    renderWithQueries(<EveChat onClose={() => {}} />);
    const field = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message Eve" });
    fireEvent.change(field, { target: { value: "Show me Rosa" } });
    fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
    expect(field.value).toBe("Show me Rosa");
    expect(sent).toEqual([]);
    fireEvent.keyDown(field, { key: "Enter", keyCode: 13 });
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(field.value).toBe("");
  });
});

describe("Eve's download cards", () => {
  it("are drawn from the server's list, and her Dismiss takes one away there, focus back in the message field", async () => {
    let downloads = [{ id: "d1", label: "The members", name: "twc-members-2099-01-01.csv", rows: 3, columns: 9, madeAt: "2099-01-01T00:00:00.000Z", request: { kind: "members" } }];
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals" && init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)));
        downloads = [];
        return Response.json({ ok: true });
      }
      if (url === "/api/eve-proposals") return Response.json({ proposals: [], undos: [], downloads });
      return new Response("{}", { status: 503 });
    }));
    renderWithQueries(<EveChat onClose={() => {}} />);
    expect(await screen.findByRole("region", { name: "Download: The members" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss the download: The members" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Download: The members" })).toBeNull());
    expect(posts).toEqual([{ id: "d1", decision: "dismiss_download" }]);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Message Eve" }));
  });
});
