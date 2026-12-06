// A loader read whose failure is an outage (audit A-32, task E-6b): the page is drawn from `{ failed: true }` on the
// server too, and the request is marked so securityHeadersMiddleware answers 503.
import { afterEach, describe, expect, it, vi } from "vitest";
import { isNotFound, notFound } from "@tanstack/react-router";

const start = vi.hoisted(() => ({ context: undefined as unknown, throws: false }));
vi.mock("@tanstack/react-start", async (orig) => ({
  ...(await orig<object>()),
  getGlobalStartContext: () => {
    if (start.throws) throw new Error("no request");
    return start.context;
  },
}));

import { loadedOrUnavailable, type PageAnswer } from "./loader-outcome";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  start.context = undefined;
  start.throws = false;
});
const down = async () => { throw new Error("The calendar isn’t responding."); };

describe("loadedOrUnavailable()", () => {
  it("gives back the data, and touches no answer", async () => {
    const page: PageAnswer = {};
    start.context = { page };
    vi.stubEnv("SSR", true);
    expect(await loadedOrUnavailable(async () => ({ a: 1 }))).toEqual({ a: 1 });
    expect(page).toEqual({});
  });

  it("on the server, draws the failure instead of throwing, and marks the answer 503", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const page: PageAnswer = {};
    start.context = { page };
    vi.stubEnv("SSR", true);
    expect(await loadedOrUnavailable(down)).toEqual({ failed: true });
    expect(page.status).toBe(503);
  });

  it("in the browser, gives back the failure and marks nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const page: PageAnswer = {};
    start.context = { page };
    vi.stubEnv("SSR", false);
    expect(await loadedOrUnavailable(down)).toEqual({ failed: true });
    expect(page).toEqual({});
  });

  it("outside a request, still gives back the failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("SSR", true);
    start.throws = true;
    expect(await loadedOrUnavailable(down)).toEqual({ failed: true });
  });

  it("takes a 404 refusal (a business no longer configured) for the page's not-found, not an outage", async () => {
    const page: PageAnswer = {};
    start.context = { page };
    vi.stubEnv("SSR", true);
    const refused = Object.assign(new Error("That business wasn’t found."), { status: 404, code: "NOT_FOUND" });
    const thrown = await loadedOrUnavailable(async () => { throw refused; }).catch((e: unknown) => e);
    expect(isNotFound(thrown)).toBe(true);
    expect(page).toEqual({});
  });

  it("lets a not-found through, which marks nothing", async () => {
    const page: PageAnswer = {};
    start.context = { page };
    vi.stubEnv("SSR", true);
    await expect(loadedOrUnavailable(async () => { throw notFound(); })).rejects.toMatchObject({ isNotFound: true });
    expect(page).toEqual({});
  });
});
