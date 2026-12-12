import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { rewritePage } from "@/server/coming-soon";
import { BROWSER_HEADERS, FRONT_SCRIPT_PATHS, frontProblems, hint, injectionProblems, KNOWN_HOSTS, nonceProblems, openHomeProblems } from "../../scripts/smoke-cutover";

// GAP-1: an edge-injected SEO-spam script appended before </body> must fail the smoke, on the app's pages (nonce CSP)
// and on pages with no nonce (the PIN page).
const csp = "default-src 'self'; script-src 'self' 'nonce-n0Nc3'; object-src 'none'";
const injected = `<script>(function(){ var h6=document.createElement('h6');
  h6.innerHTML='Betaflight <a href="https://betaflight.uk.com">x</a> <a href=\\"https://convertmaister.com/\\">y</a>';
  document.body.appendChild(h6);})();</script>`;

describe("smoke-cutover injectionProblems", () => {
  it("passes the app's own page: nonce'd bootstrap, assets, JSON-LD and known links", () => {
    const html = `<link rel="stylesheet" href="/assets/app.css"><script nonce="n0Nc3">$_TSR={}</script>
      <script type="module" src="/assets/main.js"></script><script type="application/ld+json">{"@context":"https://schema.org"}</script>
      <a href="https://www.instagram.com/x">ig</a><a href="https://natasatuohy.com">n</a>
      <a href="https://new.thewomenscollective.club/about">a</a><a href="mailto:hi@x.test">m</a>
      <svg xmlns="http://www.w3.org/2000/svg"></svg>`;
    expect(injectionProblems(html, csp)).toEqual([]);
  });

  it("passes a static page with no scripts and no nonce", () => {
    expect(injectionProblems(`<a href="/join">Join</a>`, null)).toEqual([]);
  });

  it("flags the injected script and both spam hosts, with or without a nonce in the CSP", () => {
    for (const header of [csp, null]) {
      const problems = injectionProblems(`<main>hi</main>${injected}</body>`, header);
      expect(problems).toHaveLength(3);
      expect(problems.join("\n")).toMatch(/inline <script> is not the app's bootstrap/);
      expect(problems.join("\n")).toMatch(/betaflight\.uk\.com/);
      expect(problems.join("\n")).toMatch(/convertmaister\.com/);
    }
  });

  it("flags an inline script on a page whose CSP has no nonce, even one that looks like ours", () => {
    expect(injectionProblems(`<script nonce="n0Nc3">a()</script>`, null)).toHaveLength(1);
  });

  it("flags an external script, an iframe and a form to an unknown host, once per host", () => {
    const html = `<script src="https://cdn.evil.test/a.js"></script><iframe src="https://evil.test/f"></iframe>
      <form action="https://collect.example/x"></form><img src="https://evil.test/p.gif">`;
    expect(injectionProblems(html, csp)).toEqual([
      "links to unknown host cdn.evil.test",
      "links to unknown host evil.test",
      "links to unknown host collect.example",
    ]);
  });

  it("counts a subdomain of a known host as known, not a look-alike, and takes extra hosts", () => {
    expect(injectionProblems(`<a href="https://tiles.openfreemap.org/x">t</a>`, csp)).toEqual([]);
    expect(injectionProblems(`<a href="https://thewomenscollective.club.evil.test/">x</a>`, csp)).toHaveLength(1);
    expect(injectionProblems(`<a href="https://fonts.example/">f</a>`, csp, ["fonts.example"])).toEqual([]);
  });

  it("flags protocol-relative links and scripts to an unknown host", () => {
    expect(injectionProblems(`<a href="//evil.test/">x</a><script src="//cdn.evil.test/a.js"></script>`, csp)).toEqual([
      "links to unknown host evil.test",
      "links to unknown host cdn.evil.test",
    ]);
    expect(injectionProblems(`<a href="//new.thewomenscollective.club/about">a</a><a href="/join">j</a>`, csp)).toEqual([]);
  });

  // Cloudflare's Email Obfuscation, as it was on every page on 2026-12-07 (SYE-53): same-origin, so the CSP let it run.
  const emailDecode = `<script data-cfasync="false" src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"></script>`;

  it("flags a same-origin script outside the app's /assets/, such as Cloudflare's email decoder, on either host", () => {
    const page = `<script type="module" src="/assets/main.js"></script>${emailDecode}<script nonce="n0Nc3">$_TSR={}</script>`;
    expect(injectionProblems(page, csp)).toEqual([`<script src="/cdn-cgi/scripts/5c5dd728/cloudflare-static/email-decode.min.js"> is not the site's own script`]);
    expect(injectionProblems(`<script src="https://new.thewomenscollective.club/cdn-cgi/x.js"></script>`, csp)).toHaveLength(1);
    expect(injectionProblems(`<script src="/elsewhere.js"></script>`, csp)).toHaveLength(1);
    expect(injectionProblems(`<script src="/__soon/site.js?v=20261130"></script>${emailDecode}`, csp, KNOWN_HOSTS, [], FRONT_SCRIPT_PATHS)).toHaveLength(1);
    expect(injectionProblems(`<script src="/__soon/site.js?v=20261130"></script>`, csp, KNOWN_HOSTS, [], FRONT_SCRIPT_PATHS)).toEqual([]);
    expect(injectionProblems(`<script src="/__soon/site.js"></script>`, csp)).toHaveLength(1);
    expect(injectionProblems(`<script src="/site.js"></script>`, csp, KNOWN_HOSTS, [], FRONT_SCRIPT_PATHS)).toHaveLength(1);
  });

  it("reads a script's host as the browser does, backslashes included", () => {
    expect(injectionProblems(`<script src="https:\\\\evil.test/x.js"></script>`, csp)).toEqual(["links to unknown host evil.test"]);
    expect(injectionProblems(`<script src="https:\\\\www.instagram.com/x.js"></script>`, csp)).toEqual([]);
  });

  it("lets a no-nonce static page keep its own listed inline scripts, by body hash, and nothing else", () => {
    const body = "  console.log('ours')\n";
    const hash = createHash("sha256").update(body.trim()).digest("hex");
    expect(injectionProblems(`<script>${body}</script>`, null, KNOWN_HOSTS, [hash])).toEqual([]);
    expect(injectionProblems(`<script>${body}</script>${injected}`, null, KNOWN_HOSTS, [hash])).toHaveLength(3);
    // A nonce page's scripts must carry the nonce; a listed hash doesn't excuse them.
    expect(injectionProblems(`<script>${body}</script>`, csp, KNOWN_HOSTS, [hash])).toHaveLength(1);
    // An unclosed injected script still counts.
    expect(injectionProblems(`<script>${body}</script><script>evil()`, null, KNOWN_HOSTS, [hash])).toHaveLength(1);
  });

  // The coming-soon front as the PIN gate serves it on the apex (PIN_COMING_SOON=on): the repository's pages, rewritten
  // by the gate's own rewritePage (their files under /__soon/, their inline script given the response's nonce).
  const asServed = (file: string) =>
    rewritePage(readFileSync(`${import.meta.dirname}/../../deploy/apex-coming-soon/${file}`, "utf8"), "n0Nc3", "https://thewomenscollective.club");

  for (const file of ["index.html", "constellations/index.html"]) {
    it(`passes the coming-soon front's ${file} as the gate serves it, and flags the injection appended to it`, () => {
      const html = asServed(file);
      expect(nonceProblems(html, csp)).toEqual([]);
      expect(frontProblems(html)).toEqual([]);
      expect(injectionProblems(html, csp, KNOWN_HOSTS, [], FRONT_SCRIPT_PATHS)).toEqual([]);
      expect(injectionProblems(html.replace("</body>", `${injected}</body>`), csp, KNOWN_HOSTS, [], FRONT_SCRIPT_PATHS)).toHaveLength(3);
    });
  }

  it("tells the front from the PIN page and from a page with more inline scripts", () => {
    const front = asServed("index.html");
    expect(frontProblems('<form action="/__pin" method="post"></form>')).toEqual([
      'no <script src="/__soon/site.js…">: not the coming-soon front',
      "a PIN form: the PIN page, not the front (PIN_COMING_SOON=on?)",
      "0 inline scripts, want the front's one",
    ]);
    expect(frontProblems(front.replace("</body>", "<script>evil()</script></body>"))).toEqual(["2 inline scripts, want the front's one"]);
  });

  it("tells the open home (PIN_COMING_SOON=home) from the front, the PIN page and a page with a member on it", () => {
    const home = '<html><body><h1>Find your people.</h1><script src="/assets/index-a1.js"></script><script nonce="n">$_TSR={pinless:!0}</script></body></html>';
    expect(openHomeProblems(home)).toEqual([]);
    expect(openHomeProblems(asServed("index.html"))).toContain("loads /__soon/: the coming-soon front, not the app's page (PIN_COMING_SOON=home?)");
    expect(openHomeProblems('<form action="/__pin"></form>')).toContain("a PIN form: the PIN page, not the app's page (PIN_COMING_SOON=home?)");
    expect(openHomeProblems(home.replace("pinless:!0", "pinless:!1"))).toEqual(["not marked pinless: her browser would ask the server for what the PIN keeps shut"]);
    expect(openHomeProblems(home.replace("</body>", '<img src="/media/roster/ana.webp"></body>'))).toEqual(["a roster portrait: a member on the page a visitor without the PIN reads"]);
  });

  // 2026-12-11 (TWCN-22 edge inventory, finding 3): Cloudflare Web Analytics is injected, carrying the page's nonce, only
  // into an answer to a client that accepts HTML. The scan asks as a browser does and reports it until the owner decides.
  it("asks as a browser does, and reports Cloudflare's analytics beacon with the decision it waits on", () => {
    expect(BROWSER_HEADERS.accept).toMatch(/^text\/html/);
    expect(BROWSER_HEADERS["user-agent"]).toMatch(/Mozilla\/5\.0/);
    const beacon = `<script defer src="https://static.cloudflareinsights.com/beacon.min.js/vcd15cbe" nonce="n0Nc3" data-cf-beacon='{"token":"x"}'></script>`;
    const problems = injectionProblems(`<main>hi</main>${beacon}</body>`, csp);
    expect(problems).toEqual(["links to unknown host static.cloudflareinsights.com"]);
    expect(hint(problems[0])).toMatch(/owner decides/);
    expect(hint("links to unknown host evil.test")).toBe("");
    expect(KNOWN_HOSTS.some((h) => h.includes("cloudflareinsights"))).toBe(false);
  });
});
