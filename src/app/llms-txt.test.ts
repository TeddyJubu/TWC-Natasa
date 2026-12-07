// llms.txt and llms-full.txt (src/server/site-text/, served on APP_URL's origin): links only to indexed public pages on the site's origin, and the FAQ in the full
// file is word for word the one on /faq, so neither can drift into facts the site doesn't state.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INDEXED } from "./seo";
import { LEGAL_LIVE } from "@/features/legal/facts";
import { siteText } from "@/server/site-text";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
const SITE = "https://club.test";
const links = (text: string) => [...text.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]);
const OWN_FILES = new Set(["/llms.txt", "/llms-full.txt", "/sitemap.xml"]);

describe.each(["llms.txt", "llms-full.txt"] as const)("%s", (file) => {
  const text = siteText(file, SITE);

  it("starts with the site's name as its one h1 and a summary blockquote", () => {
    expect(text.startsWith("# The Women’s Collective\n\n> ")).toBe(true);
    expect(text.match(/^# /gm)).toHaveLength(1);
  });

  it("links only to indexed public pages (and these files) on the site's origin", () => {
    expect(SITE).toMatch(/^https:\/\//);
    const found = links(text);
    expect(found.length).toBeGreaterThan(0);
    for (const href of found) {
      expect(href.startsWith(`${SITE}/`)).toBe(true);
      const path = href.slice(SITE.length);
      expect(INDEXED.has(path) || OWN_FILES.has(path)).toBe(true);
      expect(path).not.toMatch(/^\/(auth|account|admin|directory|feed)(\/|$)/);
    }
  });
});

describe("llms-full.txt's questions", () => {
  // Each { q, a, link? } in faq.tsx's FAQ_GROUPS, rendered the way llms-full.txt writes it.
  // An answer marked `policy: true` ends with faq.tsx's POLICY sentence once the legal pages are live (LEGAL_LIVE).
  const faq = [...read("src/routes/faq.tsx").matchAll(/\{ q: "([^"]+)", a: "([^"]+)"(?:, link: \{ text: "([^"]+)", to: "([^"]+)", after: "([^"]*)" \})?(, policy: true)? \}/g)];
  const full = siteText("llms-full.txt", SITE);

  it("are every FAQ question with its answer word for word", () => {
    expect(faq.length).toBeGreaterThanOrEqual(10);
    for (const [, q, a, text, to, after, policy] of faq) {
      const answer = text ? `${a}[${text}](${SITE}${to})${after}`
        : policy && LEGAL_LIVE ? `${a} The full story is in our [privacy policy](${SITE}/privacy).` : a;
      expect(full).toContain(`### ${q}\n\n${answer}\n`);
    }
    expect(full.match(/^### /gm)).toHaveLength(faq.length);
  });
});
