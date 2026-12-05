// authCall (audit A-50): a call on Better Auth's client that gets no answer comes back as an error, never a rejection,
// and a failed load of the client is not kept, so the next call loads it again.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.resetModules(); vi.doUnmock("better-auth/client"); vi.restoreAllMocks(); });
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });

describe("authCall", () => {
  it("passes the client's own answer through", async () => {
    vi.doMock("better-auth/client", () => ({ createAuthClient: () => ({ ping: async () => ({ data: 1, error: null }) }) }));
    const { authCall } = await import("@/app/auth-call");
    expect(await authCall((auth) => (auth as unknown as { ping: () => Promise<unknown> }).ping())).toEqual({ data: 1, error: null });
  });

  it("turns a rejected request into { error: UNREACHABLE }", async () => {
    vi.doMock("better-auth/client", () => ({ createAuthClient: () => ({}) }));
    const { authCall, UNREACHABLE, unreachable } = await import("@/app/auth-call");
    const result = await authCall(async () => { throw new TypeError("Failed to fetch"); });
    expect(result).toEqual({ data: null, error: UNREACHABLE });
    expect(unreachable((result as { error: { code: string } }).error)).toBe(true);
    expect(unreachable({ code: "INVALID_EMAIL_OR_PASSWORD" })).toBe(false);
  });

  it("turns a client that fails to load into { error: UNREACHABLE }, and loads it again on the next call", async () => {
    let fail = true;
    vi.doMock("better-auth/client", () => {
      if (fail) throw new Error("Failed to fetch dynamically imported module");
      return { createAuthClient: () => ({ ok: true }) };
    });
    const { authCall, UNREACHABLE } = await import("@/app/auth-call");
    expect(await authCall(async (auth) => ({ data: auth, error: null }))).toEqual({ data: null, error: UNREACHABLE });
    fail = false; // back online: the same page, the same module, a fresh load
    expect(await authCall(async (auth) => ({ data: auth, error: null }))).toEqual({ data: { ok: true }, error: null });
  });

  it("forgets a client that fails to start too, not only one that fails to load", async () => {
    let fail = true;
    vi.doMock("better-auth/client", () => ({ createAuthClient: () => { if (fail) throw new Error("bad options"); return { ok: true }; } }));
    const { authCall, UNREACHABLE } = await import("@/app/auth-call");
    expect(await authCall(async (auth) => ({ data: auth, error: null }))).toEqual({ data: null, error: UNREACHABLE });
    fail = false;
    expect(await authCall(async (auth) => ({ data: auth, error: null }))).toEqual({ data: { ok: true }, error: null });
  });

  it("logs what it caught, so a bug in a call is not silent", async () => {
    vi.doMock("better-auth/client", () => ({ createAuthClient: () => ({}) }));
    const { authCall } = await import("@/app/auth-call");
    const bug = new TypeError("x is not a function");
    await authCall(async () => { throw bug; });
    expect(console.warn).toHaveBeenCalledWith("[auth] call got no answer", bug);
  });
});
