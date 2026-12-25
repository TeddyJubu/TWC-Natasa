import { afterEach, describe, expect, it, vi } from "vitest";
import { postApi, postOnce, sendOnce, UNREACHABLE } from "./api";
import { Refusal } from "./refusal";

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("postOnce", () => {
  it("sends the same key again after no answer or a server's failure, and a new one after any other answer", async () => {
    vi.stubGlobal("fetch", fetchMock);
    const done = () => new Response(null, { status: 204 });
    fetchMock.mockRejectedValueOnce(new TypeError("offline")).mockResolvedValueOnce(new Response("", { status: 502 })).mockResolvedValueOnce(done())
      .mockResolvedValueOnce(Response.json({ error: "No." }, { status: 400 })).mockResolvedValueOnce(done());
    for (let i = 0; i < 5; i++) await postOnce("/api/contact", { a: 1 }).catch(() => undefined);
    const keys = fetchMock.mock.calls.map((c) => (c[1] as { headers: Record<string, string> }).headers["Idempotency-Key"]);
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(keys.slice(1, 3)).toEqual([keys[0], keys[0]]);
    expect(new Set(keys).size).toBe(3);
  });
});

describe("sendOnce", () => {
  it("keeps a lost send's mark for the next one to the same place, never another", async () => {
    const seen: string[] = [];
    const send = (fail?: Error) => async (attempt: string) => { seen.push(attempt); if (fail) throw fail; };
    await sendOnce("reply:p1", send(new TypeError("Failed to fetch"))).catch(() => undefined);
    await sendOnce("reply:p2", send());
    await sendOnce("reply:p1", send(new Refusal("Gone.", 404, "NOT_FOUND"))).catch(() => undefined);
    await sendOnce("reply:p1", send());
    expect(seen[2]).toBe(seen[0]);
    expect(new Set(seen).size).toBe(3);
  });
});

describe("postApi", () => {
  it("sends JSON or FormData and returns the JSON result (undefined for 204)", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: 1 })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    const form = new FormData();
    expect(await postApi("/api/images", form)).toEqual({ ok: 1 });
    expect(await postApi("/api/applications", { a: 1 })).toBeUndefined();
    expect(fetchMock.mock.calls[0]).toEqual(["/api/images", { method: "POST", body: form, headers: undefined }]);
    expect(fetchMock.mock.calls[1]).toEqual(["/api/applications", { method: "POST", body: '{"a":1}', headers: { "Content-Type": "application/json" } }]);
  });

  it("adds a caller's headers to the JSON content type", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await postApi("/api/applications", { a: 1 }, { "Idempotency-Key": "k-1" });
    expect(fetchMock.mock.calls[0]).toEqual(["/api/applications", {
      method: "POST", body: '{"a":1}', headers: { "Content-Type": "application/json", "Idempotency-Key": "k-1" },
    }]);
  });

  it("throws the server's message, or a generic one", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Too many applications from here." }, { status: 429 }))
      .mockResolvedValueOnce(new Response("<html>", { status: 502 }));
    await expect(postApi("/api/applications", {})).rejects.toThrow("Too many applications from here.");
    await expect(postApi("/api/applications", {})).rejects.toThrow("Something went wrong. Please try again.");
  });

  it("every failure is a Refusal with the server's status and code (audit A-25)", async () => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockResolvedValueOnce(Response.json({ error: "Applications are closed right now.", code: "CLOSED" }, { status: 410 }))
      .mockResolvedValueOnce(new Response("<html>", { status: 502 }))
      .mockResolvedValueOnce(new Response("<html>", { status: 413 }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const failures: unknown[] = [];
    for (let i = 0; i < 4; i++) failures.push(await postApi("/api/applications", {}).catch((e: unknown) => e));
    for (const failure of failures) expect(failure).toBeInstanceOf(Refusal);
    expect(failures.map((f) => [(f as Refusal).status, (f as Refusal).code])).toEqual([[410, "CLOSED"], [502, "UNAVAILABLE"], [413, "TOO_LARGE"], [0, "NETWORK"]]);
    expect((failures[3] as Refusal).message).toBe(UNREACHABLE); // never the browser's own words
  });
});
