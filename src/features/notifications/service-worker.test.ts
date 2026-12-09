// The push service worker and the web app manifest (TWCN-19, PR 4), read as files: the worker handles push and
// notificationclick only, with no fetch handler and no cache, so it can never serve a stale page; it shows the fixed
// line and opens only a path on this site. The manifest makes a home-screen web app (display standalone), which an
// iPhone needs before it delivers a push.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUSH_BODY, PUSH_TITLE } from "@/server/push";

const worker = readFileSync("public/sw.js", "utf8");
const code = worker.replace(/^\s*\/\/.*$/gm, "");

describe("public/sw.js", () => {
  it("listens for push and notificationclick only: no fetch handler, no cache", () => {
    expect([...code.matchAll(/addEventListener\(\s*["'`](\w+)/g)].map((m) => m[1]).sort()).toEqual(["notificationclick", "push"]);
    expect(code).not.toMatch(/\bonfetch\b|["'`]fetch["'`]|\bfetch\(|\bcaches\b|respondWith|importScripts|skipWaiting|\bonmessage\b/);
  });

  it("shows the site's one fixed line, and opens only a path on this site", () => {
    expect(code).toContain(`const TITLE = "${PUSH_TITLE}";`);
    expect(code).toContain(`const BODY = "${PUSH_BODY}";`);
    expect(code).toMatch(/new URL\(samePath\([^)]*\), self\.location\.origin\)/);
  });
});

describe("public/manifest.webmanifest", () => {
  it("is a standalone web app with this site's icons", () => {
    const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8")) as { display: string; start_url: string; scope: string; icons: { src: string }[] };
    expect(manifest).toMatchObject({ display: "standalone", start_url: "/account", scope: "/" });
    for (const icon of manifest.icons) expect(existsSync(`public${icon.src}`), icon.src).toBe(true);
  });
});
