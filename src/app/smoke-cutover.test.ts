// scripts/smoke-cutover.ts says what the live hosts must answer after the apex move (TWCN-22). Its rows are written out
// by hand, as a smoke check's should be; this holds the ones the app decides alone to what the app's code answers, so a
// change to either shows here rather than on cutover day.
import { describe, expect, it } from "vitest";
import { legacyRedirect, oldHostRedirect } from "@/server/old-host";
import { APP, checkProblems, checks, LEGACY, NEW } from "../../scripts/smoke-cutover";

const MOVED = { APP_URL: APP, APP_OLD_URLS: NEW };
const APEX = new URL(APP).host;
const OLD = new URL(NEW).host;

describe("smoke-cutover's rows against the app's own answers", () => {
  it("expects every old apex path where legacyRedirect sends it, with its status", () => {
    const rows = checks().filter((c) => c.host === APEX && c.location !== undefined);
    expect(rows.length).toBe(LEGACY.length + 1);
    for (const c of rows) {
      const response = legacyRedirect(new Request(APP + c.path), MOVED);
      expect(response, c.path).not.toBeNull();
      expect(checkProblems(c, { status: response!.status, location: response!.headers.get("location") ?? undefined }), c.path).toEqual([]);
    }
  });

  it("expects the apex's own pages to be no old address's redirect", () => {
    for (const c of checks().filter((c) => c.host === APEX && c.location === undefined)) {
      expect(legacyRedirect(new Request(APP + c.path), MOVED), c.path).toBeNull();
      expect(oldHostRedirect(new Request(APP + c.path), MOVED), c.path).toBeNull();
    }
  });

  it("expects new.*'s pages moved with a no-store 301 and its kept addresses and calls answered in place", () => {
    for (const oldCallsRedirect of [false, true]) {
      const env = oldCallsRedirect ? { ...MOVED, APP_OLD_CALLS: "redirect" } : MOVED;
      const rows = checks({ oldCallsRedirect }).filter((c) => c.host === OLD);
      expect(rows.filter((c) => c.status === 301).length).toBeGreaterThan(0);
      for (const c of rows) {
        const response = oldHostRedirect(new Request(`https://${OLD}${c.path}`), env);
        if (c.status === 301 || c.status === 308) {
          expect(response, c.path).not.toBeNull();
          const got = { status: response!.status, location: response!.headers.get("location") ?? undefined, cacheControl: response!.headers.get("cache-control") ?? undefined };
          expect(checkProblems(c, got), c.path).toEqual([]);
        } else expect(response, c.path).toBeNull();
      }
    }
  });

  it("reads an answer against a row: any one of its locations, and its Cache-Control", () => {
    const row = { host: "join.thewomenscollective.club", path: "/join", status: 301, location: [`${NEW}/join`, `${APP}/join`], cacheHas: "no-store" };
    expect(checkProblems(row, { status: 301, location: `${APP}/join`, cacheControl: "no-store" })).toEqual([]);
    expect(checkProblems(row, { status: 301, location: `${NEW}/join`, cacheControl: "no-store" })).toEqual([]);
    expect(checkProblems(row, { status: 302, location: "/", cacheControl: "public, max-age=31536000, immutable" })).toEqual([
      "status 302, want 301",
      `location /, want ${NEW}/join or ${APP}/join`,
      "cache-control public, max-age=31536000, immutable, want no-store",
    ]);
    expect(checkProblems({ host: OLD, path: "/assets/x.js", status: 404, cacheLacks: "immutable" }, { status: 404, cacheControl: "public, max-age=31536000, immutable" })).toEqual([
      "cache-control public, max-age=31536000, immutable, want no immutable",
    ]);
  });

  it("leaves the coming-soon rows out once the PIN is gone", () => {
    expect(checks().some((c) => c.pin === false && c.path.startsWith("/__soon/"))).toBe(true);
    expect(checks({ launch: true }).some((c) => c.pin === false)).toBe(false);
    // The open home: the app's own two pages, the coming-soon files behind the PIN.
    const open = checks({ openHome: true }).filter((c) => c.pin === false);
    expect(open.find((c) => c.path === "/")).toMatchObject({ status: 200, cacheHas: "no-store" });
    expect(open.find((c) => c.path.startsWith("/__soon/"))?.status).toBe(401);
  });
});
