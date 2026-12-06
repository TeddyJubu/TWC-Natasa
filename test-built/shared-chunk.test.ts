// The JavaScript every page loads carries none of the design-system components no live page renders (audit A-42,
// FRONTEND-24): vite.config.ts marks every `src/design-system/components/*.tsx` free of side effects, so a page that
// takes one export from the barrel does not load the rest. Read from the built pages themselves.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startBuiltServer, type BuiltServer } from "./harness";

/** Strings found only in a design-system component no live page renders. */
const DEAD = {
  FormProgress: "Application sections",
  BigCountdown: " to go",
  BorderGlow: "glowIntensity",
};

/** Pages of different kinds; what they all load is what every page loads. */
const PAGES = ["/", "/join", "/auth", "/events"];

const scriptsOf = (html: string) =>
  new Set([...html.matchAll(/\/assets\/[\w.-]+\.js/g)].map((m) => m[0]));

describe("the JavaScript every page loads", () => {
  let server: BuiltServer;
  let shared: Map<string, string>;
  beforeAll(async () => {
    server = await startBuiltServer();
    const lists = await Promise.all(PAGES.map(async (path) => {
      const response = await fetch(server.origin + path);
      // This server has no Cal, so /events is drawn in its outage state and answers 503 (audit A-32); its scripts are the same.
      expect(response.status, path).toBe(path === "/events" ? 503 : 200);
      return scriptsOf(await response.text());
    }));
    const common = [...lists[0]!].filter((asset) => lists.every((list) => list.has(asset)));
    shared = new Map(await Promise.all(common.map(async (asset) => [asset, await (await fetch(server.origin + asset)).text()] as const)));
  });
  afterAll(() => server?.stop());

  it("is found on every page", () => {
    expect(shared.size).toBeGreaterThan(0);
  });

  it.each(Object.entries(DEAD))("leaves out %s", (_, marker) => {
    const carriers = [...shared].filter(([, code]) => code.includes(marker)).map(([asset]) => asset);
    expect(carriers).toEqual([]);
  });
});
