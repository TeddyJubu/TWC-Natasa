// @vitest-environment jsdom
// The legal pages: restored as a draft on today's frame, every fact only the owner or an attorney can give comes from
// facts.ts, a section waiting on a null fact is left out, and nothing indexes or links the pages until every fact
// is answered (docs/LEGAL-PAGES-REQUIRED.md).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { INDEXED } from "./seo";
import { AppFooter } from "./layout/AppLayout";
import { FACTS, LEGAL_LIVE, LEGAL_PAGES, missingFacts, type LegalFacts } from "@/features/legal/facts";
import { buildConduct, buildPrivacy, buildTerms, type LegalDoc } from "@/features/legal/content";
import { LegalPage } from "@/features/legal/LegalPage";
import { siteText } from "@/server/site-text";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Privacy } from "@/routes/privacy";
import { Route as Terms } from "@/routes/terms";
import { Route as Conduct } from "@/routes/code-of-conduct";
import { ContactForm } from "@/features/contact/ContactForm";
import { PartnershipForm } from "@/features/contact/PartnershipForm";

afterEach(cleanup);

type AnyRoute = { options: { component?: unknown; head?: unknown } };
const meta = (route: AnyRoute) => (route.options.head as () => { meta: Record<string, string>[] })().meta;
const show = (route: AnyRoute) => {
  const Page = route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};
const text = () => screen.getByRole("main").textContent ?? "";
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const PATHS: readonly string[] = LEGAL_PAGES.map((p) => p.to);

const pages = [
  ["/privacy", Privacy, "What we hold, and why", "Privacy Policy — The Women’s Collective"],
  ["/terms", Terms, "Terms of membership", "Terms of Membership — The Women’s Collective"],
  ["/code-of-conduct", Conduct, "What we expect of each other", "Code of Conduct — The Women’s Collective"],
] as const;

describe.each(pages)("%s", (path, route, h1, title) => {
  it("has its own title and description, and is noindex and unindexed while a fact is missing", () => {
    expect(meta(route)).toContainEqual({ title });
    expect(meta(route).find((m) => m.name === "description")?.content).toBeTruthy();
    expect(meta(route).some((m) => m.name === "robots" && m.content === "noindex")).toBe(!LEGAL_LIVE);
    expect(INDEXED.has(path)).toBe(LEGAL_LIVE);
  });

  it("is one main#main with tabs, one h1, then numbered sections, with no skipped levels", () => {
    show(route);
    const main = screen.getByRole("main");
    expect(main.id).toBe("main");
    expect(within(main).getByRole("heading", { level: 1 }).textContent).toBe(h1);
    const sections = within(main).getAllByRole("heading", { level: 2 }).filter((h) => /^\d{2} /.test(h.textContent ?? ""));
    expect(sections.length).toBeGreaterThan(2);
    expect(sections.map((h) => Number.parseInt(h.textContent!))).toEqual(sections.map((_, i) => i + 1));
    expectNoSkippedHeadings(main);
  });

  it("tabs between the three documents, marking this one as the current page", () => {
    show(route);
    const tabs = within(screen.getByRole("navigation", { name: "Legal documents" })).getAllByRole("link");
    expect(tabs.map((a) => a.getAttribute("href"))).toEqual(PATHS);
    expect(tabs.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href"))).toEqual([path]);
  });

  it("lists every section under “On this page”, each link landing on its section", () => {
    show(route);
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(links.length).toBe(screen.getAllByRole("heading", { level: 2 }).filter((h) => /^\d{2} /.test(h.textContent ?? "")).length);
    for (const link of links) {
      const target = document.getElementById(link.getAttribute("href")!.replace(/^#/, ""));
      expect(target?.tagName, link.textContent!).toBe("SECTION");
    }
  });

  it("has no bracket, template box or placeholder, and says it is a draft while a fact is missing", () => {
    show(route);
    expect(text()).not.toMatch(/[[\]]|TEMPLATE|TODO|TBD|e\.g\./);
    expect(!!screen.queryByRole("heading", { name: "Draft, not in effect" })).toBe(!LEGAL_LIVE);
  });
});

// Every fact answered, as an attorney-reviewed launch would have them (test data only).
const COMPLETE: LegalFacts = {
  entityName: "Entity Name LLC", entityType: "a not-for-profit corporation", entityState: "Statehood",
  noticeAddress: "1 Notice Street", serverHost: "Host Co", privacyEmail: "privacy@example.test", conductEmail: "conduct@example.test",
  memberGeography: "Geography words.", minimumAge: 21, retentionDeclined: "Declined words.", retentionFormerMembers: "Former words.",
  retentionMessages: "Message words.", retentionFormAnswers: "Answer words.", retentionEvents: "Event words.", responseTime: "45 days",
  internalAccess: ["Access one.", "Access two."], otherSharing: "Sharing words.", photoPolicy: "Photo words.", feeAndRefunds: "Fee words.",
  headshotCost: "Headshot words.", membershipEnding: "Ending words.", postsOwnership: "Ownership words.", eventRules: "Event rule words.",
  governingLaw: "Law words.", conductRules: ["Rule one.", "Rule two."], reportHandlers: "Handler words.", conductOutcomes: "Outcome words.",
  appeal: "Appeal words.", liability: "Liability words.", indemnity: "Indemnity words.", disputes: "Dispute words.",
  privacyLaw: "Privacy law words.", attorneyReview: { name: "Counsel", date: "1 January 2027" }, effectiveDate: "2 January 2027",
};
const EMPTY = Object.fromEntries(Object.keys(COMPLETE).map((k) => [k, null])) as unknown as LegalFacts;
const builders = [["privacy", buildPrivacy], ["terms", buildTerms], ["code of conduct", buildConduct]] as const;
const all = (doc: LegalDoc) => JSON.stringify(doc.sections);

describe("facts.ts", () => {
  it("has exactly the facts the test's complete set names, and LEGAL_LIVE only when none is null", () => {
    expect(Object.keys(FACTS).sort()).toEqual(Object.keys(COMPLETE).sort());
    expect(missingFacts(COMPLETE)).toEqual([]);
    expect(LEGAL_LIVE).toBe(missingFacts().length === 0);
  });

  it.each(builders)("%s: with every fact answered, no section is left out", (_, build) => {
    expect(build(COMPLETE).omitted).toEqual([]);
  });

  it("every fact a page shows appears in some page once answered (attorneyReview is a gate only)", () => {
    const pagesText = builders.map(([, build]) => all(build(COMPLETE))).join(" ") + builders.map(([, build]) => build(COMPLETE).effectiveDate).join(" ");
    for (const [key, value] of Object.entries(COMPLETE)) {
      if (key === "attorneyReview") continue;
      for (const part of [value].flat()) expect(pagesText, key).toContain(String(part));
    }
  });

  it.each(builders)("%s: with no fact answered, no answer text is shown and the sections left out are named", (_, build) => {
    const doc = build(EMPTY);
    expect(doc.omitted.length).toBeGreaterThan(0);
    for (const value of Object.values(COMPLETE)) for (const part of [value].flat()) expect(all(doc)).not.toContain(String(part));
  });

  it("the draft notice names the sections a page leaves out", () => {
    const doc = buildPrivacy(EMPTY);
    renderWithQueries(<LegalPage doc={doc} path="/privacy" />);
    const note = screen.getByRole("note");
    for (const o of doc.omitted) expect(note.textContent).toContain(o.title);
  });

  it("the privacy policy states what the system does today, not the old drafts' claims", () => {
    const t = all(buildPrivacy(EMPTY));
    for (const named of ["Beehiiv", "Cloudflare Email Sending", "Cloudflare R2", "OpenFreeMap", "Google", "Luma", "Partiful", "Anthropic", "Better Stack", "Cal", "__Secure-better-auth.session_token", "twc_pin", "30 days", "deleted after 31"]) {
      expect(t, named).toContain(named);
    }
    for (const gone of ["There’s no contact or partnership form", "No newsletter platform", "Membership is free", "two weeks", "Facebook", "Hostinger", "public card"]) {
      expect(t, gone).not.toContain(gone);
    }
  });
});

describe("publish guard: nothing indexes or links the legal pages until every fact is answered", () => {
  // The sitemap lists INDEXED first; src/app/sitemap.test.ts checks the legal paths there (node:sqlite needs Node's env).
  it("INDEXED", () => {
    for (const path of PATHS) expect(INDEXED.has(path)).toBe(LEGAL_LIVE);
  });

  it("the footer, on full and bare chrome", () => {
    for (const bare of [false, true]) {
      render(<AppFooter bare={bare} />);
      expect(!!screen.queryByRole("navigation", { name: "Legal" })).toBe(LEGAL_LIVE);
      const hrefs = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
      for (const path of PATHS) expect(hrefs.includes(path)).toBe(LEGAL_LIVE);
      cleanup();
    }
  });

  it("the contact and partnership consent sentences", () => {
    for (const Form of [ContactForm, PartnershipForm]) {
      renderWithQueries(<Form send={async () => {}} />);
      expect(!!screen.queryByRole("link", { name: "privacy policy" })).toBe(LEGAL_LIVE);
      cleanup();
    }
  });

  it("llms.txt lists the pages only once they are live", () => {
    const llms = siteText("llms.txt", "https://club.test");
    for (const path of PATHS) expect(llms.includes(path + ")")).toBe(LEGAL_LIVE);
  });

  // Every other mention of the three paths in the app is a gated one, listed here.
  it("no file outside the gated places names a legal path", () => {
    const GATED = new Set([
      "src/features/legal/facts.ts", "src/features/legal/content.ts", "src/routes/privacy.tsx", "src/routes/terms.tsx",
      "src/routes/code-of-conduct.tsx", "src/routes/faq.tsx", "src/routes/contact.tsx", "src/routes/fellowship.tsx",
      "src/features/contact/ContactForm.tsx", "src/features/contact/PartnershipForm.tsx", "src/routeTree.gen.ts",
    ]);
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : [];
    });
    const naming = files("src").filter((f) => !GATED.has(f) && /["'\x60](\/privacy|\/terms|\/code-of-conduct)\b/.test(read(f)));
    expect(naming).toEqual([]);
    for (const f of GATED) if (!f.includes("/legal/") && !/routes\/(privacy|terms|code-of-conduct)|routeTree/.test(f)) expect(read(f), f).toMatch(/LEGAL_LIVE/);
  });

  it("switches every gate on together once LEGAL_LIVE is true", async () => {
    vi.resetModules();
    vi.doMock("@/features/legal/facts", async (orig) => ({ ...(await orig<object>()), LEGAL_LIVE: true }));
    const seo = await import("./seo");
    const heads = await import("@/features/legal/heads");
    const layout = await import("./layout/AppLayout");
    for (const path of PATHS) expect(seo.INDEXED.has(path)).toBe(true);
    expect(heads.legalHead(heads.legalHeads.privacy).meta.some((m) => "name" in m && m.name === "robots")).toBe(false);
    render(<layout.AppFooter />);
    expect(within(screen.getByRole("navigation", { name: "Legal" })).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(PATHS);
    vi.doUnmock("@/features/legal/facts");
  });
});
