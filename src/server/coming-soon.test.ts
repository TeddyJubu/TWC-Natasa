// The coming-soon front (coming-soon.ts, PIN_COMING_SOON=on): the apex's two pages and their files, served by the PIN
// gate to a visitor without the PIN, with their addresses pointing at this origin and their inline script nonced.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SOON_FILES, SOON_PREFIX, comingSoon, rewritePage, soonDir } from "./coming-soon";
import { pinGate } from "./site-pin";

const PIN = "test-pin";
const page = (file: string) => readFileSync(`${soonDir()}/${file}`, "utf8");
const get = (path: string, init: RequestInit = {}) => pinGate(new Request(`https://club.test${path}`, init), PIN);

afterEach(() => vi.unstubAllEnvs());

describe("the coming-soon pages, rewritten for the app's origin", () => {
  for (const file of ["index.html", "constellations/index.html"]) {
    it(`${file}: loads every file from /__soon/, logs in at /admin, applies at /join, and nonces its one inline script`, () => {
      const html = rewritePage(page(file), "n0nce", "https://club.test");
      for (const ref of html.matchAll(/(?:href|src)="(\/[^"#]*)"/g)) {
        const path = ref[1]!.split("?")[0]!;
        const known = path.startsWith(SOON_PREFIX) ? Object.hasOwn(SOON_FILES, path.slice(SOON_PREFIX.length))
          : ["/", "/constellations/", "/admin", "/join", "/favicon.ico", "/favicon.png", "/apple-touch-icon.png"].includes(path);
        expect(known, path).toBe(true);
      }
      expect(html).toContain('href="/admin"');
      expect(html).not.toMatch(/new\.thewomenscollective\.club|join\.thewomenscollective\.club|https:\/\/thewomenscollective\.club/);
      expect(html.match(/<script(?=[\s>])[^>]*>/g)!.filter((tag) => !/src=|application\/ld\+json/.test(tag))).toEqual(['<script nonce="n0nce">']);
      expect(html).toContain('<link rel="canonical" href="https://club.test/');
    });
  }

  it("sends Apply to this origin's /join with the constellation's area", () => {
    const html = rewritePage(page("constellations/index.html"), "n", "https://club.test");
    expect(html).toContain('href="/join?area=queens"');
  });

  it("changes nothing else: the rest of each page is byte for byte the apex's", () => {
    const strip = (html: string) => html.replace(/(href|src|content)="[^"]*"/g, "$1=").replace(/<script[^>]*>/g, "<script>");
    for (const file of ["index.html", "constellations/index.html"]) {
      expect(strip(rewritePage(page(file), "n", "https://thewomenscollective.club"))).toBe(strip(page(file)));
    }
  });
});

describe("comingSoon", () => {
  it("answers / and /constellations with a page that is never stored or indexed, with its own nonce in the CSP", async () => {
    for (const path of ["/", "/constellations"]) {
      const response = comingSoon(path, new Request(`https://club.test${path}`))!;
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      const nonce = /'nonce-([^']+)'/.exec(response.headers.get("Content-Security-Policy")!)![1];
      expect(await response.text()).toContain(`<script nonce="${nonce}">`);
    }
  });

  it("serves each file the pages load under /__soon/, and nothing else from the folder", async () => {
    for (const [name, type] of Object.entries(SOON_FILES)) {
      const response = comingSoon(`${SOON_PREFIX}${name}`, new Request(`https://club.test${SOON_PREFIX}${name}`))!;
      expect(response.headers.get("Content-Type")).toBe(type);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array(readFileSync(`${soonDir()}/${name}`)));
    }
    for (const path of ["/__soon/README.md", "/__soon/index.html", "/__soon/../package.json", "/__soon/constructor", "/admin", "/about"]) {
      expect(comingSoon(path, new Request("https://club.test/x"))).toBeNull();
    }
    expect(comingSoon("/", new Request("https://club.test/", { method: "POST", body: "x" }))).toBeNull();
  });
});

describe("the PIN gate with the open home (PIN_COMING_SOON=home)", () => {
  it("lets a visitor without the PIN read the app's own / and /constellations, and nothing else", async () => {
    vi.stubEnv("PIN_COMING_SOON", "home");
    for (const path of ["/", "/constellations", "/Constellations/"]) expect(await get(path), path).toBeNull();
    expect(await get("/", { method: "HEAD" })).toBeNull();
    expect(await get("/og-image.jpg")).toBeNull();
    for (const path of ["/about", "/admin", "/events", "/directory", "/__soon/site.css", "/sitemap.xml", "/robots.txt"]) {
      const response = (await get(path))!;
      expect(response.status, path).toBe(401);
      expect(await response.text(), path).toContain('action="/__pin"');
    }
    expect(await (await get("/api/feed"))!.text()).toBe("PIN_REQUIRED");
    expect(await (await get("/_serverFn/abc"))!.text()).toBe("PIN_REQUIRED");
    expect((await get("/", { method: "POST", body: "x" }))!.status).toBe(401);
    expect(await get("/join")).toBeNull();
  });
});

describe("the PIN gate with the coming-soon front", () => {
  it("is off unless PIN_COMING_SOON=on: / stays the PIN page", async () => {
    expect((await get("/"))!.status).toBe(401);
    vi.stubEnv("PIN_COMING_SOON", "yes");
    expect((await get("/"))!.status).toBe(401);
  });

  it("shows the coming-soon pages at / and /constellations, and the PIN page everywhere else, Log in's /admin included", async () => {
    vi.stubEnv("PIN_COMING_SOON", "on");
    expect(await (await get("/"))!.text()).toContain("coming soon");
    expect((await get("/constellations/"))!.status).toBe(200);
    expect((await get("/Constellations"))!.status).toBe(200);
    expect((await get("/__soon/site.css"))!.status).toBe(200);
    const admin = (await get("/admin"))!;
    expect(admin.status).toBe(401);
    expect(await admin.text()).toContain('action="/__pin"');
    expect((await get("/about"))!.status).toBe(401);
    expect(await (await get("/api/feed"))!.text()).toBe("PIN_REQUIRED");
    expect((await get("/join"))).toBeNull();
  });
});
