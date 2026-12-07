import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INDEXED } from "./seo";
import { LEGAL_LIVE } from "@/features/legal/facts";
import { openDb } from "@/server/db";
import { sitemapPaths, sitemapXml } from "@/server/sitemap";
import { siteText } from "@/server/site-text";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function seeded() {
  const db = openDb(":memory:");
  const member = (id: string, name: string, flags: { approved?: boolean; listed?: boolean; isPublic?: boolean }) => {
    const now = new Date().toISOString();
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, ?, ?, 1, ?, ?)`).run(id, name, `${id}@x.test`, now, now);
    db.prepare("update profiles set directory_visible = ?, public_profile = ? where id = ?").run(flags.listed ? 1 : 0, flags.isPublic ? 1 : 0, id);
    if (flags.approved) db.prepare("update profiles set status = 'approved' where id = ?").run(id);
  };
  member("a", "Rosa Díaz", { approved: true, listed: true, isPublic: true });
  member("b", "Listed Only", { approved: true, listed: true });
  member("c", "Pending Public", { listed: true, isPublic: true });
  db.prepare("update neighborhoods set active = 0 where slug = 'rego-park'").run();
  return db;
}

describe("/sitemap.xml", () => {
  it("adds the listed gatherings it is given, escaped", () => {
    const xml = sitemapXml(seeded(), "https://example.com", [{ slug: "supper-club", updated: "2026-12-01T00:00:00.000Z" }]);
    expect(xml).toContain("<loc>https://example.com/events/supper-club</loc>");
  });

  it("lists the fixed pages and active neighborhoods, and no member at all (the directory is members-only)", () => {
    const paths = sitemapPaths(seeded());
    expect(paths.slice(0, INDEXED.size)).toEqual([...INDEXED]);
    // The legal pages only once every legal fact is answered (src/features/legal/facts.ts).
    for (const path of ["/privacy", "/terms", "/code-of-conduct"]) expect(paths.includes(path)).toBe(LEGAL_LIVE);
    expect(paths).toContain("/neighborhoods/astoria");
    expect(paths).not.toContain("/neighborhoods/rego-park");
    expect(paths.filter((p) => /^\/(members|directory)(\/|$)/.test(p))).toEqual([]);
    expect(sitemapXml(seeded(), "https://example.com")).not.toMatch(/Rosa|Listed|Pending/i);
  });

  it("is absolute URLs on the given origin", () => {
    const xml = sitemapXml(seeded(), "https://new.thewomenscollective.club");
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs[0]).toBe("https://new.thewomenscollective.club/");
    expect(locs.every((l) => l.startsWith("https://new.thewomenscollective.club/"))).toBe(true);
  });

  it("dates nothing rather than guess a date", () => {
    expect(sitemapXml(seeded(), "https://example.com")).not.toContain("<lastmod>");
  });

  it("is no longer a static file that would shadow the route", () => {
    expect(() => read("public/sitemap.xml")).toThrow();
  });

  it("is announced in robots.txt, on the origin the server runs with (APP_URL, audit A-20)", () => {
    expect(siteText("robots.txt", "https://club.test")).toMatch(/^Sitemap: https:\/\/club\.test\/sitemap\.xml$/m);
    expect(siteText("robots.txt", "https://club.test/$&")).toContain("Sitemap: https://club.test/$&/sitemap.xml"); // as written, never a pattern
  });

  it("names no host of its own in robots.txt or the llms files, and no static copy shadows their routes", () => {
    for (const name of ["robots.txt", "llms.txt", "llms-full.txt"]) {
      expect(read(`src/server/site-text/${name}`), name).not.toMatch(/https?:\/\//);
      expect(() => read(`public/${name}`), name).toThrow();
    }
    expect(read(".env")).not.toMatch(/SITE_URL/);
  });
});
