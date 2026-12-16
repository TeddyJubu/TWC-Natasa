import { describe, expect, it } from "vitest";
import { APP, robotsProblems, sitemapProblems, visitorChecks, type Answer } from "../../scripts/smoke-cutover";
import { siteText } from "../server/site-text";

const answer = (body: string, headers: Record<string, string> = {}, status = 200): Answer => ({ status, headers: new Headers(headers), body });
const check = (path: string) => visitorChecks().find((c) => c.path === path)!;
const TEXT = { "content-type": "text/plain; charset=utf-8" };
const XML = { "content-type": "application/xml; charset=utf-8" };
const sitemap = (...paths: string[]) => `<?xml version="1.0"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${APP}${p}</loc></url>`).join("\n")}\n</urlset>\n`;

describe("smoke-cutover visitorChecks", () => {
  it("reads the sitemap against the robots.txt it fetched just before", () => {
    const checks = visitorChecks();
    const by = (path: string) => checks.find((c) => c.path === path)!;
    expect(by("/robots.txt").problems(answer(`${siteText("robots.txt", APP)}\nDisallow: /faq\n`, TEXT))).toEqual([]);
    expect(by("/sitemap.xml").problems(answer(sitemap("/", "/about", "/faq"), XML))).toEqual([`<loc>${APP}/faq</loc> is listed, but robots.txt's "Disallow: /faq" keeps crawlers from it`]);
  });

  it("covers /guest, /account/billing, /my-articles, robots.txt and the sitemap", () => {
    expect(visitorChecks().map((c) => c.path)).toEqual(["/guest", "/account/billing", "/my-articles", "/robots.txt", "/sitemap.xml"]);
  });

  it("wants /guest's own robots meta, whatever the attribute order", () => {
    expect(check("/guest").problems(answer('<meta name="robots" content="noindex"/>'))).toEqual([]);
    expect(check("/guest").problems(answer("<meta content='noindex, nofollow' name=robots>"))).toEqual([]);
    expect(check("/guest").problems(answer('<meta name="description" content="noindex"><meta name="robots" content="index">'))).toEqual(['no <meta name="robots" content="noindex">']);
    expect(check("/guest").problems(answer("Private preview", {}, 401))).toContain("status 401, want 200");
  });

  it("wants the noindex header on the signed-in pages, never a PIN page or a redirect", () => {
    for (const path of ["/account/billing", "/my-articles"]) {
      expect(check(path).problems(answer("<div id=app>", { "x-robots-tag": "noindex" }))).toEqual([]);
      expect(check(path).problems(answer("<div id=app>"))).toEqual(["X-Robots-Tag missing, want noindex"]);
      expect(check(path).problems(answer("", { "x-robots-tag": "noindex" }, 401))).toEqual(["status 401, want 200"]);
    }
  });

  it("passes the robots.txt the server sends, and fails one that hides a noindex page or loses its sitemap", () => {
    const robots = siteText("robots.txt", APP);
    expect(robotsProblems(answer(robots, TEXT))).toEqual([]);
    expect(robotsProblems(answer(`${robots}\nDisallow: /my-articles\n`, TEXT))).toEqual([`"Disallow: /my-articles" hides /my-articles's noindex header from crawlers`]);
    expect(robotsProblems(answer(`${robots}\nDisallow: /account/\n`, TEXT))).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nDisallow: /my-articles*\n`, TEXT))).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nDisallow: /*articles$\n`, TEXT))).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nDisallow: /my-art\n`, TEXT))).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nDisallow: /articles/drafts\n`, TEXT))).toEqual([]);
    expect(robotsProblems(answer(`${robots}\nDisallow: /*articles$\nAllow: /my-articles$\n`, TEXT))).toEqual([]);
    expect(robotsProblems(answer(`${robots}\nDisallow: /account/billing\n`, TEXT))).toEqual([`"Disallow: /account/billing" hides /account/billing's noindex header from crawlers`]);
    expect(robotsProblems(answer(`${robots}\nDisallow: /admin/forms/*/answers\n`, TEXT))).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nDisallow: /account\nAllow: /account/\n`, TEXT))).toEqual([`"Disallow: /account" hides /account's noindex header from crawlers`]);
    expect(robotsProblems(answer(`${robots}\nUser-agent: Slurp\nDisallow: /feed\n`, TEXT))).toEqual([`"Disallow: /feed" (User-agent: slurp) hides /feed's noindex header from crawlers`]);
    expect(robotsProblems(answer(robots.replace("Disallow: /api/", ""), TEXT))).toEqual(['no "Disallow: /api/" for User-agent: *']);
    expect(robotsProblems(answer(`User-agent: *\nAllow: /\nUser-agent: Slurp\nDisallow: /api/\nSitemap: ${APP}/sitemap.xml\n`, TEXT))).toEqual(['no "Disallow: /api/" for User-agent: *']);
    expect(robotsProblems(answer(`User-agent: Slurp\nDisallow: /api/\nSitemap: ${APP}/sitemap.xml\n`, TEXT))).toEqual(['no "User-agent: *" group']);
    expect(robotsProblems(answer(siteText("robots.txt", "https://other.test"), TEXT))).toEqual([`no "Sitemap: ${APP}/sitemap.xml" line`]);
    expect(robotsProblems(answer("User-agent: *\nDisallow: /\n", TEXT))).toContain('"Disallow: /" keeps crawlers from /');
    const exempted = `User-agent: *\nDisallow: /api/\nSitemap: ${APP}/sitemap.xml\nDisallow: /\n${["/account", "/my-articles", "/directory", "/feed", "/rooms", "/calendar", "/admin", "/guest", "/booking", "/members", "/review", "/spotlight"].map((p) => `Allow: ${p}`).join("\n")}\n`;
    expect(robotsProblems(answer(exempted, TEXT))).toEqual(['"Disallow: /" keeps crawlers from /']);
    expect(robotsProblems(answer(`${robots}\nDisallow: /about\n`, TEXT))).toEqual(['"Disallow: /about" keeps crawlers from /about']);
    expect(robotsProblems(answer(`${robots}\nDisallow: /my-articles\nAllow: /my-articles$\nAllow: /my-articles/\n`, TEXT))).toEqual([`"Disallow: /my-articles" hides /my-articles?edit=x's noindex header from crawlers`]);
    expect(robotsProblems(answer(robots, { "content-type": "text/html" }))).toEqual(["content-type text/html, want text/plain"]);
  });

  it("passes a sitemap of public pages on the apex, and fails a noindex page, another host or HTML", () => {
    expect(sitemapProblems(answer(sitemap("/", "/about", "/events/a%20b"), XML))).toEqual([]);
    expect(sitemapProblems(answer(sitemap("/", "/about", "/my-articles", "/Account/billing"), XML))).toEqual([
      `<loc>${APP}/my-articles</loc> is a noindex page`, `<loc>${APP}/Account/billing</loc> is a noindex page`,
    ]);
    expect(sitemapProblems(answer(sitemap("/", "/about").replace("<loc>https://", "<loc>https://old."), XML))).toEqual([
      `no <loc>${APP}/</loc>`, "<loc>https://old.thewomenscollective.club/</loc> is not on https://thewomenscollective.club",
    ]);
    expect(sitemapProblems(answer(sitemap("/", "/about", "/feeds"), XML))).toEqual([]);
    const robots = siteText("robots.txt", APP);
    const listed = sitemap("/", "/about", "/faq", "/events/spring-walk");
    expect(sitemapProblems(answer(listed, XML), APP, robots)).toEqual([]);
    expect(sitemapProblems(answer(listed, XML), APP, `${robots}\nUser-agent: Googlebot\nDisallow: /faq\n\nUser-agent: Googlebot\nAllow: /faq$\n`)).toEqual([]);
    expect(sitemapProblems(answer(listed, XML), APP, `${robots}\nUser-agent: Googlebot\nDisallow: /faq\n`)).toHaveLength(1);
    expect(robotsProblems(answer(`${robots}\nUser-agent: Slurp\nDisallow: /feed\n\nUser-agent: Slurp\nAllow: /feed\n`, TEXT))).toEqual([]);
    expect(sitemapProblems(answer(listed, XML), APP, `${robots}\nDisallow: /faq\n`)).toEqual([`<loc>${APP}/faq</loc> is listed, but robots.txt's "Disallow: /faq" keeps crawlers from it`]);
    expect(sitemapProblems(answer(listed, XML), APP, `${robots}\nUser-agent: Bingbot-News\nDisallow: /events/\n`)).toEqual([`<loc>${APP}/events/spring-walk</loc> is listed, but robots.txt's "Disallow: /events/" (User-agent: bingbot-news) keeps crawlers from it`]);
    expect(sitemapProblems(answer(sitemap("/", "/about", "/my-articles?from=email"), XML))).toEqual([`<loc>${APP}/my-articles?from=email</loc> is a noindex page`]);
    expect(sitemapProblems(answer(sitemap("/", "/about").replace("</urlset>\n", ""), XML))).toEqual(["not a well-formed sitemap: want <urlset> of <url><loc>…</loc></url>, closed"]);
    expect(sitemapProblems(answer(sitemap("/", "/about").replace("</url>\n</urlset>", "\n</urlset>"), XML))).toHaveLength(1);
    expect(sitemapProblems(answer(sitemap("/", "/about", "/x").replace(`${APP}/x`, "not a url"), XML))).toEqual(["<loc>not a url</loc> is not an address"]);
    expect(sitemapProblems(answer("<html>PIN</html>", { "content-type": "text/html" }, 401))).toEqual(["status 401, want 200", "content-type text/html, want application/xml", "no <urlset>"]);
  });
});
