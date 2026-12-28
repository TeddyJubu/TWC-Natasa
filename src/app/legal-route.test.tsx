// @vitest-environment jsdom
// The three legal pages: on the canvas frame, indexed, open without the PIN and linked wherever a form or a checkout
// refers to them; and, while the owner or a lawyer still owes a passage, honest about it: the page says it is a draft
// and every gap and every section to approve is marked where it stands (docs/LEGAL-PAGES-REQUIRED.md).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";
import { INDEXED } from "./seo";
import { AppFooter } from "./layout/AppLayout";
import { LEGAL_DOCS, openItems, type LegalDoc } from "@/features/legal/content";
import { LEGAL_PAGES, legalHead } from "@/features/legal/pages";
import { LegalNote } from "@/features/legal/LegalNote";
import { LegalPage } from "@/features/legal/LegalPage";
import { OPEN_PAGES } from "@/server/pin-open";
import { siteText } from "@/server/site-text";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Privacy } from "@/routes/privacy";
import { Route as Terms } from "@/routes/terms";
import { Route as Conduct } from "@/routes/code-of-conduct";
import { ContactForm } from "@/features/contact/ContactForm";
import { PartnershipForm } from "@/features/contact/PartnershipForm";
import { EventRequestForm } from "@/features/contact/EventRequestForm";

afterEach(cleanup);

type AnyRoute = { options: { component?: unknown; head?: unknown } };
const show = (route: AnyRoute) => {
  const Page = route.options.component as React.ComponentType;
  return renderWithQueries(<Page />);
};
const read = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const main = () => screen.getByRole("main");
const numbered = () => within(main()).getAllByRole("heading", { level: 2 }).filter((h) => /^\d{2} /.test(h.textContent ?? ""));

const pages = [["/privacy", Privacy], ["/terms", Terms], ["/code-of-conduct", Conduct]] as const;

describe.each(pages)("%s", (path, route) => {
  const doc = LEGAL_DOCS[path];

  it("has its own title and description, is indexed, and opens without the PIN", () => {
    const meta = (route.options.head as unknown as () => { meta: Record<string, string>[] })().meta;
    expect(meta).toEqual(legalHead(path).meta);
    expect(meta.find((m) => m.title)?.title).toMatch(/— The Women’s Collective$/);
    expect(meta.find((m) => m.name === "description")?.content).toBeTruthy();
    expect(meta.some((m) => m.name === "robots")).toBe(false);
    expect(INDEXED.has(path)).toBe(true); // /sitemap.xml lists INDEXED (src/server/sitemap.ts)
    expect(OPEN_PAGES.has(path)).toBe(true);
  });

  it("is one main#main with one h1, then numbered sections, with no skipped levels", () => {
    show(route);
    expect(main().id).toBe("main");
    expect(within(main()).getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([doc.title]);
    expect(numbered().map((h) => Number.parseInt(h.textContent!))).toEqual(doc.sections.map((_, i) => i + 1));
    expectNoSkippedHeadings(main());
  });

  it("links the three documents, marking this one as the current page", () => {
    show(route);
    const tabs = within(screen.getByRole("navigation", { name: "Legal documents" })).getAllByRole("link");
    expect(tabs.map((a) => a.getAttribute("href"))).toEqual(LEGAL_PAGES.map((p) => p.to));
    expect(tabs.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("href"))).toEqual([path]);
  });

  it("lists every section under “On this page”, each link landing on its own section", () => {
    show(route);
    const links = within(screen.getByRole("navigation", { name: "On this page" })).getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(doc.sections.map((s) => "#" + s.id));
    for (const a of links) expect(document.getElementById(a.getAttribute("href")!.slice(1))?.tagName).toBe("SECTION");
    expect(new Set(doc.sections.map((s) => s.id)).size).toBe(doc.sections.length);
  });

  it("marks every passage still to come and every section to approve, and says it is a draft", () => {
    show(route);
    const items = openItems(doc);
    expect(items.length).toBeGreaterThan(0);
    expect(screen.getByRole("heading", { name: "Draft, not in effect" })).toBeTruthy();
    for (const s of doc.sections) {
      const text = document.getElementById(s.id)!.textContent!;
      const mine = items.filter((i) => i.section === s.title);
      expect(/Draft for (the owner|a lawyer) to approve/.test(text), s.title).toBe(mine.some((i) => i.kind === "approve"));
      for (const i of mine.filter((x) => x.kind === "supply")) {
        expect(text).toContain(`Still to come from ${i.who === "owner" ? "the owner" : "a lawyer"}`);
        expect(text).toContain(i.what);
      }
    }
  });

  it("has no bracket, template box or placeholder, and none of the first drafts' false claims", () => {
    show(route);
    expect(main().textContent).not.toMatch(/[[\]]|TEMPLATE|TODO|TBD|e\.g\./);
    expect(main().textContent).not.toMatch(/no contact or partnership form|No newsletter platform|Membership is free|within two weeks|Facebook group|3-month minimum|second factor/i);
  });
});

describe("a finished document", () => {
  it("drops the draft notice and every mark once nothing is owed", () => {
    const doc: LegalDoc = { ...LEGAL_DOCS["/terms"], sections: [{ id: "one", toc: "One", title: "One", blocks: [{ p: "Approved words." }] }] };
    expect(openItems(doc)).toEqual([]);
    renderWithQueries(<LegalPage path="/terms" doc={doc} />);
    expect(main().textContent).toContain("Approved words.");
    expect(main().textContent).not.toMatch(/Draft|Still to come/);
  });
});

describe("the privacy policy", () => {
  it("names every outside service the site gives personal data to", () => {
    const text = JSON.stringify(LEGAL_DOCS["/privacy"]);
    for (const service of ["Beehiiv", "Cloudflare", "Google", "OpenFreeMap", "Fireworks AI", "Anthropic", "Stripe", "Luma", "Cal", "Apple", "Mozilla", "Microsoft"]) expect(text, service).toContain(service);
  });
});

describe("where the pages are linked", () => {
  const POLICY = ["/privacy"];
  const hrefs = (el: Element) => [...el.querySelectorAll("a")].map((a) => a.getAttribute("href"));

  it("the footer's Small print links all three", () => {
    render(<AppFooter />);
    const links = within(screen.getByRole("navigation", { name: "Legal" })).getAllByRole("link");
    expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([...LEGAL_PAGES.map((p) => [p.label, p.to]), ["How we use Google data", "/google-data"]]);
  });

  it("a note opens each in a new tab, so a half-filled form stays, and never says she agrees", () => {
    const { container } = render(<LegalNote pages={["/privacy", "/terms", "/code-of-conduct"]} />);
    for (const a of container.querySelectorAll("a")) expect(a.getAttribute("target")).toBe("_blank");
    expect(container.textContent).toMatch(/^See our privacy policy.*, terms of membership.* and code of conduct/);
    expect(container.textContent).not.toMatch(/agree|accept/i);
  });

  it.each([["contact", () => <ContactForm />], ["partnership", () => <PartnershipForm interest={null} onInterest={() => {}} />], ["event request", () => <EventRequestForm kind="event_host" />]] as const)("the %s form's consent, its statement unchanged, links the privacy policy", (_, Form) => {
    const { container } = renderWithQueries(<Form />);
    const label = [...container.querySelectorAll("label")].find((l) => l.textContent!.includes("hold these details"))!;
    expect(label.textContent).toMatch(/^I’m happy for The Women’s Collective to hold these details in order to reply\. Nothing is added to any mailing list\. See our privacy policy/);
    expect(hrefs(label)).toEqual(POLICY);
  });

  // The other places sit behind a step, a session or a server answer; their own tests draw them, so the note is read here.
  it.each([
    ["src/features/newsletter/NewsletterSignup.tsx", '["/privacy"]'],
    ["src/features/applications/ApplicationForm.tsx", '["/privacy", "/terms", "/code-of-conduct"]'],
    ["src/routes/join_.pay.tsx", '["/terms", "/privacy"]'],
    ["src/features/tickets/GetTickets.tsx", '["/terms", "/privacy"]'],
    ["src/routes/_authenticated/account_.billing.tsx", '["/terms", "/privacy"]'],
  ])("%s carries the note", (file, list) => {
    expect(read(file)).toContain(`<LegalNote pages={${list}} />`);
  });

  it("llms.txt lists them", () => {
    const text = siteText("llms.txt", "https://club.test");
    for (const { to } of LEGAL_PAGES) expect(text).toContain(`https://club.test${to})`);
  });
});
