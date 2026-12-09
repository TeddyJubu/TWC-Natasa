// @vitest-environment jsdom
// Undo after a confirmed change stays offered while the admin goes on talking to Eve (TWCN-20): it is kept apart from
// the passing notice, which her next message clears.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import EveChat from "./EveChat";

const PROPOSAL = {
  id: "p1", label: "Set a member's neighborhood", area: "people", notifies: false, destructive: false, expiresAt: "2099-01-01T00:00:00.000Z",
  target: "Member: Rosa", rows: [{ label: "Neighborhood", before: "None", after: "Greenpoint" }], emails: "", notes: [], seen: "s1",
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Eve's Undo", () => {
  it("stays after her next message, and prepares the undo when clicked", async () => {
    let waiting = [PROPOSAL];
    const posts: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/eve-proposals" && (!init || init.method !== "POST")) return Response.json({ proposals: waiting });
      if (url === "/api/eve-proposals") {
        const body = JSON.parse(String(init?.body)) as { decision: string };
        posts.push(body);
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
