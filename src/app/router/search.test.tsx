// @vitest-environment jsdom
// Bad search values (audit A-43). The router lays a route's validated search over the raw one, so a value
// validateSearch rejects survives unless it hands the key back as undefined, and reaches loaders and pages as typed:
// "?q=5" is the number 5 and "?month=abc" is "abc".
import { describe, expect, it } from "vitest";
import { getRouter } from "@/router";

/** Good values for each key (any one a route takes), so a test can tell which keys a route's validateSearch knows. */
const SAMPLES: Record<string, unknown[]> = {
  mode: ["signup"], reset: ["done"], email: ["rosa@x.test"], area: ["queens"], plan: ["member"], error: ["TOKEN_EXPIRED"], t: ["token"], tab: ["past", "settings"],
  view: ["calendar"], category: ["Workshops"], month: ["2027-01"], q: ["yoga"], business: ["rosa-studio"], from: ["evt-1"], seat: ["s1"], meet: ["Rosa Diaz, member no. 12"], report: ["Rosa Diaz, member no. 12"],
  confirmed: ["1"], moved: ["1"], next: ["/events/supper"], edit: ["new"], con: ["wq"], channel: ["general"], ticket: ["0b4e5c1a-3d2f-4a6b-9c8d-1e2f3a4b5c6d"],
  post: ["0b4e5c1a-3d2f-4a6b-9c8d-1e2f3a4b5c6d"],
  by: [12],
  message: ["m1"],
  c: ["0b4e5c1a-3d2f-4a6b-9c8d-1e2f3a4b5c6d"], to: [12],
};
/** No validateSearch accepts an object, so it stands for any bad value. */
const BAD = { not: "a value" };

/**
 * Routes whose validateSearch still leaves a bad value in place. The fix returns every known key, undefined when
 * the value is bad, and takes the route off this list (C-4 did the sign-in, form and admin-form routes; E-16 the event routes).
 */
const STILL_KEEP_BAD_VALUES = new Set<string>([]);

const router = getRouter();
type Route = { id: string; fullPath: string; options: { validateSearch?: (raw: Record<string, unknown>) => Record<string, unknown> } };
const routes = (Object.values(router.routesById) as Route[]).filter((r) => typeof r.options.validateSearch === "function");
const pathOf = (route: Route) => route.fullPath.replace(/\$(\w+)/g, "x");
/** The good value of `key` this route takes, if it knows the key at all (a fixed route returns every key, so a key
 * that comes back undefined was refused). */
const sampleFor = (route: Route, key: string) => SAMPLES[key]!.find((value) => route.options.validateSearch!({ [key]: value })[key] !== undefined);
/** The keys a route knows: those its validateSearch returns for a good sample. */
const knownKeys = (route: Route) => Object.keys(SAMPLES).filter((key) => sampleFor(route, key) !== undefined);
/** The search a page reads (Route.useSearch, loaderDeps) for this raw search. */
const searchAt = (route: Route, raw: Record<string, unknown>) =>
  (router.matchRoutes(pathOf(route), raw).find((m) => m.routeId === route.id)?.search ?? {}) as Record<string, unknown>;

/** Every key a route's validateSearch reads from the raw search, recorded through a proxy. */
const readKeys = (route: Route) => {
  const read = new Set<string>();
  const raw = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (typeof key === "string" && read.add(key), undefined),
    has: (_, key) => (typeof key === "string" && read.add(key), false),
  });
  route.options.validateSearch!(raw);
  return [...read];
};

describe("every validateSearch", () => {
  it("reads only keys this suite has samples for, so a new key cannot skip the bad-value tests", () => {
    for (const route of routes) for (const key of readKeys(route)) expect(knownKeys(route), `${route.id} reads ${key}`).toContain(key);
  });

  it("is on a route this suite knows, and the list above names only real routes", () => {
    expect(routes.length).toBeGreaterThan(10);
    for (const id of STILL_KEEP_BAD_VALUES) expect(routes.map((r) => r.id)).toContain(id);
    for (const route of routes) expect(knownKeys(route).length, route.id).toBeGreaterThan(0);
  });

  it("passes a good value through (the samples are good)", () => {
    for (const route of routes) {
      for (const key of knownKeys(route)) expect(searchAt(route, { [key]: sampleFor(route, key) })[key], `${route.id} ${key}`).toBeDefined();
    }
  });

  for (const route of routes.filter((r) => !STILL_KEEP_BAD_VALUES.has(r.id))) {
    it(`${route.id}: a bad value never reaches the page`, () => {
      for (const key of knownKeys(route)) expect(searchAt(route, { [key]: BAD })[key], key).toBeUndefined();
    });
  }
  for (const route of routes.filter((r) => STILL_KEEP_BAD_VALUES.has(r.id))) {
    it.fails(`${route.id}: a bad value never reaches the page (A-43)`, () => {
      for (const key of knownKeys(route)) expect(searchAt(route, { [key]: BAD })[key], key).toBeUndefined();
    });
  }
});
