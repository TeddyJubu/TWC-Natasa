// Walks the real route tree (routeTree.gen.ts, in the app's own router and through its matcher) instead of a list of paths someone
// remembered to write: every route that answers a method which can change something is under the CSRF check, however
// its path is written, and the door (src/server/canonical.ts) refuses the one spelling the check never saw (audit A-18).
import type { AnyRoute } from "@tanstack/react-router";
import { describe, expect, it } from "vitest";
import { getRouter } from "../router";
import { isCanonical } from "../server/canonical";
import { csrfChecked } from "../start";
import { isSignedInPage } from "./security-headers";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);
const router = getRouter();
const routes = (Object.values(router.routesById) as AnyRoute[]).filter((route) => route.id !== "__root__" && !route.id.split("/").pop()!.startsWith("_"));

/** The methods a route answers on the server, read from the route itself. */
function methodsOf(route: AnyRoute): string[] {
  const handlers = (route.options as { server?: { handlers?: unknown } }).server?.handlers;
  if (handlers === undefined) return [];
  // A function form would hide its methods from this walk; none exists, and one must not appear unnoticed.
  if (typeof handlers !== "object" || handlers === null) throw new Error(`${route.id}: server.handlers is not a plain object, so this walk cannot read its methods`);
  return Object.keys(handlers).map((method) => method.toUpperCase());
}

/** A real address for the route: every parameter and splat filled in. */
const sample = (route: AnyRoute) => (route.fullPath as string).replace(/\$[A-Za-z]*/g, "zz-walk").replace(/(.)\/$/, "$1");
const foundAt = (path: string) => (router.getMatchedRoutes(path) as unknown as [unknown, unknown, AnyRoute | undefined])[2]?.id;
const checked = (path: string, method: string, headers: Record<string, string> = {}) =>
  csrfChecked({ handlerType: "router", pathname: path, request: new Request(`https://twc.test${path}`, { method, headers }) });
/** The spellings the router serves as the same route: as written, with a trailing slash, in capitals. */
const spellings = (path: string) => [path, `${path}/`, path.toUpperCase()];

const writing = routes.flatMap((route) => methodsOf(route).filter((method) => !SAFE.has(method)).map((method) => ({ route, method, path: sample(route) })));

describe("the route tree", () => {
  it("is the real one: pages, body routes and the catch-all are all in the walk", () => {
    expect(routes.length).toBeGreaterThan(50);
    const ids = routes.map((route) => route.id);
    for (const id of ["/join", "/api/feed", "/api/forms/$slug", "/api/$", "/api/auth/$", "/media/$"]) expect(ids, id).toContain(id);
    expect(writing.length).toBeGreaterThan(15);
    for (const { route, path } of writing) expect(foundAt(path), path).toBe(route.id);
  });

  it("puts every route that answers POST, PUT, PATCH or DELETE under the CSRF check, in each spelling the router serves", () => {
    const unchecked = new Set<string>();
    for (const { route, method, path } of writing) {
      for (const spelling of spellings(path)) {
        expect(foundAt(spelling), `${spelling} is served by ${route.id}`).toBe(route.id);
        if (!checked(spelling, method)) unchecked.add(route.id);
      }
    }
    // The whole exemption list: Better Auth checks origins itself, the Eve service is no browser, and Stripe's webhook
    // is signed (the Captain's decision, 2026-12-07, membership payments), and an email's one-click unsubscribe is a mail
    // provider's RFC 8058 POST with no origin, its signed link the credential (TWCN-19, the Captain's brief). A new name
    // here is a decision, not an oversight; a route on this list must be exempt in every spelling, never in one.
    expect([...unchecked].sort()).toEqual(["/api/auth/$", "/api/eve-tools", "/api/stripe/webhook", "/api/unsubscribe"]);
    for (const { route, method, path } of writing) {
      if (unchecked.has(route.id)) for (const spelling of spellings(path)) expect(checked(spelling, method), spelling).toBe(false);
    }
  });

  it("exempts only those four routes, not their neighbours", () => {
    for (const path of ["/api/authx", "/api/auth-callback", "/api/eve-tools/extra", "/api/eve-toolsx", "/api/eve-proposals", "/api/eve/v1/session", "/x/api/auth/sign-in",
      "/api/stripe", "/api/stripe/webhooks", "/api/stripe/webhook/extra", "/api/stripe-webhook", "/x/api/stripe/webhook",
      "/api/unsubscribes", "/api/unsubscribe/extra", "/x/api/unsubscribe", "/unsubscribe"]) {
      expect(checked(path, "POST"), path).toBe(true);
    }
    for (const path of ["/api/auth", "/api/auth/", "/api/auth/sign-in/email", "/API/Auth/sign-up/email", "/api/eve-tools", "/api/eve-tools/", "/api/stripe/webhook", "/API/Stripe/Webhook/", "/api/unsubscribe", "/API/Unsubscribe/"]) {
      expect(checked(path, "POST"), path).toBe(false);
    }
  });

  it("checks a write to any path at all, so a route added tomorrow is covered before anyone lists it", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const path of ["/", "/join", "/account", "/api/not-written-yet", "/media/avatars/x/y.webp", "/healthz"]) expect(checked(path, method), `${method} ${path}`).toBe(true);
    }
    expect(checked("/api/not-written-yet", "post")).toBe(true);
  });

  it("leaves reading a page alone, and still checks every server function and the GET requests it always checked", () => {
    for (const method of ["GET", "HEAD", "OPTIONS"]) {
      for (const path of ["/", "/join", "/account", "/media/avatars/x/y.webp", "/api/calendar/abc.ics", "/api/auth/get-session"]) expect(checked(path, method), `${method} ${path}`).toBe(false);
    }
    expect(csrfChecked({ handlerType: "serverFn", pathname: "/_serverFn/abc", request: new Request("https://twc.test/_serverFn/abc") })).toBe(true);
    // The admin's Eve proxy answers GET with her session cookie.
    expect(checked("/api/eve/v1/session", "GET")).toBe(true);
    expect(checked("/api/eve-proposals", "GET")).toBe(true);
  });

  it("gives every route an address the door lets through, and refuses each one written with a doubled slash", () => {
    for (const route of routes) {
      const path = sample(route);
      for (const spelling of path === "/" ? [path] : spellings(path)) expect(isCanonical(`https://twc.test${spelling}`), spelling).toBe(true);
      for (const doubled of [`${path}//`, `/${path}`, path.replace(/^(\/[^/]+)\//, "$1//")].filter((p) => p.includes("//"))) {
        expect(isCanonical(`https://twc.test${doubled}`), doubled).toBe(false);
      }
    }
  });

  it("marks every page under _authenticated noindex in each spelling the router serves: none renders on the server, so the header is all a crawler sees", () => {
    const signedIn = routes.filter((route) => route.id.startsWith("/_authenticated/"));
    expect(signedIn.map((route) => route.fullPath)).toEqual(expect.arrayContaining(["/account", "/account/billing", "/my-articles", "/rooms", "/messages", "/admin"]));
    for (const route of signedIn) for (const spelling of spellings(sample(route))) expect(isSignedInPage(spelling), `${spelling} (${route.id})`).toBe(true);
    // /directory has a visitor's page too, so it stands outside _authenticated, and still stays out of search.
    expect(routes.map((route) => route.id)).toContain("/directory");
    for (const spelling of spellings("/directory")) expect(isSignedInPage(spelling), spelling).toBe(true);
  });

  it("the doubled trailing slash is worth refusing: the router serves it as the route itself", () => {
    expect(foundAt("/api/feed//")).toBe("/api/feed");
    expect(foundAt("/api/images//")).toBe("/api/images");
  });
});
