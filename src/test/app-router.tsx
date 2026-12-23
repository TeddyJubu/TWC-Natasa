// The real-router suite's harness (src/app/router/): the app's own router (getRouter) and route tree in jsdom, with
// every server function a page calls answered by the test, and the browser's other requests by \`server.fetch\`.
// Route tests elsewhere stub the router (src/test/dom.tsx); this one is for what only the router shows: loaders,
// guards, search validation, merged head tags and whether a held navigation tears a page down or draws it twice.
//
// In a test file, answer a feature's functions by name:
//   vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/app-router")).routedFns(await orig()));
//   server.handle("publicFormStateFn", () => ({ closed: false }));
import { act, cleanup, configure, render, waitFor } from "@testing-library/react";
import { RouterProvider } from "@tanstack/react-router";
import { vi } from "vitest";
import { getRouter } from "@/router";
import { installDomStubs } from "@/test/dom";

// A whole app per test is slow on a loaded machine: findBy/waitFor wait up to 5 s and a test up to 30 s, so a slow
// run is slow, never red. A loop still ends the test, at its own ceiling.
configure({ asyncUtilTimeout: 5_000 });
vi.setConfig({ testTimeout: 30_000 });

type Handler = (data: unknown) => unknown;

/** The test's server: one handler per function name, and every call made, in order. */
export const server = {
  handlers: new Map<string, Handler>(),
  calls: [] as { fn: string; data: unknown }[],
  /** The browser's other requests (Better Auth's client): by default nobody is signed in. */
  fetch: (url: URL): Response | Promise<Response> =>
    url.pathname === "/api/auth/get-session" ? json(null) : new Response("Not found", { status: 404 }),
  handle(fn: string, handler: Handler) {
    this.handlers.set(fn, handler);
  },
  count(fn: string) {
    return this.calls.filter((c) => c.fn === fn).length;
  },
  reset() {
    this.handlers.clear();
    this.calls.length = 0;
    this.fetch = defaultFetch;
  },
};
const defaultFetch = server.fetch;
export const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** A feature's \`fns.ts\` with each function answered by \`server\`; a function with no handler rejects, so it shows. */
export function routedFns<T extends object>(mod: T): T {
  return Object.fromEntries(
    Object.entries(mod).map(([name, value]) => [
      name,
      typeof value !== "function" ? value : async (opts?: { data?: unknown }) => {
        server.calls.push({ fn: name, data: opts?.data });
        const handler = server.handlers.get(name);
        if (!handler) throw new Error(`no handler for ${name}`);
        return handler(opts?.data);
      },
    ]),
  ) as T;
}

/** A reply the test lets go of when it chooses: \`server.handle(fn, () => reply.promise)\`, then \`reply.resolve(v)\`. */
export function held<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

export type App = { router: ReturnType<typeof getRouter>; /** Every address the router set out for, in order. */ visits: string[] };
let current: App | undefined;

/** Opens the app at \`path\` and waits for the first page to load and settle. */
export async function openApp(path: string): Promise<App> {
  installDomStubs();
  window.scrollTo = () => undefined; // the router restores scroll; jsdom does not implement it
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) =>
    server.fetch(new URL(input instanceof Request ? input.url : String(input), window.location.origin)));
  window.history.replaceState(null, "", path);
  const router = getRouter();
  const visits: string[] = [];
  router.subscribe("onBeforeNavigate", ({ toLocation }) => visits.push(toLocation.pathname));
  render(<RouterProvider router={router} />);
  current = { router, visits };
  await waitFor(() => {
    if (router.state.status !== "idle" || router.state.isLoading) throw new Error(`${path} is still loading`);
  });
  await settle();
  return current;
}

/** Lets the router, React and the pending requests run until nothing changes for a few turns of the event loop. */
export async function settle(ms = 30) {
  for (let i = 0; i < 4; i++) await act(() => new Promise((resolve) => setTimeout(resolve, ms)));
}

/** Expected console noise in these tests: the root draws a whole document inside the test's <div>. */
const NOISE = /cannot be a child of|An empty string|validateDOMNesting|In HTML, <html>/;
export function quietConsole(extra?: RegExp) {
  for (const level of ["error", "warn"] as const) {
    const real = console[level];
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      const text = args.map((a) => (a instanceof Error ? a.message : String(a))).join(" ");
      if (!NOISE.test(text) && !extra?.test(text)) real(...args);
    });
  }
}

/**
 * For afterEach: unmounts, empties the query cache and the test server, puts the address back, and waits until Eve's
 * dock has left. The dock is a React root of its own that EveLauncher unmounts 400 ms after the last admin page; left to
 * itself, that landed in a later test or as the file ended, and React's follow-up work then ran with no window.
 */
export async function closeApp() {
  cleanup();
  if (current) {
    await current.router.options.context.queryClient.cancelQueries();
    current.router.options.context.queryClient.clear();
    current = undefined;
  }
  server.reset();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
  while (document.querySelector(".eve-dock")) await settle(10); // under act, so the unmount's own work is done too
}
