// @vitest-environment jsdom
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { isRedirect } from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { queryDefaults } from "@/app/query-defaults";
import { Refusal } from "@/app/refusal";
import { chooseValue, renderWithQueries, selectOptions } from "@/test/dom";
import { fake } from "@/test/fake-fns";
import { FORM_CHANGED, SHEET_CHANGED } from "@/features/forms/patch";

vi.mock("@/features/admin/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/app/api", async () => (await import("@/test/fake-fns")).fakeApi);
const emailApproval = vi.fn(async (_id: string) => ({ queued: true }) as { queued: true } | { queued: false; reason: string });
vi.mock("@/features/admin/approval-email", () => ({ emailApproval: (id: string) => emailApproval(id) }));
const navigate = vi.hoisted(() => vi.fn());
// The unsaved-changes guard (audit A-48; its own test is src/app/layout/unsaved-guard.test.tsx): what each editor tells it.
const guard = vi.hoisted(() => vi.fn<(dirty: boolean, what: string) => void>());
vi.mock("@/app/layout/unsaved-guard", () => ({ useUnsavedGuard: guard }));
vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs, useNavigate: () => navigate }));
vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/member-links/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/forms-state/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/form-copy/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/badges/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/lexicon/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { Route as GuardRoute } from "@/routes/_authenticated/_admin/route";
import { Route } from "@/routes/_authenticated/_admin/admin";
import { Route as FormsRoute } from "@/routes/_authenticated/_admin/admin_.forms.index";
import { Route as SectionRoute } from "@/routes/_authenticated/_admin/admin_.$section";
import { ADMIN_SECTIONS, type AdminSection } from "@/app/layout/shell-nav";
import {
  ActivityPanel, AdminSearch, ApplicationsPanel, BookingsPanel, InboxPanel, MemberReviewsPanel, MembersPanel,
  NeighborhoodsPanel, NewsletterPanel, SpotlightPanel,
} from "@/features/admin/panels";
import { HOME_EVENTS } from "@/features/admin/home/Week";
import { adminHome } from "@/showcase/admin-fixtures";
import { Route as FormRoute } from "@/routes/_authenticated/_admin/admin_.forms.$formId";

const Page = Route.options.component as React.ComponentType;
const SectionPage = SectionRoute.options.component as React.ComponentType;
/** One section's page at /admin/<section>. */
const sectionPage = (section: AdminSection) => {
  vi.spyOn(SectionRoute, "useParams").mockReturnValue({ section } as never);
  vi.spyOn(SectionRoute, "useSearch").mockReturnValue({});
  return SectionPage;
};
/**
 * Every admin card in one tree, sharing one search box, so a card's own behaviour can be tested without its page frame
 * (each card is its own page at /admin/<section>; the page tests below cover that frame).
 */
function AllPanels() {
  const [query, setQuery] = React.useState("");
  return (
    <>
      <AdminSearch value={query} onChange={setQuery} />
      <InboxPanel query={query} /><ApplicationsPanel query={query} /><MembersPanel query={query} /><NewsletterPanel query={query} />
      <ActivityPanel /><MemberReviewsPanel /><SpotlightPanel /><NeighborhoodsPanel /><BookingsPanel />
    </>
  );
}
const FormsPage = FormsRoute.options.component as React.ComponentType;
const FormPage = FormRoute.options.component as React.ComponentType;
for (const r of [Route, FormsRoute, FormRoute, SectionRoute]) vi.spyOn(r, "useRouteContext").mockReturnValue({ user: { id: "admin1", email: "natasa@x.test", name: "Natasa Admin" } } as never);
afterEach(() => {
  cleanup();
  fake.reset();
  emailApproval.mockClear();
});

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

const member = (id: string, full_name: string, over: Record<string, unknown> = {}) => ({
  id, full_name, status: "approved", directory_visible: true, public_profile: false, directory_public: false, catalogue_number: 3,
  role_title: "", business: "", neighborhood: "Astoria", specialty: "", bio: "", looking_for: "", website: "",
  avatar_path: null, member_since: null, created_at: "", updated_at: "", email: null, applicationEmail: null, newsletter: null, applications: 0, waiting_photos: [], ...over,
});
const members = [member("admin-1", "Natasa Admin"), member("u1", "Rosa Diaz", { email: "rosa@x.test" })];

const application = (id: string, full_name: string, over: Record<string, unknown> = {}) => ({
  id, full_name, email: `${id}@x.test`, neighborhood: "Astoria", status: "pending", user_id: null,
  created_at: "2026-11-01T15:00:00Z", reviewed_at: null, reviewed_by: null, closed_as: null, closed_at: null, closed_by: null,
  answers: { industry: ["Food"] }, duplicate: null, ...over,
});

/** An application closed as a duplicate (0028): still pending on file. */
const CLOSED = { closed_as: "duplicate", closed_at: "2026-12-05T12:00:00Z", closed_by: "admin-1" };

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));
vi.mock("@/app/layout/confirm", async (orig) => ({
  ...(await orig<typeof import("@/app/layout/confirm")>()),
  askConfirm: (message: string) => Promise.resolve(confirm(message)),
}));

describe("_admin guard", () => {
  const beforeLoad = () => (GuardRoute.options.beforeLoad as (ctx: unknown) => Promise<unknown>)({ context: { queryClient: new QueryClient({ defaultOptions: { queries: { ...queryDefaults.queries, retryDelay: 0 } } }) } });
  const redirectsToAccount = async () => {
    const thrown = await beforeLoad().then(() => null, (e: unknown) => e);
    expect(isRedirect(thrown)).toBe(true);
    expect((thrown as { options: { to: string } }).options.to).toBe("/account");
  };

  it("resolves when the viewer is an admin", async () => {
    fake.results = [{ signedIn: true, member: true, admin: true }];
    await expect(beforeLoad()).resolves.toBeUndefined();
    expect(fake.calls).toEqual([["viewerFn"]]);
  });

  it("redirects to /account when the viewer is not an admin", async () => {
    fake.results = [{ signedIn: true, member: true, admin: false }];
    await redirectsToAccount();
  });

  it("redirects to /account when the check errors, after one more try", async () => {
    fake.results = [new Error("offline"), new Error("offline")];
    await redirectsToAccount();
    expect(fake.calls).toEqual([["viewerFn"], ["viewerFn"]]);
  });

  it("redirects for anything but exactly true", async () => {
    fake.results = [{ signedIn: true, member: true, admin: "true" }];
    await redirectsToAccount();
  });
});

const FETCH = Symbol("fetch");
type AdminKey = "inbox" | "applications" | "members" | "imported-members" | "neighborhoods" | "bookings" | "events" | "review-links" | "spotlight-links" | "reviews" | "review-history" | "spotlights" | "forms-state" | "form-responses" | "notes" | "actions" | "logged-actions" | "newsletter" | "counts" | "decision-mails" | "standings" | "registered-2026" | "activity" | "home";
/** The sidebar's counts (adminCountsFn, audit A-44) as the server would give them for these lists: the server's own
 *  rule is tested in admin.server.test.ts; a list left to fetch counts nothing here. */
const countsOf = (d: Record<string, unknown>) => {
  const list = (k: string) => (Array.isArray(d[k]) ? d[k] as { status?: string; closed_as?: string | null }[] : []);
  return {
    inbox: list("inbox").filter((m) => m.status === "new").length,
    applications: list("applications").filter((a) => a.status === "pending" && !a.closed_as).length,
    reviews: list("reviews").length,
    bookings: list("bookings").filter((b) => b.status === "requested").length,
    zoom: 0,
  };
};
const formsState = [
  { kind: "application", open: true, message: "", updated_at: "2026-11-10T00:00:00Z", updated_by: null },
  { kind: "review", open: true, message: "", updated_at: "2026-11-10T00:00:00Z", updated_by: null },
];
/** Seeds every admin read (empty lists, plus `members`) unless overridden; FETCH leaves that read to the queued fake results. */
function renderAdmin(over: Partial<Record<AdminKey, unknown>> = {}, extra: [unknown[], unknown][] = [], Component: React.ComponentType = AllPanels) {
  const data: Record<AdminKey, unknown> = { inbox: [], applications: [], members, "imported-members": [], neighborhoods: [], bookings: [], events: [], "review-links": {}, "spotlight-links": {}, reviews: [], "review-history": {}, spotlights: [], "forms-state": formsState, "form-responses": [], notes: [], actions: [], "logged-actions": [], newsletter: [], "decision-mails": {}, standings: {}, "registered-2026": [], activity: { entries: [], more: false }, home: adminHome, counts: undefined, ...over };
  if (data.counts === undefined) data.counts = countsOf(data);
  // "review-history" is the members' review history, read under ["admin", "reviews", "history"]; "activity", Activity's first page.
  const seed = Object.entries(data).filter(([, v]) => v !== FETCH).map(([k, v]) => [k === "review-history" ? ["admin", "reviews", "history"] : k === "activity" ? ["admin", "actions", "activity", { query: "", pages: 1 }] : ["admin", k], v] as [unknown[], unknown]);
  return renderWithQueries(<Component />, [...seed, [["cal", "admin", "events", HOME_EVENTS], { events: [], total: 0, categories: [] }], [["zoom", "admin"], []], ...extra]);
}
const renderForms = (over: Partial<Record<AdminKey, unknown>> = {}) => renderAdmin(over, [], FormsPage);
/** One form's edit page at /admin/forms/<formId>; `copy` seeds the wording read for a built-in form. */
function renderFormPage(formId: string, over: Partial<Record<AdminKey, unknown>> = {}, copy?: [string, Record<string, string>], tab?: string) {
  vi.spyOn(FormRoute, "useParams").mockReturnValue({ formId } as never);
  vi.spyOn(FormRoute, "useSearch").mockReturnValue((tab ? { tab } : {}) as never);
  return renderAdmin(over, copy ? [[["admin", "form-copy", copy[0]], copy[1]]] : [], FormPage);
}
const demoForm = (over: Record<string, unknown> = {}) => ({
  id: "demo0001", name: "Salon RSVP (demo)", slug: "salon-rsvp", old_slugs: [], open: true, closed_message: "", intro: "", thanks: "", one_per_email: false, version: 1,
  questions: [{ key: "name", type: "short", label: "Your name", required: true }], total: 0, newest_at: null, responses: [],
  opens_at: null, closes_at: null, max_responses: null, confirm: false, state: over.open === false ? "closed" : "open", ...over,
});
const card = (name: string) => screen.getByRole("region", { name });
/** Who waits on Home, in the list's order. */
const waitingLines = () => within(within(card("Waiting on you")).getByRole("list", { name: /^Waiting on you/ })).getAllByRole("button").map((b) => b.querySelector(".ahw-row__name")!.textContent);
/** One member in All members: her row and, under it, her Details and Notes across the table (ADM-1). */
const memberRow = (name: RegExp) => within(card("All members")).getByRole("rowheader", { name }).closest("tbody")!;

describe("/admin", () => {
  // Decisions (approve / decline / undo / booking confirm) ask first (CRM-071), through askConfirm.
  beforeEach(() => { confirm.mockReset(); confirm.mockReturnValue(true); });

  describe("shell", () => {
    it("is one main landmark with the Home h1 in the top bar, after the skip link", () => {
      const { container } = renderAdmin({}, [], Page);
      const main = screen.getByRole("main");
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect([main.id, main.tabIndex]).toEqual(["main", -1]);
      expect(container.querySelector("a")!.getAttribute("href")).toBe("#main");
      const h1 = screen.getAllByRole("heading", { level: 1 });
      expect(h1.map((h) => h.textContent)).toEqual(["Home"]);
      expect(main.contains(h1[0])).toBe(true);
    });

    it("the sidebar is Home, five areas and Admin activity, with what waits on you as a badge", () => {
      renderAdmin({ applications: [application("a1", "Pia Baker"), application("a2", "Lu Smith")] }, [], Page);
      const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
      expect(within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
        ["Home", "/admin"], ["Inbox", "/admin/inbox"], ["Automations", "/admin/automations"], ["People2, 2 waiting", "/admin/applications"], ["Calendar", "/admin/events"], ["Forms", "/admin/forms"],
      ]);
      expect(within(nav).getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBe("page");
      expect(screen.getByRole("link", { name: "Admin activity" }).getAttribute("href")).toBe("/admin/activity");
      expect(screen.getByRole("link", { name: /, your profile$/ }).getAttribute("href")).toBe("/admin#your-profile");
      expect(screen.getAllByRole("link", { name: "Your profile" }).map((a) => a.getAttribute("href"))).toContain("/admin#your-profile");
      expect(screen.getByRole("button", { name: /sign out/i })).toBeTruthy();
    });

    it("the badge is the server's counts, read on their own and not from the lists on the page", async () => {
      fake.results = [{ inbox: 0, applications: 3, reviews: 0, bookings: 0 }];
      renderAdmin({ applications: [application("a1", "Pia Baker")], counts: FETCH }, [], Page);
      const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
      expect(await within(nav).findByRole("link", { name: /3 waiting/ })).toBeTruthy();
      expect(fake.calls).toEqual([["adminCountsFn"]]);
    });

    it("an application closed as a duplicate waits on nobody: it is not in the badge or on Home", () => {
      renderAdmin({ applications: [application("a1", "Pia Baker"), application("a2", "Lu Smith", CLOSED)] }, [], Page);
      const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
      expect(within(nav).getByRole("link", { name: /People/ }).textContent).toBe("People1, 1 waiting");
      expect(within(card("Waiting on you")).getByRole("status").textContent).toBe("1 application is waiting on you.");
      expect(waitingLines()).toEqual(["Pia Baker"]);
    });

    it.each([
      ["applications", "People", ["Applications", "All members", "Photos", "Newsletter", "Monday Highlights", "Neighborhoods"]],
      ["bookings", "Calendar", ["Events", "Appointments", "Headshot bookings", "Zoom hosts"]],
      ["spotlight", "Forms", ["Forms", "Member reviews", "Spotlight answers", "Weekly question", "Guest waiver"]],
    ] as const)("/admin/%s sits under %s, with its area's pages as tabs", (section, area, tabs) => {
      renderAdmin({}, [], sectionPage(section));
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([area]);
      const nav = screen.getByRole("navigation", { name: `${area} pages` });
      expect(within(nav).getAllByRole("link").map((a) => a.textContent)).toEqual([...tabs]);
      expect(within(nav).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page")).toHaveLength(1);
      const main = screen.getAllByRole("navigation", { name: "Main" })[0];
      expect(within(main).getByRole("link", { name: area }).getAttribute("aria-current")).toBe("page");
    });

    it("Automations is a page of its own, named in the sidebar", () => {
      renderAdmin({}, [[["admin", "automations"], []]], sectionPage("automations"));
      expect(screen.queryByRole("navigation", { name: /pages$/ })).toBeNull();
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Automations"]);
      const here = within(screen.getAllByRole("navigation", { name: "Main" })[0]).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page");
      expect(here.map((a) => a.textContent)).toEqual(["Automations"]);
    });

    it("Admin activity is a page of its own, with no tabs", () => {
      renderAdmin({}, [], sectionPage("activity"));
      expect(screen.queryByRole("navigation", { name: /pages$/ })).toBeNull();
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Admin activity"]);
    });

    it("the Inbox gets a Mail tab only while admin Mail (Gmail) is set up (design TWCN-17 §6), and no tabs without it", () => {
      renderAdmin({ counts: { inbox: 0, applications: 0, reviews: 0, bookings: 0, mail: true } }, [], sectionPage("inbox"));
      const tabs = screen.getByRole("navigation", { name: "Inbox pages" });
      expect(within(tabs).getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([["Inbox", "/admin/inbox"], ["Mail", "/admin/mail"]]);
      cleanup();
      renderAdmin({ counts: { inbox: 0, applications: 0, reviews: 0, bookings: 0, mail: false } }, [], sectionPage("inbox"));
      expect(screen.queryByRole("navigation", { name: "Inbox pages" })).toBeNull();
    });

    it("a list that failed is named on Home, and is never read as nothing waiting", async () => {
      fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
      renderAdmin({ inbox: FETCH }, [], Page);
      await waitFor(() => expect(within(card("Waiting on you")).getByRole("status").textContent).toBe("Some of this couldn’t load, so there may be more waiting."));
      const waiting = within(card("Waiting on you"));
      expect(waiting.getByText("We couldn’t load messages right now.")).toBeTruthy();
      expect(waiting.getByRole("button", { name: "Try again" })).toBeTruthy();
      expect(waiting.queryByText(/^All done/)).toBeNull();
    });

    it("says her sign-in ended when that is why the lists failed", async () => {
      fake.results = [new Refusal("Please sign in again.", 401, "UNAUTHENTICATED")];
      renderAdmin({ inbox: FETCH }, [], Page);
      expect(await within(card("Waiting on you")).findByRole("link", { name: "Log in" })).toBeTruthy();
    });

    it("the overview says what waits on you, and lists only that", () => {
      renderAdmin({
        inbox: [
          { id: "m1", kind: "contact", name: "Ana", email: "ana@x.test", topic: "Press", business: null, collaboration_type: null, message: "Hi", status: "new", created_at: "2026-11-01T15:00:00Z" },
          { id: "m2", kind: "contact", name: "Bo", email: "bo@x.test", topic: "Press", business: null, collaboration_type: null, message: "Hi", status: "archived", created_at: "2026-11-01T15:00:00Z" },
        ],
        applications: [application("a1", "Pia Baker"), application("a2", "Lu Smith", { status: "approved" })],
      }, [], Page);
      expect(within(card("Waiting on you")).getByRole("status").textContent).toBe("1 message and 1 application are waiting on you.");
      expect(waitingLines()).toEqual(["Pia Baker", "Ana"]);
      expect(within(card("Waiting on you")).getByRole("article", { name: "Pia Baker" })).toBeTruthy();
    });

    it("Home is the club's parts in order, every admin page among them, then her profile, and one that can't load leaves the rest standing", async () => {
      fake.results = [new Error("offline"), new Error("offline")];
      renderAdmin({ home: FETCH }, [], Page);
      await waitFor(() => expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0));
      expect(within(screen.getByRole("main")).getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
        "Waiting on you", "Next seven days", "In the community", "The club", "Running on its own", "Lately", "Everything", "Your profile",
      ]);
      const pages = within(card("Everything")).getAllByRole("link").map((a) => a.getAttribute("href"));
      for (const section of ADMIN_SECTIONS.filter((s) => !["mail", "activity"].includes(s))) expect(pages, section).toContain(`/admin/${section}`);
      expect(pages).toContain("/admin/forms");
    });

    it("the overview says so when nothing is waiting", () => {
      renderAdmin({}, [], Page);
      expect(within(card("Waiting on you")).getByRole("status").textContent).toBe("Nothing is waiting on you.");
    });

    it("a section is its own page: its name as the h1, its one card, a search box where the card filters, and its sidebar link marked", () => {
      renderAdmin({ applications: [application("a1", "Pia Baker")] }, [], sectionPage("applications"));
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["People"]);
      expect(card("Applications").id).toBe("applications");
      expect(screen.queryByRole("region", { name: "All members" })).toBeNull();
      expect(screen.getByRole("searchbox", { name: "Search applications" })).toBeTruthy();
      const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
      expect(within(nav).getByRole("link", { name: /^People/ }).getAttribute("aria-current")).toBe("page");
      expect(within(nav).getByRole("link", { name: "Home" }).getAttribute("aria-current")).toBeNull();
      cleanup();
      renderAdmin({}, [], sectionPage("reviews"));
      expect(screen.queryByRole("searchbox")).toBeNull();
      cleanup();
      renderAdmin({}, [], sectionPage("activity"));
      expect(screen.getByRole("searchbox", { name: "Search admin activity" })).toBeTruthy();
    });

    it("an unknown section is a 404", async () => {
      const beforeLoad = SectionRoute.options.beforeLoad as (ctx: { params: { section: string } }) => Promise<void>;
      await expect(beforeLoad({ params: { section: "nope" } })).rejects.toBeTruthy();
      await expect(beforeLoad({ params: { section: "inbox" } })).resolves.toBeUndefined();
    });

    it("Mail is a 404 while admin Mail isn't set up (or the counts can't be read), and a page once it is", async () => {
      type Ctx = { params: { section: string }; context: { queryClient: { fetchQuery: () => Promise<unknown> } } };
      const beforeLoad = SectionRoute.options.beforeLoad as unknown as (ctx: Ctx) => Promise<void>;
      const zero = { inbox: 0, applications: 0, reviews: 0, bookings: 0 };
      const mail = (fetchQuery: () => Promise<unknown>): Ctx => ({ params: { section: "mail" }, context: { queryClient: { fetchQuery } } });
      await expect(beforeLoad(mail(() => Promise.resolve({ ...zero, mail: false })))).rejects.toBeTruthy();
      await expect(beforeLoad(mail(() => Promise.reject(new Error("offline"))))).rejects.toBeTruthy();
      await expect(beforeLoad(mail(() => Promise.resolve({ ...zero, mail: true })))).resolves.toBeUndefined();
    });

    it("/admin/forms shows your own forms first, then the built-in ones, each card opening its edit page", () => {
      renderForms({ "form-responses": [demoForm({ total: 2, newest_at: "2026-11-09T15:00:00Z" })] });
      expect(screen.getAllByRole("main")).toHaveLength(1);
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Forms"]);
      expect(document.getElementById("forms")).toBeTruthy();
      expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Your forms", "Built-in forms"]);
      const builtIn = within(card("Built-in forms"));
      const yours = within(card("Your forms"));
      expect(yours.getAllByRole("article")).toHaveLength(1);
      // The newsletter has no page of its own: a note pointing at its subscribers, not a card.
      expect(builtIn.getAllByRole("article")).toHaveLength(4);
      expect(builtIn.queryByRole("article", { name: "Newsletter" })).toBeNull();
      expect(builtIn.getByRole("link", { name: "Newsletter" }).getAttribute("href")).toBe("/admin/newsletter");
      expect(card("Built-in forms").textContent).toContain("Newsletter sign-ups come from the letter’s form");
      for (const [list, name, id, chip] of [
        [builtIn, "Membership application", "application", /Open/], [builtIn, "Member review", "review", /Open/],
        [builtIn, "Contact", "contact", /Always on/], [builtIn, "Partnership", "partnership", /Always on/],
        [yours, "Salon RSVP (demo)", "demo0001", /Open/],
      ] as const) {
        const one = list.getByRole("article", { name });
        // One link per card (it covers the whole card), straight to the form's edit page.
        expect(within(one).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([`/admin/forms/${id}`]);
        expect(one.textContent).toMatch(chip);
      }
      const salon = yours.getByRole("article", { name: "Salon RSVP (demo)" }).textContent;
      expect(salon).toMatch(/\/f\/salon-rsvp/);
      expect(salon).toMatch(/2 answers · newest Nov 9, 2026/);
      expect(card("Your forms").textContent).toMatch(/1 form at \/f\/…, 2 answers in all/);
      const nav = screen.getAllByRole("navigation", { name: "Main" })[0];
      const link = (name: string) => within(nav).getByRole("link", { name });
      expect(link("Forms").getAttribute("href")).toBe("/admin/forms");
      expect(link("Forms").getAttribute("aria-current")).toBe("page");
      expect(link("Inbox").getAttribute("href")).toBe("/admin/inbox");
    });

    it("a form of your own has a delete button that asks first, naming its answers; built-in forms have none", async () => {
      renderForms({ "form-responses": [demoForm({ total: 2 })] });
      const ask = confirm.mockReset().mockReturnValueOnce(false).mockReturnValueOnce(true);
      expect(within(card("Built-in forms")).queryAllByRole("button", { name: /^Delete/ })).toHaveLength(0);
      const del = within(card("Your forms")).getByRole("button", { name: "Delete Salon RSVP (demo)" });
      fake.reset();
      fireEvent.click(del);
      expect(ask.mock.calls[0]![0]).toMatch(/Delete “Salon RSVP \(demo\)” for good\? Its 2 answers go with it; download the CSV first.*\/f\/salon-rsvp/);
      expect(fake.calls).toEqual([]);
      fireEvent.click(del);
      await waitFor(() => expect(fake.calls[0]).toEqual(["deleteAdminFormFn", { id: "demo0001" }]));
    });

    it("New form asks only for a name and web address, then folds away again", () => {
      renderForms({ "form-responses": [] });
      const yours = within(card("Your forms"));
      expect(yours.queryByRole("form", { name: "New form" })).toBeNull();
      const tile = yours.getByRole("button", { name: "New form" });
      expect(tile.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(tile);
      const form = yours.getByRole("form", { name: "New form" });
      expect(tile.getAttribute("aria-expanded")).toBe("true");
      expect(document.activeElement).toBe(within(form).getByLabelText("Name"));
      // The web address follows the name until it's edited by hand.
      fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Café supper, Nov!" } });
      expect((within(form).getByLabelText("Web address") as HTMLInputElement).value).toBe("cafe-supper-nov");
      fireEvent.click(within(form).getByRole("button", { name: "Cancel" }));
      expect(yours.queryByRole("form", { name: "New form" })).toBeNull();
      expect(document.activeElement).toBe(tile);
    });

    it("the list shows a closed join form as Closed", () => {
      renderForms({ "forms-state": [
        { kind: "application", open: false, message: "", updated_at: "", updated_by: null },
        { kind: "review", open: true, message: "", updated_at: "", updated_by: null },
      ] });
      expect(within(card("Built-in forms")).getByRole("article", { name: "Membership application" }).textContent).toMatch(/Closed/);
    });
  });

  describe("inbox", () => {
    const msg = (id: string, over: Record<string, unknown> = {}) => ({
      id, kind: "contact", name: "Rosa Diaz", email: "rosa@x.test", topic: "Press", business: null, collaboration_type: null,
      message: "Line one\nLine two", status: "new", created_at: "2026-11-01T15:00:00Z", ...over,
    });

    it("lists each waiting message with its sender, what it's about and the message behind a disclosure", () => {
      renderAdmin({ inbox: [msg("m1"), msg("m2", { kind: "partnership", name: "Ana Ruiz", email: "ana@x.test", topic: null, business: "Ruiz Bakery", collaboration_type: "supply" }),
        msg("m3", { kind: "partnership", name: "Ines Vale", email: "ines@x.test", topic: null, collaboration_type: "other", message: "Interested in: Funding a membership\n\nOne seat, please." })] });
      const inbox = card("Inbox");
      expect(within(inbox).getByText(/3 waiting/)).toBeTruthy();
      expect(within(inbox).getByLabelText("View")).toBeTruthy();
      const rosa = within(inbox).getByRole("article", { name: "Rosa Diaz" });
      expect(within(rosa).getByRole("link", { name: "rosa@x.test" }).getAttribute("href")).toBe("mailto:rosa@x.test");
      expect(rosa.textContent).toContain("Press");
      expect(within(rosa).getByText("Contact")).toBeTruthy();
      expect(within(rosa).getByText("Message").closest("details")?.textContent).toContain("Line one\nLine two");
      const ana = within(inbox).getByRole("article", { name: "Ana Ruiz" });
      expect(ana.textContent).toContain("Partnership: Supply · Ruiz Bakery");
      expect(within(ana).getByText("Partnership")).toBeTruthy();
      // An inquiry since the interests: what she chose, read from its message's first line.
      expect(within(inbox).getByRole("article", { name: "Ines Vale" }).textContent).toContain("Partnership: Funding a membership · Received");
    });

    it("shows an event idea and an offer to host with their answers", () => {
      const event = { topic: null, collaboration_type: null, constellation: "North Brooklyn", place: null, guests: null };
      renderAdmin({ inbox: [
        msg("m1", { ...event, kind: "event_proposal", event_type: "Workshop", message: "A pottery evening." }),
        msg("m2", { ...event, kind: "event_host", name: "Ana Ruiz", business: "Ruiz Bakery", event_type: "Happy hour", guests: "25", message: "" }),
      ] });
      const rosa = within(card("Inbox")).getByRole("article", { name: "Rosa Diaz" });
      expect(rosa.textContent).toContain("Event idea: Workshop · North Brooklyn");
      expect(within(rosa).getByText("Message").closest("details")?.textContent).toContain("Type of event: Workshop\n\nA pottery evening.");
      const ana = within(card("Inbox")).getByRole("article", { name: "Ana Ruiz" });
      expect(ana.textContent).toContain("Would host: Happy hour · Ruiz Bakery · North Brooklyn");
      expect(within(ana).getByText("Message").closest("details")?.textContent).toContain("How many guests fit: 25");
    });

    it("says when nothing is waiting", () => {
      renderAdmin();
      expect(within(card("Inbox")).getByText("Nothing waiting.")).toBeTruthy();
    });

    it("Archived filter lists archived messages and hides Archive", () => {
      renderAdmin({
        inbox: [
          msg("m1"),
          msg("m2", { name: "Ana Ruiz", email: "ana@x.test", status: "archived", created_at: "2026-10-01T15:00:00Z" }),
        ],
      });
      const inbox = card("Inbox");
      expect(within(inbox).getByText(/1 waiting/)).toBeTruthy();
      expect(within(inbox).getByRole("article", { name: "Rosa Diaz" })).toBeTruthy();
      expect(within(inbox).queryByRole("article", { name: "Ana Ruiz" })).toBeNull();
      fireEvent.click(within(within(inbox).getByLabelText("View")).getByRole("button", { name: /^Archived/ }));
      expect(within(inbox).getByText(/1 archived/)).toBeTruthy();
      expect(within(inbox).queryByRole("article", { name: "Rosa Diaz" })).toBeNull();
      const ana = within(inbox).getByRole("article", { name: "Ana Ruiz" });
      expect(within(ana).queryByRole("button", { name: /Archive/ })).toBeNull();
    });

    it("archives a message and refetches the inbox", async () => {
      renderAdmin({ inbox: [msg("m1")] });
      fake.results = [null, [], { inbox: 0, applications: 0, reviews: 0, bookings: 0, mail: false }];
      fireEvent.click(within(card("Inbox")).getByRole("button", { name: "Archive the message from Rosa Diaz" }));
      // Every admin write refreshes the counts too, which the Inbox reads for whether Mail is on.
      await waitFor(() => expect(fake.calls).toEqual([["archiveMessageFn", { id: "m1" }], ["adminInboxFn"], ["adminCountsFn"]]));
      await waitFor(() => expect(within(card("Inbox")).getByText("Nothing waiting.")).toBeTruthy());
    });

    it("deletes a message, new or archived, only after the admin confirms (audit A-28, M-9d)", async () => {
      renderAdmin({ inbox: [msg("m1"), msg("m2", { name: "Ana Ruiz", email: "ana@x.test", status: "archived" })] });
      fireEvent.click(within(within(card("Inbox")).getByLabelText("View")).getByRole("button", { name: /^Archived/ }));
      fake.results = [null, [msg("m1")], { inbox: 0, applications: 0, reviews: 0, bookings: 0, mail: false }];
      fireEvent.click(within(card("Inbox")).getByRole("button", { name: "Delete the message from Ana Ruiz" }));
      await waitFor(() => expect(fake.calls).toEqual([["removeMessageFn", { id: "m2", confirm: true }], ["adminInboxFn"], ["adminCountsFn"]]));
      expect(confirm).toHaveBeenLastCalledWith("Delete the message from Ana Ruiz for good? It can’t be restored.");
      await waitFor(() => expect(within(card("Inbox")).getByText("Nothing archived.")).toBeTruthy());
      fake.reset();
      fireEvent.click(within(within(card("Inbox")).getByLabelText("View")).getByRole("button", { name: /^Needs attention/ }));
      confirm.mockReturnValueOnce(false);
      fireEvent.click(within(card("Inbox")).getByRole("button", { name: "Delete the message from Rosa Diaz" }));
      await settle();
      expect(confirm).toHaveBeenLastCalledWith("Delete the message from Rosa Diaz for good? It can’t be restored.");
      expect(fake.calls).toEqual([]);
      fake.results = [null, [], { inbox: 0, applications: 0, reviews: 0, bookings: 0, mail: false }];
      fireEvent.click(within(card("Inbox")).getByRole("button", { name: "Delete the message from Rosa Diaz" }));
      await waitFor(() => expect(fake.calls).toEqual([["removeMessageFn", { id: "m1", confirm: true }], ["adminInboxFn"], ["adminCountsFn"]]));
      await waitFor(() => expect(within(card("Inbox")).getByText("Nothing waiting.")).toBeTruthy());
    });
  });

  describe("search, notes and CSV (CRM-041, CRM-055, CRM-186)", () => {
    it("one search box filters applications and members by name, email or business", async () => {
      renderAdmin({ applications: [application("a1", "Pia Baker", { answers: { business: "Crumb Co" } }), application("a2", "Lu Smith")] });
      const search = screen.getByRole("searchbox", { name: "Search" });
      fireEvent.change(search, { target: { value: "crumb" } });
      expect(within(card("Applications")).getByRole("heading", { name: "Pia Baker" })).toBeTruthy();
      expect(within(card("Applications")).queryByRole("heading", { name: "Lu Smith" })).toBeNull();
      expect(within(card("All members")).getByText("No members match.")).toBeTruthy();
      fireEvent.change(search, { target: { value: "rosa@x" } });
      expect(within(card("All members")).getByRole("rowheader", { name: "Rosa Diaz" })).toBeTruthy();
      expect(within(card("All members")).queryByRole("rowheader", { name: "Natasa Admin" })).toBeNull();
    });

    it("adds a note to an application and refetches notes", async () => {
      renderAdmin({ applications: [application("a1", "Pia Baker")], notes: [{ id: "n0", application_id: "a1", member_id: null, author_name: "Natasa", body: "First call done", created_at: "2026-11-02T10:00:00Z" }] });
      const apps = card("Applications");
      expect(within(apps).getByText("Notes (1)")).toBeTruthy();
      expect(within(apps).getByText("First call done")).toBeTruthy();
      fake.results = ["n1", [], [], countsOf({})];
      fireEvent.change(within(apps).getByLabelText(/Add a note about Pia Baker/), { target: { value: "Wants May salon" } });
      fireEvent.click(within(apps).getByRole("button", { name: "Add note" }));
      await waitFor(() => expect(fake.calls).toEqual([["addNoteFn", { applicationId: "a1", body: "Wants May salon" }], ["adminNotesFn"], ["adminActivityFn", { query: "", pages: 1 }], ["adminCountsFn"]]));
    });

    it("Download CSV asks the server for that card's export", async () => {
      renderAdmin();
      const createObjectURL = vi.fn(() => "blob:x");
      Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      fake.results = [{ filename: "twc-members-2026-11-09.csv", csv: "\uFEFF\"Name\"\r\n" }];
      fireEvent.click(within(card("All members")).getByRole("button", { name: "Download CSV of members" }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      expect(fake.calls).toEqual([["adminCsvFn", { kind: "members" }]]);
      click.mockRestore();
    });
  });

  describe("filters, member detail and neighborhood (CRM-062, CRM-060, CRM-059)", () => {
    // These draw the long cards whole, CPU-bound: 0.2–0.6 s on a laptop, 2–13 s on a 2 vCPU server running the deploy gate.
    const LONG_LISTS = 30_000;
    it("long cards show 20 rows, then Show more", () => {
      renderAdmin({ members: Array.from({ length: 25 }, (_, i) => member(`m${i}`, `Member ${i}`)) });
      // Rows are counted with a selector: role queries over the whole admin page take seconds on the VPS's CPU.
      const all = card("All members");
      const rows = () => all.querySelectorAll("tbody > tr > th[scope=row]").length;
      expect(rows()).toBe(20);
      fireEvent.click(within(all).getByText("Show 5 more · 5 not shown"));
      expect(rows()).toBe(25);
      expect(within(all).queryByText(/Show \d+ more/)).toBeNull();
    }, LONG_LISTS);

    it("status filters compose with the search box", () => {
      renderAdmin({
        applications: [application("a1", "Pia Baker"), application("a2", "Pia Stone", { status: "approved" }), application("a3", "Lu Smith", { status: "approved" })],
        members: [...members, member("u2", "Ida Moss", { status: "pending", neighborhood: null })],
      });
      const apps = card("Applications");
      chooseValue(within(apps).getByLabelText("Status"), "approved");
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "pia" } });
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Pia Stone"]);
      expect(within(apps).getByText(/1 of 3 shown/)).toBeTruthy();
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
      const all = card("All members");
      chooseValue(within(all).getByLabelText("Neighborhood"), " none");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Ida Moss"]);
      chooseValue(within(all).getByLabelText("Neighborhood"), "");
      chooseValue(within(all).getByLabelText("Status"), "approved");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Natasa Admin", "Rosa Diaz"]);
    }, LONG_LISTS);

    it("the Plan filter lists the approved members on it, never a pending one by her default tier", () => {
      renderAdmin({ members: [
        member("g1", "Gia Guest", { status: "approved", tier: "guest" }), member("m1", "Mia Member", { status: "approved", tier: "member" }),
        member("p1", "Pia Pending", { status: "pending", tier: "member" }),
      ] });
      const all = card("All members");
      const plan = () => within(all).getByLabelText("Plan");
      expect(selectOptions(plan()).map((o) => o.textContent)).toEqual(["Any plan", "Guest", "Member", "Business", "Nonprofit"]);
      chooseValue(plan(), "guest");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Gia Guest"]);
      chooseValue(plan(), "member");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Mia Member"]);
    }, LONG_LISTS);

    it("a constellation filter counts each one's applications and members, by the area applied for, else the neighborhood", () => {
      renderAdmin({
        applications: [
          application("a1", "Pia Baker", { answers: { area: "Uptown Manhattan" }, neighborhood: "Harlem" }),
          application("a2", "Lu Smith", { neighborhood: "Tribeca" }),
          application("a3", "Ana Cruz"),
          application("a4", "Bo Lee", { neighborhood: "Atlantis" }),
          application("a5", "Cy Hart", { neighborhood: "Greenpoint, Brooklyn" }),
          application("a6", "Di Vane", { neighborhood: "Elsewhere", user_id: "u4", answers: { area: "Downtown Manhattan" } }),
        ],
        members: [...members, member("u2", "Ida Moss", { neighborhood: "Park Slope" }), member("u4", "Di Vane", { neighborhood: null })],
      });
      const apps = card("Applications");
      const options = selectOptions(within(apps).getByLabelText("Constellation")).map((o) => o.textContent);
      expect(options).toEqual(["Every constellation", "North Brooklyn (1)", "Western Queens (1)", "Brownstone Brooklyn (0)", "Uptown Manhattan (1)", "Downtown Manhattan (2)", "No constellation (1)"]);
      chooseValue(within(apps).getByLabelText("Constellation"), "uptown");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Pia Baker"]);
      chooseValue(within(apps).getByLabelText("Constellation"), "none");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Bo Lee"]);
      const all = card("All members");
      chooseValue(within(all).getByLabelText("Constellation"), "sb");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Ida Moss"]);
      chooseValue(within(all).getByLabelText("Constellation"), "downtown");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Di Vane"]);
    }, LONG_LISTS);

    it("show the account's address, the application's beside it when it differs, and find her by either (A-27)", () => {
      renderAdmin({ members: [...members, member("u3", "June Park", { email: "june@x.test", applicationEmail: "june.old@x.test" })] });
      const all = card("All members");
      const row = within(all).getByRole("rowheader", { name: "June Park" }).closest("tbody")!;
      expect(within(row).getByText("june@x.test")).toBeTruthy();
      expect(within(row).getByText(/^Applied as/).textContent).toBe("Applied as june.old@x.test");
      const rosa = within(all).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!;
      expect(within(rosa).queryByText(/Applied as/)).toBeNull();
      fireEvent.change(screen.getByRole("searchbox"), { target: { value: "june.old" } });
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["June Park"]);
    });

    it("shows each application's plan and filters by it, with a count for each (Tiers spec §7 step 2)", () => {
      renderAdmin({ applications: [
        application("a1", "Pia Baker", { answers: { plan: "business" } }),
        application("a2", "Lu Smith", { answers: { plan: "member" } }),
        application("a3", "Ana Cruz"),
      ] });
      const apps = card("Applications");
      const row = (name: string) => within(apps).getByRole("heading", { name }).closest("article")!;
      expect(within(row("Pia Baker")).getByText(/Plan: Business/)).toBeTruthy();
      expect(within(row("Ana Cruz")).getByText(/No plan given/)).toBeTruthy();
      expect(selectOptions(within(apps).getByLabelText("Plan")).map((o) => o.textContent)).toEqual(["Any plan", "Member (1)", "Business (1)", "No plan given (1)"]);
      chooseValue(within(apps).getByLabelText("Plan"), "member");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Lu Smith"]);
      chooseValue(within(apps).getByLabelText("Plan"), "business");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Pia Baker"]);
      chooseValue(within(apps).getByLabelText("Plan"), "none");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Ana Cruz"]);
    });

    it("imported members who haven't signed up are read-only rows, in name order, with their own filter", () => {
      renderAdmin({ "imported-members": [{ id: "m-1", email: "nell@x.test", full_name: "Nell Ames", business: "Bakery", neighborhood: "Ridgewood", member_since: null }] });
      const all = card("All members");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Natasa Admin", "Nell Ames", "Rosa Diaz"]);
      expect(within(all).getByText(/2 profiles · 1 not signed up yet/)).toBeTruthy();
      const row = within(all).getByRole("rowheader", { name: "Nell Ames" }).closest("tbody")!;
      expect(within(row).getByText("Not signed up yet")).toBeTruthy();
      expect(within(row).getByText("nell@x.test")).toBeTruthy();
      expect(within(row).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Remove Nell Ames’s imported record"]);
      chooseValue(within(all).getByLabelText("Status"), "not_signed_up");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Nell Ames"]);
    });

    it("a draft account says it waits for its owner, offers no decision, and has its own filter", () => {
      renderAdmin({ members: [member("d1", "Dora Finch", { status: "pending", draft: true, directory_visible: false, catalogue_number: null }), member("p1", "Pia Baker", { status: "pending" })] });
      const all = card("All members");
      const row = (name: string) => within(all).getByRole("rowheader", { name }).closest("tbody")!;
      expect(within(row("Dora Finch")).getByText("Draft account")).toBeTruthy();
      expect(within(row("Dora Finch")).getByText(/Private until its owner accepts it/)).toBeTruthy();
      expect(within(row("Dora Finch")).queryByRole("button", { name: /Approve|Decline/ })).toBeNull();
      expect(within(row("Pia Baker")).getByRole("button", { name: /Approve/ })).toBeTruthy();
      chooseValue(within(all).getByLabelText("Status"), "draft");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Dora Finch"]);
      chooseValue(within(all).getByLabelText("Status"), "pending");
      expect(within(all).getAllByRole("rowheader").map((h) => h.textContent)).toEqual(["Pia Baker"]);
    });

    it("removes an imported record only once the admin confirms, and says why when it is refused (task M-9b)", async () => {
      renderAdmin({ "imported-members": [{ id: "m-1", email: "nell@x.test", full_name: "Nell Ames", business: "Bakery", neighborhood: "Ridgewood", member_since: null }] });
      const row = within(card("All members")).getByRole("rowheader", { name: "Nell Ames" }).closest("tbody")!;
      const button = within(row).getByRole("button", { name: "Remove Nell Ames’s imported record" });
      confirm.mockReturnValueOnce(false);
      fireEvent.click(button);
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      expect(confirm.mock.calls[0][0]).toMatch(/^Remove Nell Ames’s imported record for good\?/);
      expect(fake.calls.some((c) => c[0] === "removeImportedMemberFn")).toBe(false);

      fake.results = [new Error("This record belongs to an account now (she has signed up), so it isn’t removed here. Nothing was changed.")];
      fireEvent.click(button);
      await waitFor(() => expect(fake.calls.filter((c) => c[0] === "removeImportedMemberFn")).toEqual([["removeImportedMemberFn", { id: "m-1", confirm: true }]]));
      expect((await within(row).findByRole("alert")).textContent).toMatch(/belongs to an account now/);

      // Once it goes through, the lists are read again and the row is gone.
      fake.results = [null, []];
      fireEvent.click(button);
      await waitFor(() => expect(within(card("All members")).queryByRole("rowheader", { name: "Nell Ames" })).toBeNull());
      expect(fake.calls.filter((c) => c[0] === "removeImportedMemberFn")).toHaveLength(2);
      expect(fake.calls.at(-1)?.[0]).not.toBe("removeImportedMemberFn");
    });

    it("a member's Details show her newest application with its origin, and save a corrected neighborhood", async () => {
      renderAdmin({ applications: [
        application("old", "Rosa Diaz", { user_id: "u1", created_at: "2025-01-01T00:00:00Z", answers: { story: "Old story" } }),
        application("new", "Rosa Diaz", { user_id: "u1", status: "approved", neighborhood: "Ridgewood", answers: { base_area: "Other", goal_codes: ["x"], legacy: { origin: "Old HeyForm" } } }),
      ] }, [[["neighborhoods"], [{ slug: "astoria", name: "Astoria", color: "#ff9a1f", logoUrl: null, active: true }, { slug: "sunnyside", name: "Sunnyside", color: "#9b64ff", logoUrl: null, active: true }]]]);
      const row = within(card("All members")).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!;
      const details = within(row).getByText("Details").closest("details")!;
      expect(details.textContent).toContain("Old HeyForm");
      expect(details.textContent).toContain("Neighborhood given: Ridgewood");
      expect(details.textContent).toContain("Based in");
      expect(details.textContent).not.toContain("Old story");
      expect(details.textContent).not.toContain("Goal codes");
      const save = within(details).getByRole("button", { name: "Save" }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      fake.results = [undefined, members];
      chooseValue(within(details).getByLabelText("Neighborhood for Rosa Diaz"), "Sunnyside");
      fireEvent.click(save);
      await settle();
      expect(fake.calls[0]).toEqual(["setMemberNeighborhoodFn", { id: "u1", neighborhood: "Sunnyside" }]);
    });

    it("a member's Details tick the badges an admin awarded her, and each tick is one call the server checks (SYE-87)", async () => {
      const rosa = (awarded: string[]) => [member("admin-1", "Natasa Admin"), member("u1", "Rosa Diaz", { email: "rosa@x.test", awarded })];
      renderAdmin({ members: rosa(["host"]) });
      const box = () => within(within(card("All members")).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!.querySelector("details")!)
        .getByRole("group", { name: "Badges awarded to Rosa Diaz" });
      const tick = (name: string) => within(box()).getByRole("checkbox", { name }) as HTMLInputElement;
      expect([tick("Collaborator").checked, tick("Host").checked, tick("Wellness Champion").checked]).toEqual([false, true, false]);
      fake.reset();
      // The answer, then the member list read again (the save marks it stale).
      fake.results = [["collaborator", "host"], rosa(["collaborator", "host"])];
      fireEvent.click(tick("Collaborator"));
      await settle();
      expect(fake.calls[0]).toEqual(["setAwardedBadgeFn", { id: "u1", badge: "collaborator", awarded: true }]);
      await waitFor(() => expect(tick("Collaborator").checked).toBe(true));
      fake.reset();
      fireEvent.click(tick("Host"));
      await settle();
      expect(fake.calls[0]).toEqual(["setAwardedBadgeFn", { id: "u1", badge: "host", awarded: false }]);
    });

    it("a member's Details show her billing standing as stored, and each change is one call the server checks (B7, SYE-63)", async () => {
      const standing = (over: Record<string, unknown> = {}) => ({
        tierSource: "admin", tier: "member", cohort: null, nonprofitVerifiedAt: null, confirmed: true, syncPending: false, registeredBy2026: { account: "2026-06-01T12:00:00.000Z", application: null },
        payments: false, subscription: null, price: null, trial: null, ...over,
      });
      renderAdmin({ standings: { u1: standing() }, "registered-2026": [{ id: "u1", name: "Rosa Diaz", cohort: null, account: "2026-06-01T12:00:00.000Z", application: null }] });
      const details = within(card("All members")).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!.querySelector("details")!;
      const box = within(details).getByRole("region", { name: "Billing standing for Rosa Diaz" });
      expect(box.textContent).toContain("Tier set by: an admin");
      expect(box.textContent).toContain("Nonprofit status: not verified");
      expect(box.textContent).toContain("Account made");
      expect(box.textContent).not.toContain("Subscription:");
      cleanup();
      renderAdmin({ standings: { u1: standing({ price: { plan: "member_yearly", period: "year", status: "past_due", cents: 20_000, currency: "usd" } }) } });
      expect(within(card("All members")).getByRole("region", { name: "Billing standing for Rosa Diaz" }).textContent).toContain("Subscription: $200 a year · past due");
      const run = async (step: (box: HTMLElement) => void, call: unknown[]) => {
        cleanup();
        fake.reset();
        renderAdmin({ standings: { u1: standing() }, "registered-2026": [{ id: "u1", name: "Rosa Diaz", cohort: null, account: "2026-06-01T12:00:00.000Z", application: null }] });
        step(within(card("All members")).getByRole("region", { name: "Billing standing for Rosa Diaz" }));
        await settle();
        expect(fake.calls[0]).toEqual(call);
      };
      await run((b) => fireEvent.click(within(b).getByRole("button", { name: "Hand tier back to payment" })), ["setTierSourceFn", { id: "u1", source: "payment" }]);
      await run((b) => fireEvent.click(within(b).getByRole("button", { name: "Mark nonprofit verified" })), ["setNonprofitVerifiedFn", { id: "u1", verified: true }]);
      await run((b) => {
        chooseValue(within(b).getByLabelText("Founding cohort for Rosa Diaz"), "nb50");
        fireEvent.click(within(b).getByRole("button", { name: "Save cohort" }));
      }, ["setFoundingCohortFn", { id: "u1", cohort: "nb50", was: null }]);
      // Another admin set it first (409): the picker shows what is stored now, so a second Save can't overwrite it.
      cleanup();
      fake.reset();
      renderAdmin({ standings: { u1: standing() } });
      const cohortBox = () => within(card("All members")).getByRole("region", { name: "Billing standing for Rosa Diaz" });
      const cohort = () => within(cohortBox()).getByLabelText("Founding cohort for Rosa Diaz");
      // The refusal, then what is read again behind it, in STANDING_KEYS' order.
      fake.results = [new Refusal("Someone changed it.", 409, "COHORT_CHANGED"), { u1: standing({ cohort: "wq12" }) }, [], members, []];
      chooseValue(cohort(), "nb50");
      fireEvent.click(within(cohortBox()).getByRole("button", { name: "Save cohort" }));
      await waitFor(() => expect(cohortBox().textContent).toContain("Someone changed it."));
      await waitFor(() => expect(cohort().textContent).toContain("First 12 Western Queens"));
      expect((within(cohortBox()).getByRole("button", { name: "Save cohort" }) as HTMLButtonElement).disabled).toBe(true);
      cleanup();
      renderAdmin({ standings: { u1: standing({ confirmed: false }) } });
      const unconfirmed = within(card("All members")).getByRole("region", { name: "Billing standing for Rosa Diaz" });
      expect(unconfirmed.textContent).toContain("isn’t confirmed yet");
      expect(within(unconfirmed).queryAllByRole("button")).toEqual([]);
      await run(() => {
        const list = card("Registered by 31 December 2026");
        expect(within(list).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tr")!.textContent).toContain("Account made");
        fireEvent.click(within(list).getByRole("button", { name: /Add to registered by 2026/ }));
      }, ["setFoundingCohortFn", { id: "u1", cohort: "registered_2026", was: null }]);
    });

    it("a member's Details offer refund, cancel now and the trial month only while payments are on (B7b, SYE-75)", async () => {
      const paid = Date.parse("2027-02-01T12:00:00Z");
      const base = {
        tierSource: "payment", tier: "member", cohort: null, nonprofitVerifiedAt: null, confirmed: true, syncPending: false, trial: null,
        registeredBy2026: { account: null, application: null }, payments: true,
        subscription: { plan: "member_yearly", status: "active", periodEnd: Date.parse("2028-02-01T12:00:00Z"), cancelAt: null, paidAt: paid, paidCents: 25000, refundableUntil: paid + 14 * 86_400_000, refundPending: false, cancelPending: false },
      };
      const box = () => within(card("All members")).getByRole("region", { name: "Payments for Rosa Diaz" });
      renderAdmin({ standings: { u1: { ...base, payments: false } } });
      expect(within(card("All members")).queryByRole("region", { name: "Payments for Rosa Diaz" })).toBeNull();
      cleanup();
      renderAdmin({ standings: { u1: base } });
      expect(box().textContent).toContain("Subscription: Member yearly, active · paid $250 on Feb 1, 2027 · renews Feb 1, 2028");
      cleanup();
      renderAdmin({ standings: { u1: { ...base, subscription: { ...base.subscription, status: "incomplete", paidAt: null, paidCents: null, refundableUntil: null } } } });
      expect(box().textContent).toContain("first payment pending");
      expect(box().textContent).not.toContain("renews");
      cleanup();
      renderAdmin({ standings: { u1: base } });
      fireEvent.click(within(box()).getByRole("checkbox"));
      fireEvent.click(within(box()).getByRole("button", { name: "Refund $250 · until Feb 15, 2027" }));
      await settle();
      expect(confirm).toHaveBeenLastCalledWith(expect.stringMatching(/^Refund Rosa Diaz’s \$250 and end her subscription now\?/));
      expect(fake.calls[0]).toEqual(["paymentActionFn", { action: "refund", id: "u1", confirm: true, attended: true }]);
      // What she paid since to upgrade is not refunded (owner, 2026-12-24), and the question says so only when she did.
      expect(confirm.mock.lastCall![0]).not.toContain("move to Business");
      cleanup();
      renderAdmin({ standings: { u1: { ...base, subscription: { ...base.subscription, upgradedSince: true } } } });
      confirm.mockReturnValueOnce(false);
      fireEvent.click(within(box()).getByRole("button", { name: "Refund $250 · until Feb 15, 2027" }));
      await settle();
      expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("What she paid since to move to Business isn’t refunded."));
      // Each action refreshes the standings, so the next one starts from a fresh page.
      const fresh = () => { cleanup(); fake.reset(); renderAdmin({ standings: { u1: base } }); };
      fresh();
      fireEvent.click(within(box()).getByRole("button", { name: "Cancel now (Code of Conduct)" }));
      await settle();
      expect(fake.calls[0]).toEqual(["paymentActionFn", { action: "cancel-now", id: "u1", confirm: true }]);
      fresh();
      confirm.mockReturnValueOnce(false);
      fireEvent.click(within(box()).getByRole("button", { name: "Give a free month of Business" }));
      await settle();
      expect(fake.calls).toEqual([]);
      cleanup();
      renderAdmin({ standings: { u1: { ...base, subscription: { ...base.subscription, refundableUntil: null, cancelPending: true }, trial: { until: "2027-03-01T12:00:00.000Z", returnTo: "payment" }, tier: "business", tierSource: "admin" } } });
      expect(box().textContent).toContain("Her subscription is being cancelled now.");
      expect(box().textContent).toContain("Business trial month until Mar 1, 2027; then her tier follows her payment again.");
      expect(within(box()).queryByRole("button", { name: /Refund|Cancel now/ })).toBeNull();
      fireEvent.click(within(box()).getByRole("button", { name: "End trial now" }));
      await settle();
      expect(fake.calls[0]).toEqual(["paymentActionFn", { action: "end-trial", id: "u1" }]);
    });

    it("declining or removing a paying member says what happens to her payment", async () => {
      const paid = Date.parse("2027-02-01T12:00:00Z");
      const base = {
        tierSource: "payment", tier: "member", cohort: null, nonprofitVerifiedAt: null, confirmed: true, syncPending: false, trial: null,
        registeredBy2026: { account: null, application: null }, payments: true,
        subscription: { plan: "member_yearly", status: "active", periodEnd: null, cancelAt: null, paidAt: paid, paidCents: 25000, refundableUntil: paid + 14 * 86_400_000, refundPending: false, cancelPending: false },
      };
      const members = () => within(card("All members"));
      const decline = async () => {
        fireEvent.click(members().getByRole("button", { name: "Decline Rosa Diaz" }));
        return (await members().findByRole("alertdialog", { name: "Decline Rosa Diaz?" })).textContent;
      };
      renderAdmin({ standings: { u1: base } });
      expect(await decline()).toMatch(/She has a paid membership\. Declining her ends it now, with no refund\. To give her payment back, choose Keep as is and use Refund/);
      cleanup();
      renderAdmin({ standings: { u1: base } });
      confirm.mockReturnValueOnce(false);
      const row = members().getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!;
      fireEvent.click(within(row).getByRole("button", { name: "Remove member" }));
      await settle();
      expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Her paid membership ends now, with no refund (to give her payment back, use Refund first)."));
      cleanup();
      renderAdmin({ standings: { u1: { ...base, subscription: null, ended: { paidAt: paid, cents: 25000, until: paid + 14 * 86_400_000 } } } });
      expect(members().getByRole("region", { name: "Payments for Rosa Diaz" }).textContent).toContain("Her $250, paid on Feb 1, 2027, wasn’t refunded here.");
      expect(await decline()).not.toContain("paid membership");
    });

    it("a member's neighborhood picker follows a refetch, so Save can't put an old copy back", async () => {
      const hoods = [{ slug: "astoria", name: "Astoria", color: "#ff9a1f", logoUrl: null, active: true }, { slug: "sunnyside", name: "Sunnyside", color: "#9b64ff", logoUrl: null, active: true }];
      const { queryClient } = renderAdmin({}, [[["neighborhoods"], hoods]]);
      const details = () => within(card("All members")).getByRole("rowheader", { name: "Rosa Diaz" }).closest("tbody")!.querySelector("details")!;
      const picker = () => within(details()).getByLabelText("Neighborhood for Rosa Diaz");
      expect(picker().textContent).toContain("Astoria");
      // At 390 the row's column is narrow: the picker wraps Save under it instead of shrinking to 38px.
      expect(picker().closest(".twc-field")?.className).toMatch(/\bmin-w-40\b/);
      // Another admin (or the assistant) moves her to Sunnyside; the list is read again.
      act(() => { queryClient.setQueryData(["admin", "members"], [members[0], member("u1", "Rosa Diaz", { email: "rosa@x.test", neighborhood: "Sunnyside" })]); });
      await waitFor(() => expect(picker().textContent).toContain("Sunnyside"));
      // Nothing of hers is unsaved, so there is nothing to save: the old "Astoria" is gone from the picker.
      expect((within(details()).getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    });
  });

  describe("the review's fixes (TWCN-21, ADM)", () => {
    const realMatchMedia = window.matchMedia;
    afterEach(() => { window.matchMedia = realMatchMedia; });

    it("a member's Details and Notes open in a row of their own across the table, never in her actions cell (ADM-1)", () => {
      renderAdmin();
      const rosa = memberRow(/Rosa Diaz/);
      const [row, more] = [...rosa.querySelectorAll(":scope > tr")];
      expect(row!.querySelector("details")).toBeNull();
      expect(within(row as HTMLElement).getByRole("button", { name: "Make review link for Rosa Diaz" })).toBeTruthy();
      const across = more!.querySelector("td")!;
      expect(across.getAttribute("colspan")).toBe("7");
      expect([...across.querySelectorAll(":scope > div > details > summary")].map((s) => s.textContent)).toEqual(["Details", "Notes (0)"]);
      // Open, a disclosure takes the whole line.
      expect(across.firstElementChild!.className).toMatch(/\[&>details\[open\]\]:basis-full/);
      expect(card("All members").querySelector("table")!.className).not.toMatch(/min-w-/);
    });

    it("below 78rem the members are stacked rows, her actions at the row's start and Details under them (ADM-1)", () => {
      window.matchMedia = ((query: string) => ({
        matches: query.startsWith("not all"), media: query, onchange: null,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
      renderAdmin({ members: [...members, member("u2", "Lena Ortiz", { status: "pending", catalogue_number: null, neighborhood: null, directory_visible: false })] });
      const all = card("All members");
      expect(all.querySelector("table")).toBeNull();
      const rows = [...within(all).getByRole("list", { name: "Members" }).querySelectorAll<HTMLElement>(":scope > li")];
      expect(rows.map((r) => r.querySelector(":scope > div > h3")!.textContent)).toEqual(["Lena Ortiz", "Natasa Admin", "Rosa Diaz"]);
      expect(rows[0]!.className).toMatch(/flex-col items-start/);
      expect(rows[0]!.textContent).toContain("No neighborhood · Not listed · —");
      expect(within(rows[0]!).getByRole("button", { name: "Approve Lena Ortiz" })).toBeTruthy();
      expect(within(rows[2]!).getByText("Details").closest("details")).toBeTruthy();
      // Her buttons are one wrapping line, with no rule drawn between them.
      const line = within(rows[2]!).getByRole("button", { name: "Decline Rosa Diaz" }).parentElement!.parentElement!;
      for (const b of ["Make review link for Rosa Diaz", "Invite to Spotlight for Rosa Diaz"]) expect(line.contains(within(rows[2]!).getByRole("button", { name: b }))).toBe(true);
      expect(line.querySelector('[class*="border-t"]')).toBeNull();
    });

    it("crossing 78rem draws the rows again but keeps a typed note and a link shown once", async () => {
      let narrow = false;
      const heard = new Set<() => void>();
      window.matchMedia = ((query: string) => ({
        get matches() { return query.startsWith("not all") ? narrow : query.includes("reduce"); }, media: query, onchange: null,
        addEventListener: (_: string, f: () => void) => heard.add(f), removeEventListener: (_: string, f: () => void) => heard.delete(f),
        addListener() {}, removeListener() {}, dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
      renderAdmin();
      const all = card("All members");
      fireEvent.change(within(all).getByLabelText("Add a note about Rosa Diaz (only admins see it)"), { target: { value: "Met at the salon" } });
      fake.results = [{ url: "https://x.test/r/once", expires_at: "2026-12-20T00:00:00Z" },
        { u1: { state: "active", created_at: "2026-12-01T00:00:00Z", expires_at: "2026-12-20T00:00:00Z", used_at: null } }];
      fireEvent.click(within(all).getByRole("button", { name: "Make review link for Rosa Diaz" }));
      await waitFor(() => expect((within(all).getByLabelText(/Shown once/) as HTMLInputElement).value).toBe("https://x.test/r/once"));
      act(() => { narrow = true; heard.forEach((f) => f()); });
      expect(all.querySelector("table")).toBeNull();
      expect((within(all).getByLabelText("Add a note about Rosa Diaz (only admins see it)") as HTMLTextAreaElement).value).toBe("Met at the salon");
      expect((within(all).getByLabelText(/Shown once/) as HTMLInputElement).value).toBe("https://x.test/r/once");
    });

    it("a kept link is offered again only while it is still her live one, never once revoked or replaced", async () => {
      let narrow = false;
      const heard = new Set<() => void>();
      window.matchMedia = ((query: string) => ({
        get matches() { return query.startsWith("not all") ? narrow : query.includes("reduce"); }, media: query, onchange: null,
        addEventListener: (_: string, f: () => void) => heard.add(f), removeEventListener: (_: string, f: () => void) => heard.delete(f),
        addListener() {}, removeListener() {}, dispatchEvent: () => false,
      })) as unknown as typeof window.matchMedia;
      const live = (expires_at: string) => ({ u1: { state: "active", created_at: "2026-12-01T00:00:00Z", expires_at, used_at: null } });
      const { queryClient } = renderAdmin();
      const all = card("All members");
      fake.results = [{ url: "https://x.test/r/once", expires_at: "2026-12-20T00:00:00.000Z" }, live("2026-12-20T00:00:00.000Z")];
      fireEvent.click(within(all).getByRole("button", { name: "Make review link for Rosa Diaz" }));
      await waitFor(() => expect(within(all).getByText(/Review link open until/)).toBeTruthy());
      act(() => { narrow = true; heard.forEach((f) => f()); });
      expect((within(all).getByLabelText(/Shown once/) as HTMLInputElement).value).toBe("https://x.test/r/once");
      // Revoked elsewhere (Eve): the list reads it again, and a row drawn again no longer offers it.
      act(() => { queryClient.setQueryData(["admin", "review-links"], { u1: { state: "expired", created_at: "2026-12-01T00:00:00Z", expires_at: "2026-12-11T00:00:00.000Z", used_at: null } }); });
      act(() => { narrow = false; heard.forEach((f) => f()); });
      expect(within(all).queryByLabelText(/Shown once/)).toBeNull();
      // Replaced by a newer link: not this one either.
      act(() => { queryClient.setQueryData(["admin", "review-links"], live("2026-12-25T00:00:00.000Z")); });
      act(() => { narrow = true; heard.forEach((f) => f()); });
      expect(within(all).queryByLabelText(/Shown once/)).toBeNull();
    });

    it("a member's tier is picked, then saved with its own button: picking sends nothing (ADM-14)", async () => {
      renderAdmin({ members: [members[0], member("u1", "Rosa Diaz", { email: "rosa@x.test", tier: "member", founding: false, ambassador: false })] });
      const details = memberRow(/Rosa Diaz/).querySelector("details")!;
      const save = within(details).getByRole("button", { name: "Save tier" }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      fake.reset();
      chooseValue(within(details).getByLabelText("Tier for Rosa Diaz"), "business");
      await settle();
      expect(fake.calls).toEqual([]);
      expect(save.disabled).toBe(false);
      fake.results = [undefined];
      fireEvent.click(save);
      await settle();
      expect(fake.calls[0]).toEqual(["setMemberTierFn", { id: "u1", tier: "business" }]);
    });

    it("says a saved card is charged, in Approve's question and in Approve all waiting's", async () => {
      renderAdmin({ applications: [application("a1", "Pia Pending", { card: "saved", user_id: "u1" }), application("a4", "Pia Pending again", { card: "saved", user_id: "u1" }), application("a5", "Una Unlinked", { card: "saved" }),
        application("a6", "Dee Declined", { card: "saved" }), application("a7", "Dee Declined", { email: "A6@x.test", status: "declined", reviewed_at: "2026-11-02T15:00:00Z" }), application("a2", "Noa Nocard", { card: "none" }), application("a3", "Fia Founder", { card: "saved", card_offer: "Free until January 1, 2028, then $85 a year", has_account: true })] });
      expect(within(card("Applications")).getByRole("article", { name: "Fia Founder" }).textContent).toContain("Has an account, not linked yet");
      confirm.mockResolvedValueOnce(false);
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Approve Fia Founder" }));
      expect(confirm).toHaveBeenLastCalledWith("Approve Fia Founder? We’ll email the welcome to a3@x.test. Her card is saved, so her membership starts now: Free until January 1, 2028, then $85 a year.");
      confirm.mockResolvedValueOnce(false);
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Approve Pia Pending" }));
      expect(confirm).toHaveBeenLastCalledWith("Approve Pia Pending? We’ll email the welcome to a1@x.test. Her card is saved, so her membership payment starts now.");
      confirm.mockResolvedValueOnce(false);
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Approve Una Unlinked" }));
      expect(confirm).toHaveBeenLastCalledWith("Approve Una Unlinked? We’ll email the welcome to a5@x.test. Her card is saved, so her membership payment starts once she has made her account and confirmed it.");
      confirm.mockResolvedValueOnce(false);
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Approve all waiting" }));
      expect(confirm.mock.lastCall![0]).toMatch(/^Approve all 5 waiting .* 1 of them saved a card: that membership payment starts now\. 1 more saved a card and has no account yet: that payment starts once she has made and confirmed one\.$/);
      await settle();
    });

    it("Approve's question says where the welcome goes, and the outcome line takes the focus the button lost (ADM-7, ADM-6)", async () => {
      renderAdmin({ applications: [application("a1", "Pia Pending")] });
      const row = within(card("Applications")).getByRole("article");
      fake.results = [{ applicationId: "a1", welcome: { queued: true } }, [application("a1", "Pia Pending", { status: "approved" })], members];
      fireEvent.click(within(row).getByRole("button", { name: "Approve Pia Pending" }));
      expect(confirm).toHaveBeenCalledWith("Approve Pia Pending? We’ll email the welcome to a1@x.test.");
      (document.activeElement as HTMLElement | null)?.blur();
      const said = await within(card("Applications")).findByRole("status");
      expect(said.textContent).toMatch(/^Approved Pia Pending\. The welcome email is on its way/);
      await waitFor(() => expect(document.activeElement).toBe(said));
    });

    it("while the welcome is paused, Approve's question and its outcome say none is sent", async () => {
      const counts = { inbox: 0, applications: 1, reviews: 0, bookings: 0, zoom: 0, mail: false, welcomePaused: true };
      renderAdmin({ applications: [application("a1", "Pia Pending")], counts });
      fake.results = [{ applicationId: "a1", welcome: { queued: false, reason: "paused" } }, [application("a1", "Pia Pending", { status: "approved" })], members];
      fireEvent.click(within(within(card("Applications")).getByRole("article")).getByRole("button", { name: "Approve Pia Pending" }));
      expect(confirm).toHaveBeenCalledWith("Approve Pia Pending? The welcome email is paused, so none is sent.");
      expect((await within(card("Applications")).findByRole("status")).textContent).toBe("Approved Pia Pending. The welcome email is paused, so this person hasn’t been emailed.");
    });

    it("the outcome line leaves focus where she put it since", async () => {
      renderAdmin({ applications: [application("a1", "Pia Pending")] });
      const elsewhere = document.body.appendChild(document.createElement("button"));
      fake.results = [{ applicationId: "a1", welcome: { queued: true } }, [application("a1", "Pia Pending", { status: "approved" })], members];
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Approve Pia Pending" }));
      elsewhere.focus();
      await within(card("Applications")).findByRole("status");
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.remove();
    });

    it("after Add note, focus goes back to the note field (ADM-6)", async () => {
      renderAdmin({ applications: [application("a1", "Pia Baker")] });
      const field = within(card("Applications")).getByLabelText(/Add a note about Pia Baker/) as HTMLTextAreaElement;
      fake.results = ["n1", [], []];
      fireEvent.change(field, { target: { value: "Wants May salon" } });
      const add = within(card("Applications")).getByRole("button", { name: "Add note" });
      add.focus();
      fireEvent.click(add);
      await waitFor(() => expect(field.value).toBe(""));
      await waitFor(() => expect(document.activeElement).toBe(field));
    });
  });

  describe("duplicates, member summary and admin activity (CRM-072/073, CRM-038, 0007)", () => {
    it("flags a possible duplicate on its row, counts it, and filters to just those", () => {
      renderAdmin({ applications: [application("a1", "Pia Baker", { duplicate: "member" }), application("a2", "Lu Smith")] });
      const apps = card("Applications");
      expect(within(apps).getByText(/1 possible duplicate ·/)).toBeTruthy();
      const pia = within(apps).getByRole("article", { name: "Pia Baker" });
      expect(within(pia).getByText("Possible duplicate")).toBeTruthy();
      expect(pia.textContent).toContain("This email already belongs to a member");
      expect(within(apps).getByRole("article", { name: "Lu Smith" }).textContent).not.toContain("Possible duplicate");
      chooseValue(within(apps).getByLabelText("Status"), "duplicate");
      expect(within(apps).getAllByRole("article").map((a) => a.querySelector("h3")!.textContent)).toEqual(["Pia Baker"]);
    });

    it("a flagged duplicate can be closed: asked first, one call, and the card says what happened", async () => {
      fake.results = [[application("a1", "Pia Baker", { duplicate: "member" }), application("a2", "Lu Smith")]];
      renderAdmin({ applications: FETCH });
      const apps = card("Applications");
      const pia = await within(apps).findByRole("article", { name: "Pia Baker" });
      // Only a flagged application offers it.
      expect(within(within(apps).getByRole("article", { name: "Lu Smith" })).queryByRole("button", { name: /duplicate/i })).toBeNull();
      fake.results = [undefined, [application("a1", "Pia Baker", CLOSED), application("a2", "Lu Smith")], members];
      fireEvent.click(within(pia).getByRole("button", { name: "Close Pia Baker’s application as a duplicate" }));
      expect(confirm).toHaveBeenCalledWith("Close Pia Baker’s application as a duplicate? It stays on file and leaves the pending list. No email is sent.");
      await waitFor(() => expect(fake.calls).toContainEqual(["closeAsDuplicateFn", { id: "a1", closed: true }]));
      expect((await within(apps).findByRole("status")).textContent).toBe("Closed Pia Baker’s application as a duplicate. It stays on file; no email was sent.");
      await waitFor(() => expect(within(within(apps).getByRole("article", { name: "Pia Baker" })).getByText("Closed as duplicate")).toBeTruthy());
      expect(fake.calls.some((c) => c[0] === "reviewApplicationFn" || c[0] === "declineAndEmailFn" || c[0] === "approveAndWelcomeFn")).toBe(false);
      expect(emailApproval).not.toHaveBeenCalled();
    });

    it("says no when she declines to close it, and shows the server's refusal when it isn't a duplicate after all", async () => {
      fake.results = [[application("a1", "Pia Baker", { duplicate: "applications" })]];
      renderAdmin({ applications: FETCH });
      const apps = card("Applications");
      const close = within(await within(apps).findByRole("article", { name: "Pia Baker" })).getByRole("button", { name: /Close Pia Baker/ });
      confirm.mockReturnValueOnce(false);
      fireEvent.click(close);
      await settle();
      expect(fake.calls.some((c) => c[0] === "closeAsDuplicateFn")).toBe(false);
      fake.results = [new Error("No other application and no member has this email, so this application isn’t a duplicate. Nothing was changed.")];
      fireEvent.click(close);
      expect((await within(apps).findByRole("alert")).textContent).toBe("Pia Baker: No other application and no member has this email, so this application isn’t a duplicate. Nothing was changed.");
    });

    it("a closed duplicate reads as closed, waits on nobody, takes no decision and offers only Reopen", async () => {
      fake.results = [[application("a1", "Pia Baker", CLOSED), application("a2", "Lu Smith")]];
      renderAdmin({ applications: FETCH });
      await within(card("Applications")).findByRole("article", { name: "Pia Baker" });
      const apps = card("Applications");
      const names = () => within(apps).queryAllByRole("article").map((a) => a.querySelector("h3")!.textContent);
      expect(within(apps).getByText(/1 pending · 2 in total/)).toBeTruthy();
      const pia = () => within(apps).getByRole("article", { name: "Pia Baker" });
      expect(within(pia()).getByText("Closed as duplicate")).toBeTruthy();
      expect(pia().textContent).toMatch(/Closed as a duplicate Dec 5, 2026 by Natasa Admin\. It takes no decision while it is closed\./);
      expect(within(pia()).queryByRole("button", { name: /^(approve|decline|close)/i })).toBeNull();
      chooseValue(within(apps).getByLabelText("Status"), "pending");
      expect(names()).toEqual(["Lu Smith"]);
      chooseValue(within(apps).getByLabelText("Status"), "closed");
      expect(names()).toEqual(["Pia Baker"]);
      confirm.mockReturnValueOnce(false);
      fireEvent.click(within(pia()).getByRole("button", { name: "Reopen Pia Baker’s application" }));
      await settle();
      expect(fake.calls.some((c) => c[0] === "closeAsDuplicateFn")).toBe(false);
      fake.results = [undefined, [application("a1", "Pia Baker"), application("a2", "Lu Smith")], members];
      fireEvent.click(within(pia()).getByRole("button", { name: "Reopen Pia Baker’s application" }));
      expect(confirm).toHaveBeenLastCalledWith("Reopen Pia Baker’s application? It goes back to the pending list and waits on a decision. No email is sent.");
      await waitFor(() => expect(fake.calls).toContainEqual(["closeAsDuplicateFn", { id: "a1", closed: false }]));
      expect((await within(apps).findByRole("status")).textContent).toBe("Reopened Pia Baker’s application. It is pending again.");
      // The refreshed list: she has left the closed filter and waits under Pending again.
      await waitFor(() => expect(names()).toEqual([]));
      chooseValue(within(apps).getByLabelText("Status"), "pending");
      expect(names()).toEqual(["Pia Baker", "Lu Smith"]);
      expect(within(apps).getByText(/2 pending · 2 in total/)).toBeTruthy();
    });

    it("a member's Details open on her newsletter state, application count and member-since", () => {
      renderAdmin({ members: [member("u1", "Rosa Diaz", { newsletter: { consent: 1 }, applications: 2, member_since: "2025-03-04T12:00:00Z" })] });
      const summary = within(card("All members")).getByRole("list", { name: "Summary for Rosa Diaz" });
      expect(within(summary).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["Newsletter (consented)", "2 applications", "Member since Mar 4, 2025"]);
    });

    it("a member's Details keep her reviews, handled ones included, with what she answered (audit A-29)", () => {
      const answers = { full_name: "Rosa D.", email: "rosa@x.test", membership: "contact_me", correction_requests: ["req_info_correction"], other_note: "" };
      renderAdmin({ "review-history": { u1: [
        { id: "r2", member_id: "u1", full_name: "Rosa Diaz", created_at: "2026-11-20T10:00:00Z", status: "new", handled_at: null, answers },
        { id: "r1", member_id: "u1", full_name: "Rosa Diaz", created_at: "2026-11-09T15:00:00Z", status: "done", handled_at: "2026-11-10T09:00:00Z", answers },
      ] } });
      const past = within(card("All members")).getByRole("region", { name: "Member reviews from Rosa Diaz" });
      const items = [...past.querySelectorAll("details")];
      expect(items.map((d) => d.querySelector("summary")!.textContent)).toEqual(["Sent Nov 20, 2026 · Waiting", "Sent Nov 9, 2026 · Handled Nov 10, 2026"]);
      expect(items[1]!.textContent).toMatch(/Information correction/);
      expect(within(card("All members")).getByRole("region", { name: "Member reviews from Natasa Admin" }).textContent).toMatch(/No review answered yet\./);
    });

    it("says no review was answered only once her reviews have loaded", () => {
      fake.results = [new Promise(() => undefined)];
      renderAdmin({ "review-history": FETCH });
      expect(within(card("All members")).getByRole("region", { name: "Member reviews from Rosa Diaz" }).textContent).not.toMatch(/No review answered yet/);
    });

    it("lists who did what, newest first, as the server says it, and shows older activity on request (SYE-68)", async () => {
      const entry = (n: number, actor: string, text: string, at: string) => ({ key: `l${n}`, at, actor, text });
      renderAdmin({ activity: { entries: [
        entry(2, "Natasa", "put Rosa Diaz in the North Brooklyn Founding 50 cohort", "2026-11-02T10:00:00Z"),
        entry(1, "The site", "removed 2 accounts never confirmed in 30 days", "2026-11-01T10:00:00Z"),
      ], more: true } });
      const activity = card("Admin activity");
      // The date and the time of day, in the admin's own zone (ADM-16): same-day actions read in order.
      const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      expect(within(activity).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        `Natasa put Rosa Diaz in the North Brooklyn Founding 50 cohort · Nov 2, 2026, ${time("2026-11-02T10:00:00Z")}`,
        `The site removed 2 accounts never confirmed in 30 days · Nov 1, 2026, ${time("2026-11-01T10:00:00Z")}`,
      ]);
      expect([...activity.querySelectorAll("time")].map((t) => t.getAttribute("datetime"))).toEqual(["2026-11-02T10:00:00Z", "2026-11-01T10:00:00Z"]);
      expect(activity.textContent).toContain("2+ recorded actions");
      fake.results = [{ entries: [], more: false }];
      fireEvent.click(within(activity).getByRole("button", { name: "Show older activity" }));
      await settle();
      expect(fake.calls).toEqual([["adminActivityFn", { query: "", pages: 2 }]]);
    });
  });

  describe("logged actions and newsletter (CRM-057/058/093)", () => {
    it("shows a logged action on an application and lets an admin add another", async () => {
      renderAdmin({
        applications: [application("a1", "Pia Baker")],
        "logged-actions": [{
          id: "la1", application_id: "a1", member_id: null, kind: "call", action_date: "2026-11-01", note: "Intro",
          removed_at: null, author_name: "Natasa", created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z",
        }],
      });
      const row = within(card("Applications")).getByRole("article", { name: "Pia Baker" });
      expect(within(row).getByText((_, el) => el?.textContent === "Call · 2026-11-01 — Intro")).toBeTruthy();
      expect(within(row).getByText("Logged actions (1)")).toBeTruthy();
      chooseValue(within(row).getByLabelText("Type"), "meeting");
      fireEvent.change(within(row).getByLabelText("Date"), { target: { value: "2026-11-09" } });
      fake.results = ["la2", [{
        id: "la1", application_id: "a1", member_id: null, kind: "call", action_date: "2026-11-01", note: "Intro",
        removed_at: null, author_name: "Natasa", created_at: "2026-11-02T10:00:00Z", updated_at: "2026-11-02T10:00:00Z",
      }, {
        id: "la2", application_id: "a1", member_id: null, kind: "meeting", action_date: "2026-11-09", note: "",
        removed_at: null, author_name: "Natasa", created_at: "2026-11-09T10:00:00Z", updated_at: "2026-11-09T10:00:00Z",
      }]];
      fireEvent.click(within(row).getByRole("button", { name: "Log action" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["addLoggedActionFn", { applicationId: "a1", kind: "meeting", actionDate: "2026-11-09", note: "" }]));
    });

    it("lists newsletter subscribers and filters them with the page search", async () => {
      renderAdmin({ newsletter: [
        { id: "n1", email: "new@x.test", full_name: "New", source: "website", consent: 1, subscribed_at: "2026-11-01T00:00:00Z" },
        { id: "n2", email: "old@x.test", full_name: "", source: "beehiiv", consent: null, subscribed_at: "2025-01-01T00:00:00Z" },
      ] });
      const panel = card("Newsletter");
      expect(within(panel).getByText("new@x.test")).toBeTruthy();
      expect(within(panel).getByText(/Consented · Website/)).toBeTruthy();
      expect(within(panel).getByText(/Imported — consent unknown · Beehiiv/)).toBeTruthy();
      fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "old@" } });
      expect(within(panel).queryByText("new@x.test")).toBeNull();
      expect(within(panel).getByText("old@x.test")).toBeTruthy();
    });
  });

  it("an old /admin#<card> link (alert emails, bookmarks) forwards to that card's page", () => {
    window.history.replaceState(null, "", "/admin#bookings");
    try {
      renderAdmin({}, [], Page);
      expect(navigate).toHaveBeenCalledWith({ to: "/admin/$section", params: { section: "bookings" }, replace: true });
    } finally {
      window.history.replaceState(null, "", "/");
      navigate.mockReset();
    }
  });

  describe("applications", () => {
    it("lists applications in the server's order (pending first) and says whether each is linked to an account", async () => {
      fake.results = [[
        application("a-pend", "Pia Pending", { user_id: "u9" }),
        application("a-old", "Old Approved", { status: "approved", created_at: "2026-11-05T00:00:00Z", reviewed_at: "2026-11-06T00:00:00Z", reviewed_by: "admin-1" }),
      ]];
      renderAdmin({ applications: FETCH });
      const rows = await within(card("Applications")).findAllByRole("article");
      expect(rows.map((r) => within(r).getByRole("heading").textContent)).toEqual(["Pia Pending", "Old Approved"]);
      expect(rows[0].textContent).toMatch(/Linked to an account/);
      expect(rows[1].textContent).toMatch(/No account yet/);
      expect(rows[1].textContent).toMatch(/by Natasa Admin/);
      expect(rows[0].textContent).toMatch(/Industry/);
      expect(card("Applications").textContent).toMatch(/1 pending · 2 in total/);
    });

    it("approves an application and shows the new status after the refetch", async () => {
      fake.results = [[application("a1", "Pia Pending")]];
      renderAdmin({ applications: FETCH });
      const row = await within(card("Applications")).findByRole("article");
      fake.results = [
        { applicationId: "a1", welcome: { queued: true } }, // approve and welcome: one command
        [application("a1", "Pia Pending", { status: "approved", reviewed_at: "2026-11-08T12:00:00Z", reviewed_by: "admin-1" })],
        members, // members refetch
      ];
      fireEvent.click(within(row).getByRole("button", { name: /approve/i }));
      await waitFor(() => expect(fake.calls).toContainEqual(["approveAndWelcomeFn", { kind: "application", id: "a1", was: "pending" }]));
      const updated = () => within(card("Applications")).getByRole("article");
      await waitFor(() => expect(updated().textContent).toMatch(/Approved/));
      expect(updated().textContent).toMatch(/by Natasa Admin/);
      // The browser makes no second call for the welcome, and no plain status call either.
      expect(emailApproval).not.toHaveBeenCalled();
      expect(fake.calls.some((c) => c[0] === "reviewApplicationFn")).toBe(false);
      await waitFor(() => expect(within(card("Applications")).getByRole("status").textContent).toBe("Approved Pia Pending. The welcome email is on its way; whether it went shows on the row."));
    });

    it("keeps the outcome in the card when the decided row leaves the list, until it is dismissed", async () => {
      fake.results = [[application("a1", "Pia Pending")]];
      renderAdmin({ applications: FETCH });
      const row = await within(card("Applications")).findByRole("article");
      chooseValue(within(card("Applications")).getByLabelText("Status"), "pending");
      fake.results = [
        { applicationId: "a1", welcome: { queued: true } },
        [application("a1", "Pia Pending", { status: "approved", reviewed_at: "2026-11-08T12:00:00Z", reviewed_by: "admin-1" })],
        members,
      ];
      fireEvent.click(within(row).getByRole("button", { name: /approve/i }));
      await waitFor(() => expect(within(card("Applications")).queryByRole("article")).toBeNull());
      await waitFor(() => expect(within(card("Applications")).getByRole("status").textContent).toBe("Approved Pia Pending. The welcome email is on its way; whether it went shows on the row."));
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Dismiss this message" }));
      expect(within(card("Applications")).queryByRole("status")).toBeNull();
    });

    it("a failed welcome shows as failed on its row, with Send it again to the same application (task M-7b)", async () => {
      renderAdmin({ applications: [application("a1", "Pia Pending", { status: "approved" })], "decision-mails": { "welcome:a1": { state: "failed", at: "2026-11-08T12:00:00Z" } } });
      const row = within(card("Applications")).getByRole("article");
      expect(within(row).getByRole("alert").textContent).toBe("Welcome email: failed, so this person hasn’t been told · Nov 8, 2026");
      fake.results = [{ "welcome:a1": { state: "waiting", at: "2026-11-08T12:05:00Z" } }];
      fireEvent.click(within(row).getByRole("button", { name: "Send the welcome email to Pia Pending again" }));
      await waitFor(() => expect(within(row).getByText("Welcome email: waiting to send")).toBeTruthy());
      expect(emailApproval.mock.calls).toEqual([["a1"]]);
      expect(fake.calls).toContainEqual(["decisionMailsFn"]);
      expect(within(row).queryByRole("button", { name: /again/ })).toBeNull();
    });

    it("keeps Decline the quiet button, even alone after an approval", () => {
      renderAdmin({ applications: [application("a1", "Pia Pending"), application("a2", "Lu Smith", { status: "approved" })] });
      const [pending, approved] = within(card("Applications")).getAllByRole("article");
      expect(within(pending).getByRole("button", { name: /^approve/i }).className).not.toContain("twc-btn--outline");
      for (const row of [pending, approved]) {
        expect(within(row).getByRole("button", { name: /^decline/i }).className).toContain("twc-btn--outline");
      }
    });

    it("each decision email's delivery state shows on the row: waiting, then sent with its date", () => {
      renderAdmin({ applications: [application("a1", "Pia Pending", { status: "approved" }), application("a2", "Lu Smith", { status: "declined" })], "decision-mails": {
        "welcome:a1": { state: "sent", at: "2026-11-08T12:00:00Z" }, "decline:application:a2": { state: "waiting", at: "2026-11-09T12:00:00Z" },
      } });
      const [pia, lu] = within(card("Applications")).getAllByRole("article");
      expect(within(pia).getByText("Welcome email: sent · Nov 8, 2026")).toBeTruthy();
      expect(within(lu).getByText("Decline email: waiting to send")).toBeTruthy();
      expect(within(card("Applications")).queryByRole("button", { name: /again/ })).toBeNull();
    });

    it("says when she was already approved: nothing was sent, and nothing is offered again", async () => {
      fake.results = [[application("a1", "Pia Pending")]];
      renderAdmin({ applications: FETCH });
      const row = await within(card("Applications")).findByRole("article");
      fake.results = [{ applicationId: "a1", welcome: { queued: false, reason: "already-approved" } }];
      fireEvent.click(within(row).getByRole("button", { name: /approve/i }));
      expect((await within(card("Applications")).findByRole("status")).textContent).toBe("Pia Pending was already approved, so no email was sent.");
      expect(within(card("Applications")).queryByRole("button", { name: /again/ })).toBeNull();
    });

    describe("declining", () => {
      const openDecline = async () => {
        fake.results = [[application("a1", "Pia Pending", { email: "pia@x.test" })]];
        renderAdmin({ applications: FETCH });
        const row = await within(card("Applications")).findByRole("article");
        fireEvent.click(within(row).getByRole("button", { name: "Decline Pia Pending" }));
        return { row, dialog: within(row).getByRole("alertdialog", { name: "Decline Pia Pending?" }) };
      };
      const sent = () => fake.calls.filter((c) => c[0] === "declineAndEmailFn");

      it("shows the exact email and who it goes to, before anything changes", async () => {
        const { dialog } = await openDecline();
        expect(within(dialog).getByText("pia@x.test")).toBeTruthy();
        expect(within(dialog).getByText("About your application to The Women’s Collective")).toBeTruthy();
        expect(dialog.textContent).toMatch(/Dear Pia Pending,/);
        expect(dialog.textContent).toMatch(/aren’t able to offer you a membership/);
        expect(confirm).not.toHaveBeenCalled();
        expect(fake.calls.some((c) => c[0] === "reviewApplicationFn")).toBe(false);
        expect(sent()).toEqual([]);
      });

      it("Keep as is changes nothing and sends nothing", async () => {
        const { row, dialog } = await openDecline();
        fireEvent.click(within(dialog).getByRole("button", { name: "Keep as is" }));
        expect(within(row).queryByRole("alertdialog")).toBeNull();
        await settle();
        expect(fake.calls.some((c) => c[0] === "reviewApplicationFn")).toBe(false);
        expect(sent()).toEqual([]);
      });

      it("Decline without email declines and sends nothing", async () => {
        const { dialog } = await openDecline();
        fireEvent.click(within(dialog).getByRole("button", { name: "Decline without email" }));
        await waitFor(() => expect(fake.calls).toContainEqual(["reviewApplicationFn", { id: "a1", status: "declined", was: "pending" }]));
        await waitFor(() => expect(within(card("Applications")).getByRole("status").textContent).toBe("Declined Pia Pending. No email was sent."));
        expect(sent()).toEqual([]);
        expect(emailApproval).not.toHaveBeenCalled();
      });

      it("Decline and send email goes through the sending path and says the email is on its way", async () => {
        const { dialog } = await openDecline();
        fake.results = [{ queued: true, topic: "decline:application:a1" }];
        fireEvent.click(within(dialog).getByRole("button", { name: "Decline and send email" }));
        expect((await within(card("Applications")).findByRole("status")).textContent).toBe("Declined Pia Pending. The email is on its way; whether it went shows on the row.");
        expect(sent()).toEqual([["declineAndEmailFn", { kind: "application", id: "a1", was: "pending" }]]);
        expect(fake.calls.some((c) => c[0] === "reviewApplicationFn")).toBe(false);
      });

      it("another admin's decision while the question is open is not undone: hers goes with what she was looking at, and the row shows what stands", async () => {
        fake.results = [[application("a1", "Pia Pending", { email: "pia@x.test" })]];
        const { queryClient } = renderAdmin({ applications: FETCH });
        const row = await within(card("Applications")).findByRole("article");
        fireEvent.click(within(row).getByRole("button", { name: "Decline Pia Pending" }));
        const approved = application("a1", "Pia Pending", { email: "pia@x.test", status: "approved" });
        queryClient.setQueryData(["admin", "applications"], [approved]);
        await waitFor(() => expect(within(card("Applications")).getByRole("article").textContent).toMatch(/Approved/));
        const refused = "Maya Chen has already approved this application, so this decision wasn’t saved.";
        fake.results = [new Refusal(refused, 409, "DECIDED_MEANWHILE"), [approved]];
        fireEvent.click(screen.getByRole("button", { name: "Decline and send email" }));
        expect((await within(card("Applications")).findByRole("alert")).textContent).toBe(`Pia Pending: ${refused}`);
        expect(sent()).toEqual([["declineAndEmailFn", { kind: "application", id: "a1", was: "pending" }]]);
        await waitFor(() => expect(fake.calls.map(([name]) => name)).toContain("adminApplicationsFn"));
      });

      it("a failed decline email is an alert on the row that says the person hasn't been told", () => {
        renderAdmin({ applications: [application("a1", "Pia Pending", { status: "declined" })], "decision-mails": { "decline:application:a1": { state: "failed", at: "2026-11-08T12:00:00Z" } } });
        expect(within(card("Applications")).getByRole("alert").textContent).toBe("Decline email: failed, so this person hasn’t been told · Nov 8, 2026");
        // A decline has nothing to send again from here.
        expect(within(card("Applications")).queryByRole("button", { name: /again/ })).toBeNull();
      });

      it("members: the same choice, to her newest application's address", async () => {
        renderAdmin({
          members: [member("u2", "Lena Ortiz", { status: "pending", catalogue_number: null, email: "lena@x.test" })],
          applications: [application("a2", "Lena O.", { email: "applied@x.test", user_id: "u2" })],
        });
        const row = memberRow(/Lena Ortiz/);
        fireEvent.click(within(row).getByRole("button", { name: "Decline Lena Ortiz" }));
        const dialog = within(row).getByRole("alertdialog", { name: "Decline Lena Ortiz?" });
        expect(within(dialog).getByText("applied@x.test")).toBeTruthy();
        expect(dialog.textContent).toMatch(/Dear Lena O\.,/);
        fake.results = [{ queued: true, topic: "decline:member:u2" }];
        fireEvent.click(within(dialog).getByRole("button", { name: "Decline and send email" }));
        await waitFor(() => expect(sent()).toEqual([["declineAndEmailFn", { kind: "member", id: "u2", was: "pending" }]]));
        expect(fake.calls.some((c) => c[0] === "setMemberStatusFn")).toBe(false);
      });

      it("members: with no address on file, sending is off but declining still works", () => {
        renderAdmin({ members: [member("u3", "Noor Haddad", { status: "pending", catalogue_number: null, email: null })] });
        const row = memberRow(/Noor Haddad/);
        fireEvent.click(within(row).getByRole("button", { name: "Decline Noor Haddad" }));
        const dialog = within(row).getByRole("alertdialog");
        expect(within(dialog).getByText("No email address on file")).toBeTruthy();
        expect((within(dialog).getByRole("button", { name: "Decline and send email" }) as HTMLButtonElement).disabled).toBe(true);
        expect((within(dialog).getByRole("button", { name: "Decline without email" }) as HTMLButtonElement).disabled).toBe(false);
      });
    });

    it("asks before approving, and offers Undo decline on a declined application", async () => {
      fake.results = [[application("a1", "Pia Pending", { status: "declined", reviewed_at: "2026-11-08T12:00:00Z" })]];
      renderAdmin({ applications: FETCH });
      const row = await within(card("Applications")).findByRole("article");
      expect(within(row).getByRole("button", { name: /undo decline/i })).toBeTruthy();
      confirm.mockReturnValueOnce(false);
      fireEvent.click(within(row).getByRole("button", { name: /undo decline/i }));
      expect(fake.calls.some((c) => c[0] === "reviewApplicationFn")).toBe(false);
      expect(confirm).toHaveBeenLastCalledWith("Undo decline for Pia Pending? She’ll go back to pending.");
      fake.results = [null, [application("a1", "Pia Pending", { status: "pending" })], members];
      confirm.mockReturnValueOnce(true);
      fireEvent.click(within(row).getByRole("button", { name: /undo decline/i }));
      await waitFor(() => expect(fake.calls).toContainEqual(["reviewApplicationFn", { id: "a1", status: "pending", was: "declined" }]));
      expect(emailApproval).not.toHaveBeenCalled();
      expect((await within(card("Applications")).findByRole("status")).textContent).toBe("Undid the decline for Pia Pending. Back to pending; no email was sent.");
    });

    it("shows a refused decision as an alert that names her, and re-enables the buttons", async () => {
      fake.results = [[application("a1", "Pia Pending")]];
      renderAdmin({ applications: FETCH });
      const row = await within(card("Applications")).findByRole("article");
      fake.results = [new Error("permission denied")];
      const approve = within(row).getByRole("button", { name: /approve/i }) as HTMLButtonElement;
      fireEvent.click(approve);
      expect((await within(card("Applications")).findByRole("alert")).textContent).toBe("Pia Pending: permission denied");
      expect(approve.disabled).toBe(false);
    });

    it("says when reviewer names can't load, with a Retry, instead of hiding it", async () => {
      fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
      renderAdmin({ applications: [application("a1", "Pia Pending", { status: "approved", reviewed_by: "admin-1" })], members: FETCH });
      const alert = await within(card("Applications")).findByRole("alert");
      expect(alert.textContent).toMatch(/member names/i);
      fake.results = [members];
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Try again" }));
      await waitFor(() => expect(within(card("Applications")).getByRole("article").textContent).toMatch(/by Natasa Admin/));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("shows a load error with a Retry that refetches", async () => {
      fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
      renderAdmin({ applications: FETCH });
      await within(card("Applications")).findByRole("alert");
      fake.results = [[application("a1", "Pia Pending")]];
      fireEvent.click(within(card("Applications")).getByRole("button", { name: "Try again" }));
      expect(await within(card("Applications")).findByRole("article")).toBeTruthy();
    });
  });

  const booking = { id: "b1", user_id: "u1", preferred_date: "2026-12-03", preferred_time: "Morning", notes: "", status: "requested", created_at: "" };

  it("bookings: Confirm updates the booking and shows it confirmed", async () => {
    renderAdmin({ bookings: [booking] });
    const row = within(card("Headshot bookings")).getByRole("article");
    expect(row.textContent).toMatch(/Rosa Diaz/);
    expect(row.textContent).toMatch(/Morning/);
    fake.results = [null, [{ ...booking, status: "confirmed" }]];
    const confirm = within(row).getByRole("button", { name: /confirm/i });
    confirm.focus();
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.calls).toContainEqual(["setBookingStatusFn", { id: "b1", status: "confirmed", was: "requested", date: "2026-12-03", time: "Morning" }]));
    await waitFor(() => expect(within(card("Headshot bookings")).getByRole("article").textContent).toMatch(/Confirmed/));
    await waitFor(() => expect(document.activeElement).toBe(within(card("Headshot bookings")).getByRole("heading", { name: "Rosa Diaz" })));
  });

  it("bookings: when member names fail, shows an inline error with Retry instead of Unknown member", async () => {
    fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
    renderAdmin({ bookings: [booking], members: FETCH });
    // The read and its retry both fail before the alert shows: wait for it, not a fixed pause (a slower host misses 20 ms).
    const alert = await within(card("Headshot bookings")).findByRole("alert", {}, { timeout: 4000 });
    expect(alert.textContent).toMatch(/member names/i);
    expect(screen.queryByText(/unknown member/i)).toBeNull();
    fake.results = [members];
    fireEvent.click(within(card("Headshot bookings")).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(within(card("Headshot bookings")).getByRole("article").textContent).toMatch(/Rosa Diaz/));
  });

  it("members: the table scrolls in a focusable, labelled region", () => {
    renderAdmin();
    const region = within(card("All members")).getByRole("region", { name: "Members" });
    expect(region.tabIndex).toBe(0);
    expect(within(region).getByRole("table")).toBeTruthy();
  });

  it("members: Make review link shows the URL once, to copy, and refreshes the link state", async () => {
    renderAdmin({ members: [member("u1", "Rosa Diaz")], "review-links": {} });
    const row = memberRow(/Rosa Diaz/);
    fake.results = [{ url: "https://new.example/review?t=abc", expires_at: "2026-12-09T15:00:00Z" },
      { u1: { state: "active", created_at: "2026-11-09T15:00:00Z", expires_at: "2026-12-09T15:00:00Z", used_at: null } }];
    fireEvent.click(within(row).getByRole("button", { name: "Make review link for Rosa Diaz" }));
    const url = (await within(row).findByRole("textbox", { name: /Shown once/ })) as HTMLInputElement;
    expect(url.value).toBe("https://new.example/review?t=abc");
    expect(url.readOnly).toBe(true);
    expect(fake.calls[0]).toEqual(["mintReviewLinkFn", { member_id: "u1", purpose: "review" }]);
    await waitFor(() => expect(row.textContent).toMatch(/Review link open until/));
    expect(within(row).getByRole("button", { name: "Revoke the review link for Rosa Diaz" })).toBeTruthy();
    expect(within(row).getByRole("button", { name: "New review link for Rosa Diaz" }).textContent).toBe("New review link");
  });

  it("members: Revoke closes a live link; pending members get no link control", async () => {
    const live = { state: "active", created_at: "2026-11-09T15:00:00Z", expires_at: "2026-12-09T15:00:00Z", used_at: null };
    renderAdmin({ members: [member("u1", "Rosa Diaz"), member("u2", "Lena Ortiz", { status: "pending" })], "review-links": { u1: live } });
    expect(within(memberRow(/Lena Ortiz/)).queryByRole("button", { name: /review link/ })).toBeNull();
    const row = memberRow(/Rosa Diaz/);
    fake.results = [1, { u1: { ...live, state: "expired" } }];
    const revoke = within(row).getByRole("button", { name: "Revoke the review link for Rosa Diaz" });
    revoke.focus();
    fireEvent.click(revoke);
    await waitFor(() => expect(row.textContent).toMatch(/Review link closed/));
    // Revoke went with the link: focus is on the button that makes another.
    await waitFor(() => expect(document.activeElement?.getAttribute("aria-label")).toMatch(/review link for Rosa Diaz/));
    expect(fake.calls[0]).toEqual(["revokeReviewLinkFn", { member_id: "u1", purpose: "review" }]);
  });

  it("members: Invite to Spotlight makes a separate Spotlight link, shown once (CRM-083)", async () => {
    renderAdmin({ members: [member("u1", "Rosa Diaz")] });
    const row = memberRow(/Rosa Diaz/);
    fake.results = [{ url: "https://new.example/spotlight?t=abc", expires_at: "2026-12-09T15:00:00Z" },
      { u1: { state: "active", created_at: "2026-11-09T15:00:00Z", expires_at: "2026-12-09T15:00:00Z", used_at: null } }];
    fireEvent.click(within(row).getByRole("button", { name: "Invite to Spotlight for Rosa Diaz" }));
    const url = (await within(row).findByRole("textbox", { name: /Shown once/ })) as HTMLInputElement;
    expect(url.value).toBe("https://new.example/spotlight?t=abc");
    expect(fake.calls[0]).toEqual(["mintReviewLinkFn", { member_id: "u1", purpose: "spotlight" }]);
    await waitFor(() => expect(row.textContent).toMatch(/Spotlight link open until/));
    expect(within(row).getByRole("button", { name: "Make review link for Rosa Diaz" }).textContent).toBe("Make review link");
  });

  // The owner's question, 2026-12-14: how to write back to a person, from wherever her request is read.
  it("every request on the admin links to the address of the woman who sent it, encoded so it can't add to the message", () => {
    const link = (title: string, article: string) => within(within(card(title)).getByRole("article", { name: article })).getAllByRole("link", { name: /@/ }).map((a) => [a.textContent, a.getAttribute("href")]);
    renderAdmin({
      applications: [{ ...application("a1", "Pia Baker"), email: "pia?bcc=boss@x.test" }],
      bookings: [{ id: "b1", user_id: "u1", preferred_date: "2026-12-20", preferred_time: "Morning", notes: null, status: "requested", created_at: "2026-11-09T15:00:00Z", payment_id: null, payment_status: null, payment_cents: null }],
      reviews: [{ id: "r1", member_id: "u1", full_name: "Rosa Diaz", created_at: "2026-11-09T15:00:00Z", answers: { full_name: "Rosa D.", email: "new@x.test", membership: "keep" } }],
      spotlights: [{ id: "s1", full_name: "Rosa Diaz", business: "", neighborhood: "", created_at: "2026-11-09T15:00:00Z", imported: false, member_id: "u1", email: "rosa@x.test", answers: {} }],
    });
    expect(link("Applications", "Pia Baker")).toEqual([["pia?bcc=boss@x.test", "mailto:pia%3Fbcc%3Dboss@x.test"]]);
    expect(link("Headshot bookings", "Rosa Diaz")).toEqual([["rosa@x.test", "mailto:rosa@x.test"]]);
    expect(link("Member reviews", "Rosa Diaz")[0]).toEqual(["new@x.test", "mailto:new@x.test"]);
    expect(link("Spotlight answers", "Rosa Diaz")).toEqual([["rosa@x.test", "mailto:rosa@x.test"]]);
    expect(within(card("All members")).getAllByRole("link", { name: "rosa@x.test" })[0]!.getAttribute("href")).toBe("mailto:rosa@x.test");
  });

  it("an answer links as an address only when it is one, and half a character in it can't take the page down (Devin on #291)", () => {
    const video = "https://www.tiktok.com/@rosa.diaz/video/123";
    renderAdmin({ reviews: [{ id: "r1", member_id: "u1", full_name: "Rosa Diaz", created_at: "2026-11-09T15:00:00Z", answers: { full_name: video, email: "ro\ud800sa@x.test", membership: "keep" } }] });
    const row = within(card("Member reviews")).getByRole("article", { name: "Rosa Diaz" });
    expect(within(row).getByText(video).tagName).toBe("DD");
    expect(within(row).getAllByRole("link", { name: /@x\.test/ })[0]!.getAttribute("href")).toBe("mailto:rosa@x.test");
  });

  it("Spotlight answers: lists sent and imported answers with the question's words (CRM-037, CRM-097)", () => {
    renderAdmin({ spotlights: [
      { id: "s1", full_name: "Rosa Diaz", business: "Rosa’s", neighborhood: "Astoria", created_at: "2026-11-09T15:00:00Z", imported: false, member_id: "u1", email: "rosa@x.test",
        answers: { "What Inspired You to Start": "Bread." } },
      { id: "s2", full_name: "Nell Fixture", business: "", neighborhood: "", created_at: "2026-10-01T12:00:00Z", imported: true, member_id: null, email: null,
        answers: { "Old Column": "Kept." } },
    ] });
    const panel = within(card("Spotlight answers"));
    const sent = panel.getByRole("article", { name: "Rosa Diaz" });
    expect(sent.textContent).toMatch(/Rosa’s · Astoria · Sent/);
    expect(sent.textContent).toMatch(/What inspired you to start your business or practice\?Bread\./);
    expect(panel.getByRole("article", { name: "Nell Fixture" }).textContent).toMatch(/Imported.*Old ColumnKept\./s);
  });

  it("member reviews: lists answers with their labels, and Mark handled clears one", async () => {
    const review = { id: "r1", member_id: "u1", full_name: "Rosa Diaz", created_at: "2026-11-09T15:00:00Z",
      answers: { full_name: "Rosa D.", email: "rosa@x.test", membership: "contact_me", correction_requests: ["req_info_correction"], other_note: "" } };
    renderAdmin({ reviews: [review] });
    const article = within(card("Member reviews")).getByRole("article", { name: "Rosa Diaz" });
    expect(article.textContent).toMatch(/I am not sure; please contact me\./);
    expect(article.textContent).toMatch(/Information correction/);
    fake.results = [null, []];
    fireEvent.click(within(article).getByRole("button", { name: "Mark the review from Rosa Diaz as handled" }));
    await waitFor(() => expect(within(card("Member reviews")).queryByRole("article")).toBeNull());
    expect(fake.calls[0]).toEqual(["markReviewDoneFn", { id: "r1" }]);
  });

  it("member reviews: a review marked handled leaves focus on the next one", async () => {
    const review = (id: string, full_name: string) => ({ id, member_id: id, full_name, created_at: "2026-11-09T15:00:00Z", answers: { full_name, email: `${id}@x.test` } });
    renderAdmin({ reviews: [review("r1", "Rosa Diaz"), review("r2", "Lena Ortiz")] });
    fake.results = [null, [review("r2", "Lena Ortiz")]];
    const handled = within(card("Member reviews")).getByRole("button", { name: "Mark the review from Rosa Diaz as handled" });
    handled.focus();
    fireEvent.click(handled);
    await waitFor(() => expect(within(card("Member reviews")).queryByRole("article", { name: "Rosa Diaz" })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(within(card("Member reviews")).getByRole("heading", { name: "Lena Ortiz" })));
  });

  describe("a form's edit page", () => {
    const rsvp = (over: Record<string, unknown> = {}) => demoForm({
      questions: [
        { key: "name", type: "short", label: "Your name", required: true },
        { key: "coming", type: "radio", label: "Coming?", required: false, choices: [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] },
      ],
      ...over,
    });

    it("built-in: h1 is the form, with where it lives, its open/close switch and its wording", () => {
      renderFormPage("application", {}, ["application", { "Full name": "Your full name" }]);
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Membership application"]);
      expect(screen.getByRole("link", { name: "Back to forms" }).getAttribute("href")).toBe("/admin/forms");
      // The ticket: its state in a sentence, where it lives, and where its answers go.
      const summary = within(card("Summary"));
      expect(card("Summary").textContent).toMatch(/Open.*Visitors can fill it in now\./);
      expect(summary.getByRole("link", { name: /\/join/ }).getAttribute("href")).toBe("/join");
      expect(summary.getByRole("link", { name: "Applications" }).getAttribute("href")).toBe("/admin/applications");
      expect(within(card("Open or closed")).getByRole("switch", { name: /Open for answers/ }).getAttribute("aria-checked")).toBe("true");
      // The wording box starts from what the page says now: the saved text where there is one, the default elsewhere.
      const wording = within(card("Wording"));
      expect((wording.getByLabelText("Full name") as HTMLInputElement).value).toBe("Your full name");
      expect((wording.getByLabelText("Preferred name") as HTMLInputElement).value).toBe("Preferred name");
      expect(wording.getByRole("heading", { name: "Top of the page" })).toBeTruthy();
      expect(wording.getByRole("heading", { name: "Button and thank-you" })).toBeTruthy();
      // Groups fold: only the first starts open, and each says how many of its texts are changed.
      const groups = card("Wording").querySelectorAll("details");
      expect([...groups].map((d) => d.open)).toEqual([true, ...Array(groups.length - 1).fill(false)]);
      expect(card("Wording").textContent).toMatch(/1 changed/);
    });

    it("built-in: the join form's Areas card shows each area's link and question, All by default", () => {
      renderFormPage("application", {}, ["application", { "What is your connection to Queens?": "Why Queens?" }]);
      const areas = within(card("Areas"));
      expect(areas.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("true");
      expect(areas.getByRole("link", { name: /\/join\?area=queens/ }).getAttribute("href")).toBe("/join?area=queens");
      expect(areas.getByText("What is your connection to North Brooklyn?")).toBeTruthy();
      expect(areas.getByText("Why Queens?")).toBeTruthy();
      fireEvent.click(areas.getByRole("button", { name: "Queens" }));
      expect(areas.queryByText("What is your connection to North Brooklyn?")).toBeNull();
      expect(areas.getByText("Why Queens?")).toBeTruthy();
    });

    it("built-in: Save wording sends only the texts that changed and is off until something changes", async () => {
      renderFormPage("contact", {}, ["contact", {}]);
      expect(screen.queryByRole("region", { name: "Open or closed" })).toBeNull();
      expect(card("Summary").textContent).toMatch(/Always on/);
      const save = within(card("Wording")).getByRole("button", { name: "Save wording" }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      // Two edits in one batch: each must keep its own text (a queued update can't read a cleared event target).
      act(() => {
        fireEvent.change(within(card("Wording")).getByLabelText("Say hello, neighbor."), { target: { value: "Hello, friend." } });
        fireEvent.change(within(card("Wording")).getByLabelText("Message received"), { target: { value: "Got it!" } });
      });
      expect(save.disabled).toBe(false);
      expect(within(card("Wording")).getByRole("status").textContent).toBe("2 unsaved changes");
      fake.results = [null, { "Say hello, neighbor.": "Hello, friend." }];
      fireEvent.click(save);
      await waitFor(() => expect(fake.calls[0]?.[0]).toBe("saveFormCopyFn"));
      const sent = fake.calls[0][1] as { form: string; values: Record<string, string> };
      expect(sent.form).toBe("contact");
      // Only the two edited texts: a box nobody touched isn't sent, so it can't put back wording a colleague changed.
      expect(sent.values).toEqual({ "Say hello, neighbor.": "Hello, friend.", "Message received": "Got it!" });
      await waitFor(() => expect(within(card("Wording")).getByRole("status").textContent).toMatch(/Saved/));
    });

    it("built-in: a colleague's save arriving mid-draft keeps this draft, shows her words, and neither is undone", async () => {
      const { queryClient } = renderFormPage("contact", {}, ["contact", {}]);
      const wording = within(card("Wording"));
      const mine = wording.getByLabelText("Send message") as HTMLInputElement;
      fireEvent.change(mine, { target: { value: "Send it" } });
      // A colleague saves another text; the wording is read again while this draft is open.
      act(() => { queryClient.setQueryData(["admin", "form-copy", "contact"], { "Say hello, neighbor.": "Hi there." }); });
      await waitFor(() => expect((wording.getByLabelText("Say hello, neighbor.") as HTMLInputElement).value).toBe("Hi there."));
      // The same box, not a remounted one, still holding the draft.
      expect(wording.getByLabelText("Send message")).toBe(mine);
      expect(mine.value).toBe("Send it");
      expect(wording.getByRole("status").textContent).toBe("1 unsaved change");
      fake.results = [null, { "Say hello, neighbor.": "Hi there.", "Send message": "Send it" }];
      fireEvent.click(wording.getByRole("button", { name: "Save wording" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveFormCopyFn", { form: "contact", values: { "Send message": "Send it" } }]));
      await waitFor(() => expect(wording.getByRole("status").textContent).toMatch(/Saved/));
      expect((wording.getByLabelText("Say hello, neighbor.") as HTMLInputElement).value).toBe("Hi there.");
    });

    it("built-in: a draft the saved wording has caught up with is dropped, so it can't come back over a later change", async () => {
      const { queryClient } = renderFormPage("contact", {}, ["contact", {}]);
      const wording = within(card("Wording"));
      const box = () => wording.getByLabelText("Send message") as HTMLInputElement;
      const stored = (copy: Record<string, string>) => act(() => { queryClient.setQueryData(["admin", "form-copy", "contact"], copy); });
      fireEvent.change(box(), { target: { value: "Send it" } });
      // A colleague saves the very same words, then changes her mind.
      stored({ "Send message": "Send it" });
      await waitFor(() => expect(wording.getByRole("status").textContent).toBe("No unsaved changes"));
      stored({ "Send message": "Submit" });
      await waitFor(() => expect(box().value).toBe("Submit"));
      expect(wording.getByRole("status").textContent).toBe("No unsaved changes");
      // Saving another box sends that box alone: the old "Send it" is not put back.
      fireEvent.change(wording.getByLabelText("Message received"), { target: { value: "Got it!" } });
      fake.results = [null, { "Send message": "Submit", "Message received": "Got it!" }];
      fireEvent.click(wording.getByRole("button", { name: "Save wording" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveFormCopyFn", { form: "contact", values: { "Message received": "Got it!" } }]));
      expect(box().value).toBe("Submit");
    });

    it("built-in: a wording draft stays with its form; another form's page starts clean", () => {
      const { queryClient, rerender } = renderFormPage("contact", {}, ["contact", {}]);
      queryClient.setQueryData(["admin", "form-copy", "partnership"], {});
      // "Email" is a text of both the contact and the partnerships form.
      fireEvent.change(within(card("Wording")).getByLabelText("Email"), { target: { value: "Your email" } });
      expect(within(card("Wording")).getByRole("status").textContent).toBe("1 unsaved change");
      vi.spyOn(FormRoute, "useParams").mockReturnValue({ formId: "partnership" } as never);
      rerender(<QueryClientProvider client={queryClient}><FormPage /></QueryClientProvider>);
      expect(within(card("Wording")).getByLabelText("I’m interested in")).toBeTruthy();
      expect((within(card("Wording")).getByLabelText("Email") as HTMLInputElement).value).toBe("Email");
      expect(within(card("Wording")).getByRole("status").textContent).toBe("No unsaved changes");
    });

    it("built-in: wording typed while a save is on its way stays a draft", async () => {
      renderFormPage("contact", {}, ["contact", {}]);
      const wording = within(card("Wording"));
      fireEvent.change(wording.getByLabelText("Send message"), { target: { value: "Send it" } });
      let stored!: (value: null) => void;
      fake.results = [new Promise<null>((resolve) => { stored = resolve; }), { "Send message": "Send it" }];
      fireEvent.click(wording.getByRole("button", { name: "Save wording" }));
      fireEvent.change(wording.getByLabelText("Message received"), { target: { value: "Got it!" } });
      await act(async () => { stored(null); });
      await waitFor(() => expect(wording.getByRole("status").textContent).toBe("1 unsaved change"));
      expect((wording.getByLabelText("Message received") as HTMLInputElement).value).toBe("Got it!");
      expect((wording.getByLabelText("Send message") as HTMLInputElement).value).toBe("Send it");
    });

    it("built-in: Discard changes puts the saved wording back", () => {
      renderFormPage("contact", {}, ["contact", {}]);
      const box = within(card("Wording")).getByLabelText("Send message") as HTMLInputElement;
      fireEvent.change(box, { target: { value: "Send it" } });
      fireEvent.click(within(card("Wording")).getByRole("button", { name: "Discard changes" }));
      expect(box.value).toBe("Send message");
    });

    it("built-in: the newsletter has no public page, so no wording to edit", () => {
      renderFormPage("newsletter");
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Newsletter"]);
      expect(within(card("Wording")).getByText(/no public page yet/)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Save wording" })).toBeNull();
    });

    it("built-in: switching off asks first, then posts open:false with the message", async () => {
      renderFormPage("review", {}, ["review", {}]);
      const status = within(card("Open or closed"));
      fireEvent.change(status.getByLabelText("Closed message"), { target: { value: "Reviews paused." } });
      fake.results = [null, []];
      fireEvent.click(status.getByRole("switch", { name: /Open for answers/ }));
      expect(confirm).toHaveBeenCalledWith("Close “Member review”? Visitors will see the closed message instead of the form.");
      await waitFor(() => expect(fake.calls[0]).toEqual(["setMembershipFormOpenFn", { kind: "review", open: false, message: "Reviews paused." }]));
    });

    it("your own form: opens on Answers, with tabs for Questions and Settings", () => {
      const entries = [{ key: "name", label: "Your name", value: "Rosa Diaz" }, { key: "diet", label: "Anything we should know?", value: ["Vegan", "No nuts"] }];
      renderFormPage("demo0001", { "form-responses": [rsvp({ total: 1, newest_at: "2026-11-09T15:00:00Z", responses: [{ id: "a1", created_at: "2026-11-09T15:00:00Z", entries }] })] });
      expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Salon RSVP (demo)"]);
      const summary = within(card("Summary"));
      expect(summary.getByRole("link", { name: /\/f\/salon-rsvp/ }).getAttribute("href")).toBe("/f/salon-rsvp");
      expect(card("Summary").textContent).toMatch(/1answer/);
      const tabs = screen.getAllByRole("tab");
      expect(tabs.map((t) => [t.textContent, t.getAttribute("aria-selected")])).toEqual([["Answers", "true"], ["Questions", "false"], ["Settings", "false"]]);
      expect(screen.getByRole("tabpanel", { name: "Answers" })).toBeTruthy();
      const answers = within(card("Answers"));
      expect(answers.getByRole("button", { name: "Download CSV" })).toBeTruthy();
      expect(answers.getAllByRole("listitem").map((li) => li.textContent)).toContain("Vegan");
      // Each answer is titled by who sent it, with the rest of what she said as a one-line preview.
      const row = card("Answers").querySelector("summary")!;
      expect(row.textContent).toMatch(/RD.*Rosa Diaz.*Vegan, No nuts.*Nov 9, 2026/);
      // Arrow keys move between tabs; the panels stay mounted, only hidden.
      fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
      expect(screen.getByRole("tab", { name: "Questions" }).getAttribute("aria-selected")).toBe("true");
      expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Questions" }));
      expect(screen.getByRole("tabpanel", { name: "Questions" })).toBeTruthy();
      expect(document.getElementById("form-panel-answers")!.hidden).toBe(true);
    });

    it("your own form: ?tab=settings opens on Settings; no answers yet says how to get some", () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "settings");
      expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
      // The other tabs' panels are hidden, so out of the accessibility tree until chosen.
      expect(screen.queryByRole("region", { name: "Answers" })).toBeNull();
      fireEvent.click(screen.getByRole("tab", { name: "Answers" }));
      expect(card("Answers").textContent).toMatch(/No answers yet.*Share the link above/);
      expect(within(card("Answers")).queryByRole("button", { name: "Download CSV" })).toBeNull();
    });

    it("your own form: the ticket's Change in Settings goes to the Settings tab", () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] });
      fireEvent.click(within(card("Summary")).getByRole("button", { name: "Change in Settings" }));
      expect(screen.getByRole("tab", { name: "Settings" }).getAttribute("aria-selected")).toBe("true");
    });

    it("your own form: an unknown id says so", () => {
      renderFormPage("nope0000", { "form-responses": [demoForm()] });
      expect(card("Form not found")).toBeTruthy();
    });

    it("your own form: switching off asks first, then posts open:false with the closed message", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "settings");
      const status = within(card("Open or closed"));
      // Exactly one closed message and one switch on the page.
      expect(screen.getAllByLabelText("Closed message")).toHaveLength(1);
      fireEvent.change(status.getByLabelText("Closed message"), { target: { value: "Full for now." } });
      fake.results = [null, [rsvp({ open: false, closed_message: "Full for now." })]];
      fireEvent.click(status.getByRole("switch", { name: /Open for answers/ }));
      expect(confirm).toHaveBeenCalled();
      await waitFor(() => expect(fake.calls[0]).toEqual(["setFormOpenFn", { id: "demo0001", open: false, message: "Full for now." }]));
    });

    it("guards unsaved wording and unsaved questions, each in its own words (audit A-48)", () => {
      const unsaved = (what: string) => guard.mock.calls.filter(([, w]) => w === what).at(-1)?.[0];
      renderFormPage("contact", {}, ["contact", {}]);
      expect(unsaved("this form’s wording")).toBe(false);
      fireEvent.change(within(card("Wording")).getByLabelText("Send message"), { target: { value: "Send it" } });
      expect(unsaved("this form’s wording")).toBe(true);
      cleanup();

      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      expect(unsaved("this form’s name, intro, questions and thank-you")).toBe(false);
      fireEvent.change(within(screen.getByRole("form", { name: "Questions" })).getAllByLabelText("Question")[0], { target: { value: "Full name" } });
      expect(unsaved("this form’s name, intro, questions and thank-you")).toBe(true);
    });

    it("your own form: saving questions after closing it keeps it closed (the editor never owns open/closed)", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      // Start an edit, then (unsaved) go close the form from Settings; the refetch says closed.
      fireEvent.change(within(screen.getByRole("form", { name: "Questions" })).getAllByLabelText("Question")[0], { target: { value: "Full name" } });
      fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
      fake.results = [null, [rsvp({ open: false, closed_message: "Full." })]];
      fireEvent.click(within(card("Open or closed")).getByRole("switch", { name: /Open for answers/ }));
      await waitFor(() => expect(within(card("Open or closed")).getByRole("switch", { name: /Open for answers/ }).getAttribute("aria-checked")).toBe("false"));
      // Back on Questions the unsaved edit is still there; saving it must not reopen the form.
      fireEvent.click(screen.getByRole("tab", { name: "Questions" }));
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      expect((editor.getAllByLabelText("Question")[0] as HTMLInputElement).value).toBe("Full name");
      fake.results = [{ id: "demo0001" }, [rsvp({ open: false, closed_message: "Full." })]];
      fireEvent.click(editor.getByRole("button", { name: "Save changes" }));
      // The save carries the sheet's own words and the version they were written over, and nothing about open or closed.
      await waitFor(() => expect(fake.calls.at(-2)?.[0]).toBe("saveAdminFormFn"));
      const sent = fake.calls.at(-2)![1] as Record<string, unknown>;
      expect(Object.keys(sent).sort()).toEqual(["expected_version", "id", "intro", "name", "questions", "thanks"]);
      expect(sent).toMatchObject({ id: "demo0001", expected_version: 1, name: "Salon RSVP (demo)" });
    });

    it("your own form: when a colleague changed the same words, the sheet says so, keeps the draft, and loads the latest on request", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      fireEvent.change(editor.getAllByLabelText("Question")[0], { target: { value: "Full name" } });
      // This tab never heard of the colleague's save: the server refuses the version, and the latest form is read.
      const theirs = rsvp({ version: 2, questions: [{ key: "name", type: "short", label: "Name on the door", required: true }] });
      fake.results = [new Error(FORM_CHANGED), [theirs]];
      fireEvent.click(editor.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(editor.getByRole("alert").textContent).toBe(SHEET_CHANGED));
      expect(fake.calls.map((c) => c[0])).toEqual(["saveAdminFormFn", "adminFormResponsesFn"]);
      expect(fake.calls[0]![1]).toMatchObject({ id: "demo0001", expected_version: 1 });
      // Her words are still on the sheet to copy, and there is no way to save them over the colleague's.
      expect((editor.getAllByLabelText("Question")[0] as HTMLInputElement).value).toBe("Full name");
      expect(editor.queryByRole("button", { name: "Save changes" })).toBeNull();
      fireEvent.click(editor.getByRole("button", { name: "Load the latest version" }));
      const latest = () => within(screen.getByRole("form", { name: "Questions" }));
      await waitFor(() => expect(latest().getAllByLabelText("Question").map((q) => (q as HTMLInputElement).value)).toEqual(["Name on the door"]));
      expect(latest().queryByRole("alert")).toBeNull();
      // From the latest version a change saves, on that version.
      fireEvent.change(latest().getAllByLabelText("Question")[0], { target: { value: "Full name" } });
      fake.reset();
      fake.results = [{ id: "demo0001" }, [rsvp({ version: 3, questions: [{ key: "name", type: "short", label: "Full name", required: true }] })]];
      fireEvent.click(latest().getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveAdminFormFn", expect.objectContaining({ id: "demo0001", expected_version: 2 })]));
    });

    it("your own form: a draft stays with its form; another form's page starts clean", () => {
      const other = rsvp({ id: "demo0002", name: "Supper club", slug: "supper-club" });
      const { queryClient, rerender } = renderFormPage("demo0001", { "form-responses": [rsvp(), other] }, undefined, "questions");
      const name = () => within(screen.getByRole("form", { name: "Questions" })).getByLabelText("Form name") as HTMLTextAreaElement;
      fireEvent.change(name(), { target: { value: "Salon" } });
      vi.spyOn(FormRoute, "useParams").mockReturnValue({ formId: "demo0002" } as never);
      rerender(<QueryClientProvider client={queryClient}><FormPage /></QueryClientProvider>);
      expect(name().value).toBe("Supper club");
      expect(within(screen.getByRole("form", { name: "Questions" })).getByRole("status").textContent).toBe("No unsaved changes");
    });

    it("your own form: the sheet says so as soon as a colleague's change to the same words arrives under a draft", async () => {
      const { queryClient } = renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      fireEvent.change(editor.getByLabelText("Form name"), { target: { value: "Salon" } });
      act(() => { queryClient.setQueryData(["admin", "form-responses"], [rsvp({ version: 2, intro: "Doors at seven." })]); });
      await waitFor(() => expect(editor.getByRole("alert").textContent).toBe(SHEET_CHANGED));
      expect((editor.getByLabelText("Form name") as HTMLTextAreaElement).value).toBe("Salon");
      expect(editor.queryByRole("button", { name: "Save changes" })).toBeNull();
    });

    it("your own form: a change elsewhere on the form doesn't stop the sheet saving, and isn't undone by it", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      fireEvent.change(editor.getByLabelText("Form name"), { target: { value: "Salon" } });
      // Meanwhile a colleague closed the form and set a limit: version 3, none of the sheet's words touched.
      const theirs = rsvp({ version: 3, open: false, closed_message: "Full.", max_responses: 20 });
      fake.results = [new Error(FORM_CHANGED), [theirs], { id: "demo0001" }, [{ ...theirs, version: 4, name: "Salon" }]];
      fireEvent.click(editor.getByRole("button", { name: "Save changes" }));
      await waitFor(() => expect(fake.calls).toHaveLength(4));
      expect(fake.calls.map((c) => c[0])).toEqual(["saveAdminFormFn", "adminFormResponsesFn", "saveAdminFormFn", "adminFormResponsesFn"]);
      const [first, second] = [fake.calls[0]![1], fake.calls[2]![1]] as Record<string, unknown>[];
      expect(first.expected_version).toBe(1);
      // The same words again, now on the version just read; still nothing about open, the closed message or the limit.
      expect(second).toEqual({ ...first, expected_version: 3 });
      expect(Object.keys(second).sort()).toEqual(["expected_version", "id", "intro", "name", "questions", "thanks"]);
      await waitFor(() => expect(within(screen.getByRole("form", { name: "Questions" })).getByRole("status").textContent).toMatch(/Saved/));
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("your own form: the question editor sends the questions with their keys and choice values kept", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp({ intro: "Hi", thanks: "Bye", one_per_email: true, version: 2 })] }, undefined, "questions");
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      expect(editor.queryByLabelText(/^Key/)).toBeNull();
      const save = editor.getByRole("button", { name: "Save changes" }) as HTMLButtonElement;
      expect(save.disabled).toBe(true);
      // Rename the form in place, reorder, rename a choice, add one (Enter in a choice adds the next), and add a question.
      fireEvent.change(editor.getByLabelText("Form name"), { target: { value: "Salon RSVP" } });
      fireEvent.click(editor.getByRole("button", { name: "Move question 2 up" }));
      fireEvent.change(editor.getByLabelText("Question 1, choice 1"), { target: { value: "Yes, see you there" } });
      fireEvent.keyDown(editor.getByLabelText("Question 1, choice 2"), { key: "Enter" });
      expect(document.activeElement).toBe(editor.getByLabelText("Question 1, choice 3"));
      fireEvent.change(editor.getByLabelText("Question 1, choice 3"), { target: { value: "Maybe" } });
      fireEvent.click(editor.getByRole("button", { name: "Add question" }));
      expect(document.activeElement).toBe(editor.getAllByLabelText("Question")[2]);
      fireEvent.change(editor.getAllByLabelText("Question")[2], { target: { value: "Anything else?" } });
      expect(editor.getByRole("status").textContent).toBe("Unsaved changes");
      fake.results = [{ id: "demo0001" }, []];
      fireEvent.click(save);
      await waitFor(() => expect(fake.calls[0]?.[0]).toBe("saveAdminFormFn"));
      const sent = fake.calls[0][1] as { questions: { key: string; label: string; choices?: { value: string; label: string }[] }[] } & Record<string, unknown>;
      expect(sent).toMatchObject({ id: "demo0001", expected_version: 2, name: "Salon RSVP", intro: "Hi", thanks: "Bye" });
      expect(Object.keys(sent).sort()).toEqual(["expected_version", "id", "intro", "name", "questions", "thanks"]);
      expect(sent.questions.map((q) => q.key).slice(0, 2)).toEqual(["coming", "name"]);
      expect(sent.questions[0].choices).toEqual([{ value: "yes", label: "Yes, see you there" }, { value: "no", label: "No" }, { value: expect.stringMatching(/^maybe-[a-z0-9]+$/), label: "Maybe" }]);
      expect(sent.questions[2]).toMatchObject({ label: "Anything else?", type: "short" });
      expect(sent.questions[2].key).toMatch(/^q_[a-z0-9]{6}$/);
    });

    it("your own form: Remove asks before dropping a question with words in it", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "questions");
      const editor = within(screen.getByRole("form", { name: "Questions" }));
      confirm.mockReturnValueOnce(false);
      fireEvent.click(editor.getByRole("button", { name: "Remove question 2" }));
      await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
      await act(async () => {});
      expect(editor.getAllByLabelText("Question")).toHaveLength(2);
      fireEvent.click(editor.getByRole("button", { name: "Remove question 2" }));
      await waitFor(() => expect(editor.getAllByLabelText("Question")).toHaveLength(1));
      fireEvent.click(editor.getByRole("button", { name: "Discard changes" }));
      expect(editor.getAllByLabelText("Question")).toHaveLength(2);
    });

    it("your own form: Link saves the address and one-per-email, nothing else", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp({ open: false, closed_message: "Shut.", intro: "Hi" })] }, undefined, "settings");
      const details = within(screen.getByRole("form", { name: "Link" }));
      fireEvent.change(details.getByLabelText("Web address"), { target: { value: "salon" } });
      expect(details.getByText(/The old link, \/f\/salon-rsvp, will keep working/)).toBeTruthy();
      fireEvent.click(details.getByRole("switch", { name: /One answer per email/ }));
      fake.results = [{ id: "demo0001" }, []];
      fireEvent.click(details.getByRole("button", { name: "Save link" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveAdminFormFn", { id: "demo0001", expected_version: 1, slug: "salon", one_per_email: true, confirm: false }]));
    });

    it("your own form: Link says when a colleague changed the link first, and shows hers", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "settings");
      const details = within(screen.getByRole("form", { name: "Link" }));
      fireEvent.change(details.getByLabelText("Web address"), { target: { value: "salon" } });
      fake.results = [new Error(FORM_CHANGED), [rsvp({ version: 2, slug: "salon-night" })]];
      fireEvent.click(details.getByRole("button", { name: "Save link" }));
      await waitFor(() => expect(details.getByRole("alert").textContent).toBe(FORM_CHANGED));
      await waitFor(() => expect((details.getByLabelText("Web address") as HTMLInputElement).value).toBe("salon-night"));
      expect(fake.calls.map((c) => c[0])).toEqual(["saveAdminFormFn", "adminFormResponsesFn"]);
    });

    it("your own form: another admin's change to one setting keeps what is being changed in the others", async () => {
      const { queryClient } = renderFormPage("demo0001", { "form-responses": [rsvp()] }, undefined, "settings");
      const details = within(screen.getByRole("form", { name: "Link" }));
      const limit = within(screen.getByRole("form", { name: "Schedule and limit" })).getByLabelText("Answer limit") as HTMLInputElement;
      fireEvent.change(details.getByLabelText("Web address"), { target: { value: "salon" } });
      fireEvent.change(limit, { target: { value: "30" } });
      act(() => { queryClient.setQueryData(["admin", "form-responses"], [rsvp({ version: 2, confirm: true, opens_at: "2026-12-30T15:00:00.000Z" })]); });
      await waitFor(() => expect(details.getByRole("switch", { name: /Email a confirmation/ }).getAttribute("aria-checked")).toBe("true"));
      expect((details.getByLabelText("Web address") as HTMLInputElement).value).toBe("salon");
      expect(limit.value).toBe("30");
    });

    it("your own form: Schedule saves its times as UTC and its limit as a number, keeping everything else", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp({ open: false, closed_message: "Shut.", total: 3 })] }, undefined, "settings");
      const schedule = within(screen.getByRole("form", { name: "Schedule and limit" }));
      expect(schedule.getByText(/it has 3 now/)).toBeTruthy();
      fireEvent.change(schedule.getByLabelText("Opens"), { target: { value: "2027-01-05T18:30" } });
      fireEvent.change(schedule.getByLabelText("Answer limit"), { target: { value: "40" } });
      fake.results = [{ id: "demo0001" }, []];
      fireEvent.click(schedule.getByRole("button", { name: "Save schedule" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveAdminFormFn", {
        id: "demo0001", expected_version: 1, opens_at: new Date("2027-01-05T18:30").toISOString(), closes_at: null, max_responses: 40,
      }]));
    });

    it("your own form: a scheduled or full form says so on its ticket, and Link saves the confirmation switch", async () => {
      renderFormPage("demo0001", { "form-responses": [rsvp({ state: "full", max_responses: 2, total: 2 })] }, undefined, "settings");
      // The switch says the same: it is on, yet visitors can't fill the form in.
      expect(screen.getAllByText(/all the answers its limit allows/)).toHaveLength(2);
      expect(screen.queryByText(/Visitors can fill it in now/)).toBeNull();
      const details = within(screen.getByRole("form", { name: "Link" }));
      expect(details.getByText("Add an email question on the Questions tab first: without one, nobody is turned away.")).toBeTruthy();
      expect(details.getAllByText(/Add an email question on the Questions tab first/)).toHaveLength(2);
      fireEvent.click(details.getByRole("switch", { name: /Email a confirmation/ }));
      fake.results = [{ id: "demo0001" }, []];
      fireEvent.click(details.getByRole("button", { name: "Save link" }));
      await waitFor(() => expect(fake.calls[0]).toEqual(["saveAdminFormFn", { id: "demo0001", expected_version: 1, slug: "salon-rsvp", one_per_email: false, confirm: true }]));
    });

    it("your own form: Download CSV asks the server for that form's export", async () => {
      renderFormPage("demo0001", { "form-responses": [demoForm({ total: 2, newest_at: "2026-11-09T15:00:00Z" })] });
      fake.results = [{ filename: "salon-rsvp-responses-2026-11-09.csv", csv: "\uFEFF\"Received (UTC)\"\r\n" }];
      const createObjectURL = vi.fn(() => "blob:csv");
      const revokeObjectURL = vi.fn();
      vi.stubGlobal("URL", { ...URL, createObjectURL, revokeObjectURL });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      fireEvent.click(within(card("Answers")).getByRole("button", { name: "Download CSV" }));
      await waitFor(() => expect(click).toHaveBeenCalled());
      expect(fake.calls).toEqual([["formResponsesCsvFn", { id: "demo0001" }]]);
      expect(createObjectURL).toHaveBeenCalled();
      click.mockRestore();
      vi.unstubAllGlobals();
    });
  });

  it("forms list: New form creates a closed form with name and email questions", async () => {
    renderForms({ "form-responses": [] });
    const yours = within(card("Your forms"));
    fireEvent.click(yours.getByRole("button", { name: "New form" }));
    const add = yours.getByRole("form", { name: "New form" });
    fireEvent.change(within(add).getByLabelText("Name"), { target: { value: "Coffee chat" } });
    fake.results = [{ id: "abcd1234" }, []];
    fireEvent.click(within(add).getByRole("button", { name: "Create form" }));
    await waitFor(() => expect(fake.calls[0]?.[0]).toBe("saveAdminFormFn"));
    expect(fake.calls[0]?.[1]).toMatchObject({
      name: "Coffee chat", slug: "coffee-chat", open: false, one_per_email: false,
      questions: [
        { key: "name", type: "short", label: "Your name", required: true },
        { key: "email", type: "email", label: "Email", required: true },
      ],
    });
    // Made: the panel folds away (and the page moves on to the new form's Questions tab).
    await waitFor(() => expect(yours.queryByRole("form", { name: "New form" })).toBeNull());
  });

  it("forms list: New form never suggests another form's address, its old ones included", () => {
    renderForms({ "form-responses": [{ ...demoForm(), slug: "supper", old_slugs: ["coffee-chat"] }] });
    const yours = within(card("Your forms"));
    fireEvent.click(yours.getByRole("button", { name: "New form" }));
    const add = within(yours.getByRole("form", { name: "New form" }));
    fireEvent.change(add.getByLabelText("Name"), { target: { value: "Coffee chat" } });
    expect((add.getByLabelText("Web address") as HTMLInputElement).value).toBe("coffee-chat-2");
  });

  it("forms list: Duplicate copies a form's words, questions and settings, closed and unscheduled", async () => {
    const questions = [{ key: "q1", type: "long", label: "Dietary needs", required: false }];
    renderForms({ "form-responses": [demoForm({
      total: 3, intro: "Join us.", thanks: "See you.", closed_message: "Full up.", one_per_email: true, confirm: true,
      max_responses: 40, opens_at: "2026-01-01T00:00:00.000Z", closes_at: "2026-02-01T00:00:00.000Z", questions,
    })] });
    const yours = within(card("Your forms"));
    fireEvent.click(yours.getByRole("button", { name: "Duplicate Salon RSVP (demo)" }));
    const copy = yours.getByRole("form", { name: "Duplicate Salon RSVP (demo)" });
    expect((within(copy).getByLabelText("Name") as HTMLInputElement).value).toBe("Salon RSVP (demo) (copy)");
    expect((within(copy).getByLabelText("Web address") as HTMLInputElement).value).toBe("salon-rsvp-demo-copy");
    fake.reset();
    fake.results = [{ id: "abcd1234" }, []];
    fireEvent.click(within(copy).getByRole("button", { name: "Duplicate form" }));
    await waitFor(() => expect(fake.calls[0]?.[0]).toBe("saveAdminFormFn"));
    const sent = fake.calls[0]?.[1] as Record<string, unknown>;
    expect(sent).toMatchObject({
      name: "Salon RSVP (demo) (copy)", slug: "salon-rsvp-demo-copy", open: false, intro: "Join us.", thanks: "See you.",
      closed_message: "Full up.", one_per_email: true, confirm: true, max_responses: 40, questions,
    });
    expect(sent.id).toBeUndefined();
    expect(sent.opens_at).toBeUndefined();
    expect(sent.closes_at).toBeUndefined();
  });

  it("forms list: a built-in form duplicates into a closed custom form with its questions", async () => {
    renderForms({ "form-responses": [] });
    const builtIn = within(card("Built-in forms"));
    expect(builtIn.getAllByRole("button", { name: /^Duplicate/ })).toHaveLength(4);
    fireEvent.click(builtIn.getByRole("button", { name: "Duplicate Contact" }));
    const copy = within(card("Your forms")).getByRole("form", { name: "Duplicate Contact" });
    expect(document.activeElement).toBe(within(copy).getByLabelText("Name"));
    expect((within(copy).getByLabelText("Web address") as HTMLInputElement).value).toBe("contact-copy");
    fake.reset();
    fake.results = [{ id: "abcd1234" }, []];
    fireEvent.click(within(copy).getByRole("button", { name: "Duplicate form" }));
    await waitFor(() => expect(fake.calls[0]?.[0]).toBe("saveAdminFormFn"));
    const sent = fake.calls[0]?.[1] as { open: boolean; name: string; thanks: string; questions: { key: string }[] };
    expect(sent).toMatchObject({ name: "Contact (copy)", open: false, thanks: "Thanks for reaching out." });
    expect(sent.questions.map((q) => q.key)).toEqual(["name", "email", "topic", "message"]);
  });

  it("members: approve sets the profile status directly", async () => {
    renderAdmin({ members: [member("u2", "Lena Ortiz", { status: "pending", catalogue_number: null, email: "lena@x.test" })] });
    const row = memberRow(/Lena Ortiz/);
    expect(row.textContent).toMatch(/lena@x\.test/);
    fake.results = [{ applicationId: null, welcome: { queued: false, reason: "no-application" } }];
    fireEvent.click(within(row).getByRole("button", { name: /approve/i }));
    expect(confirm).toHaveBeenCalledWith("Approve Lena Ortiz?");
    await waitFor(() => expect(fake.calls[0]).toEqual(["approveAndWelcomeFn", { kind: "member", id: "u2", was: "pending" }]));
    // No application on file: she hasn't been told, the card says so, and there is nothing to send again.
    expect((await within(card("All members")).findByRole("alert")).textContent)
      .toBe("Approved Lena Ortiz. There is no application on file to write to, so no welcome email was sent and this person hasn’t been told.");
    expect(within(card("All members")).queryByRole("button", { name: /again/ })).toBeNull();
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it("members: Undo decline is offered only when declined", () => {
    renderAdmin({ members: [
      member("u2", "Lena Ortiz", { status: "declined", catalogue_number: null }),
      member("u3", "Pat Pending", { status: "pending", catalogue_number: null }),
    ] });
    expect(within(memberRow(/Lena Ortiz/)).getByRole("button", { name: /undo decline/i })).toBeTruthy();
    expect(within(memberRow(/Pat Pending/)).queryByRole("button", { name: /undo decline/i })).toBeNull();
  });

  it("members: approve is the same one command, and the welcome it queues is followed on her row", async () => {
    renderAdmin({ members: [member("u2", "Lena Ortiz", { status: "pending", catalogue_number: null })] });
    const row = memberRow(/Lena Ortiz/);
    fake.results = [{ applicationId: "app-9", welcome: { queued: true } }];
    fireEvent.click(within(row).getByRole("button", { name: /approve/i }));
    expect((await within(card("All members")).findByRole("status")).textContent).toBe("Approved Lena Ortiz. The welcome email is on its way; whether it went shows on the row.");
    expect(fake.calls[0]).toEqual(["approveAndWelcomeFn", { kind: "member", id: "u2", was: "pending" }]);
    expect(emailApproval).not.toHaveBeenCalled();
  });

  it("members: her welcome's state shows on her row, read through her newest application, with Send it again when it failed", async () => {
    renderAdmin({
      members: [member("u2", "Lena Ortiz", { status: "approved" })],
      applications: [application("app-9", "Lena Ortiz", { status: "approved", user_id: "u2" })],
      "decision-mails": { "welcome:app-9": { state: "failed", at: "2026-11-08T12:00:00Z" } },
    });
    const row = memberRow(/Lena Ortiz/);
    expect(within(row).getByRole("alert").textContent).toBe("Welcome email: failed, so this person hasn’t been told · Nov 8, 2026");
    fake.results = [{ "welcome:app-9": { state: "waiting", at: "2026-11-08T12:05:00Z" } }];
    fireEvent.click(within(row).getByRole("button", { name: "Send the welcome email to Lena Ortiz again" }));
    await waitFor(() => expect(emailApproval.mock.calls).toEqual([["app-9"]]));
  });

  it("members: a welcome written to an older application of hers shows on her row too, with Send it again to that one", async () => {
    renderAdmin({
      members: [member("u2", "Lena Ortiz", { status: "approved" })],
      applications: [
        application("app-9", "Lena Ortiz", { status: "pending", user_id: "u2", created_at: "2026-11-05T15:00:00Z" }),
        application("app-3", "Lena Ortiz", { status: "approved", user_id: "u2", created_at: "2026-10-01T15:00:00Z" }),
      ],
      "decision-mails": { "welcome:app-3": { state: "failed", at: "2026-10-08T12:00:00Z" } },
    });
    const row = memberRow(/Lena Ortiz/);
    expect(within(row).getByRole("alert").textContent).toBe("Welcome email: failed, so this person hasn’t been told · Oct 8, 2026");
    fireEvent.click(within(row).getByRole("button", { name: "Send the welcome email to Lena Ortiz again" }));
    await waitFor(() => expect(emailApproval.mock.calls).toEqual([["app-3"]]));
  });

  it("members: a declined member's failed welcome shows, with no Send it again", () => {
    renderAdmin({
      members: [member("u2", "Lena Ortiz", { status: "declined" })],
      applications: [application("app-3", "Lena Ortiz", { status: "approved", user_id: "u2" })],
      "decision-mails": { "welcome:app-3": { state: "failed", at: "2026-10-08T12:00:00Z" } },
    });
    const row = memberRow(/Lena Ortiz/);
    expect(within(row).getByText(/Welcome email: failed/)).toBeTruthy();
    expect(within(row).queryByRole("button", { name: "Send the welcome email to Lena Ortiz again" })).toBeNull();
  });

  it("a failed delivery-state load says so on both cards, never reads as no email queued", async () => {
    fake.results = [new Error("offline"), new Error("offline")]; // the read and its one retry
    renderAdmin({ members: [member("u2", "Lena Ortiz", { status: "approved" })], "decision-mails": FETCH });
    const message = "We couldn’t load the decision emails’ delivery states right now.";
    await waitFor(() => expect(within(card("All members")).getAllByRole("alert").map((a) => a.textContent)).toContain(`${message}`));
    expect(within(card("Applications")).getAllByRole("alert").map((a) => a.textContent)).toContain(`${message}`);
  });

  describe("neighborhoods", () => {
    const hood = { slug: "astoria", name: "Astoria", color: "#ff9a1f", logo_path: null, logoUrl: null, active: true, sort_order: 1, created_at: "" };
    const open = () => renderAdmin({ neighborhoods: [hood] });

    it("groups the neighborhoods under their constellations, then the ones in none", () => {
      renderAdmin({ neighborhoods: [hood, { ...hood, slug: "tribeca", name: "Tribeca" }, { ...hood, slug: "ridgewood", name: "Ridgewood" }] });
      const groups = within(card("Neighborhoods")).getAllByRole("heading", { level: 3 }).filter((h) => h.id.startsWith("hoods-")).map((h) => h.textContent);
      expect(groups).toEqual(["Western Queens", "Downtown Manhattan", "Not in a constellation"]);
      expect(within(screen.getByRole("region", { name: "Downtown Manhattan" })).getByDisplayValue("Tribeca")).toBeTruthy();
    });

    it("shows the slug read-only for an existing row, its hint attached", () => {
      open();
      const slug = screen.getByLabelText("Slug", { selector: "#hood-astoria-slug" }) as HTMLInputElement;
      expect(slug.value).toBe("astoria");
      expect(slug.readOnly).toBe(true);
      expect(document.getElementById(slug.getAttribute("aria-describedby")!)!.textContent).toBe("Fixed after creation.");
    });

    it("creating a neighborhood sends the insert", async () => {
      open();
      const form = screen.getByRole("form", { name: /add a neighborhood/i });
      fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "Woodside" } });
      fireEvent.change(within(form).getByLabelText("Slug"), { target: { value: "woodside" } });
      const created = { ...hood, slug: "woodside", name: "Woodside", color: "#2f9dff", sort_order: 2 };
      fake.results = [null, [hood, created]];
      fireEvent.submit(form);
      await waitFor(() =>
        expect(fake.calls).toContainEqual(["createNeighborhoodFn", { name: "Woodside", slug: "woodside", color: "#2f9dff", sort_order: 2 }]),
      );
      expect(fake.calls.some((c) => c[0] === "/api/neighborhood-logos")).toBe(false);
      expect(await screen.findByRole("form", { name: "Edit Woodside" })).toBeTruthy();
    });

    it("on phones each opens from its head, and closing one keeps and names the edits nobody saved", async () => {
      open();
      const form = screen.getByRole("form", { name: "Edit Astoria" });
      const head = within(form).getByRole("button", { name: "Edit Astoria" });
      const fields = document.getElementById(head.getAttribute("aria-controls")!)!;
      const name = within(form).getByLabelText("Name") as HTMLInputElement;
      expect(head.getAttribute("aria-expanded")).toBe("false");
      expect(fields.className).toContain("max-sm:hidden"); // from 640px up the fields always show
      fireEvent.click(head);
      expect(head.getAttribute("aria-expanded")).toBe("true");
      expect(fields.className).not.toContain("hidden");
      fireEvent.click(head);
      expect(within(form).queryByText("Not saved yet")).toBeNull(); // nothing was changed
      fireEvent.click(head);
      fireEvent.change(name, { target: { value: "Astoria Heights" } });
      fireEvent.click(head);
      expect(within(form).getByText("Not saved yet")).toBeTruthy();
      fireEvent.click(head);
      expect((within(form).getByLabelText("Name") as HTMLInputElement).value).toBe("Astoria Heights");
      fake.results = [new Error("That name is taken.")];
      fireEvent.submit(form);
      fireEvent.click(head); // closed while it saves: a refusal opens it again
      await waitFor(() => expect(within(form).getByRole("alert").textContent).toBe("That name is taken."));
      expect(head.getAttribute("aria-expanded")).toBe("true");
    });

    it("asks before edits nobody saved are left behind, once for the whole page (Devin on #304)", async () => {
      open();
      const asks = () => guard.mock.lastCall?.[0];
      const form = screen.getByRole("form", { name: "Edit Astoria" });
      const name = within(form).getByLabelText("Name");
      expect(asks()).toBe(false);
      fireEvent.change(name, { target: { value: "Astoria Heights" } });
      fireEvent.click(within(form).getByRole("button", { name: "Edit Astoria" }));
      expect(guard.mock.lastCall).toEqual([true, "the neighborhoods"]);
      fireEvent.change(name, { target: { value: "Astoria" } });
      expect(asks()).toBe(false);
      fireEvent.click(within(form).getByRole("switch", { name: /active/i }));
      expect(asks()).toBe(true);
      fireEvent.click(within(form).getByRole("switch", { name: /active/i }));
      expect(asks()).toBe(false);
      const add = screen.getByRole("form", { name: /add a neighborhood/i });
      fireEvent.change(within(add).getByLabelText("Name"), { target: { value: "Woodside" } });
      fireEvent.change(within(add).getByLabelText("Slug"), { target: { value: "woodside" } });
      expect(asks()).toBe(true);
      fake.results = [null, [hood]];
      fireEvent.submit(add);
      await waitFor(() => expect(asks()).toBe(false));
    });

    it("asks when a sort order of 0 is cleared: a blank is not a saved 0 (Devin on #305)", () => {
      renderAdmin({ neighborhoods: [{ ...hood, sort_order: 0 }] });
      const order = within(screen.getByRole("form", { name: "Edit Astoria" })).getByLabelText("Sort order");
      fireEvent.change(order, { target: { value: "" } });
      expect(guard.mock.lastCall?.[0]).toBe(true);
      fireEvent.change(order, { target: { value: "0" } });
      expect(guard.mock.lastCall?.[0]).toBe(false);
    });

    it("switching an existing row off sends active: false", async () => {
      open();
      const form = screen.getByRole("form", { name: "Edit Astoria" });
      fireEvent.click(within(form).getByRole("switch", { name: /^Active/ }));
      fake.results = [null, [{ ...hood, active: false }]];
      const save = within(form).getByRole("button", { name: /save astoria/i });
      save.focus();
      fireEvent.click(save);
      await waitFor(() =>
        expect(fake.calls).toContainEqual(["updateNeighborhoodFn", { slug: "astoria", active: false }]),
      );
      await waitFor(() => expect(screen.getByRole("form", { name: "Edit Astoria" }).textContent).toMatch(/Inactive/));
      // The form is drawn again from what was saved: it says so, and she is still on Save.
      const drawn = () => within(screen.getByRole("form", { name: "Edit Astoria" }));
      await waitFor(() => expect(drawn().getByText("Saved.")).toBeTruthy());
      await waitFor(() => expect(document.activeElement).toBe(drawn().getByRole("button", { name: /save astoria/i })));
    });

    it("rejects a JPG logo with a clear message before any upload", async () => {
      open();
      const input = screen.getByLabelText(/new logo/i, { selector: "#hood-astoria-logo" });
      fireEvent.change(input, { target: { files: [new File(["x"], "l.jpg", { type: "image/jpeg" })] } });
      expect((await screen.findByRole("alert")).textContent).toMatch(/PNG or WebP/);
      fireEvent.click(screen.getByRole("button", { name: /save astoria/i }));
      await settle();
      expect(fake.calls).toEqual([]);
    });
  });

});
