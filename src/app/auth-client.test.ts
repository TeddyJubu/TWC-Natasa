import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ evaluated: false, client: { fake: true } }));
// Mocking by module id also catches relative-path imports: vitest resolves them to the same file.
vi.mock("better-auth/client", () => {
  state.evaluated = true;
  return { createAuthClient: () => state.client };
});

// Loaded with the file, not inside the test: four whole pages take seconds on a busy machine, and a test's time limit is not for loading them.
import "@/routes/__root";
import "@/routes/index";
import "@/routes/join";
import "@/routes/_authenticated/route";

describe("Better Auth's client", () => {
  it("public entry routes and the session guard never load it at import time", () => {
    expect(state.evaluated).toBe(false);
  });

  it("getAuthClient loads it lazily, once", async () => {
    const { getAuthClient } = await import("@/app/auth-client");
    expect(state.evaluated).toBe(false);
    expect(await getAuthClient()).toBe(state.client);
    expect(await getAuthClient()).toBe(state.client);
    expect(state.evaluated).toBe(true);
  });
});
