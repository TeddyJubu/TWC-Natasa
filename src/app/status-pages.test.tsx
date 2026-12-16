// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";
import { expectNoSkippedHeadings } from "@/test/headings";

const router = vi.hoisted(() => ({ invalidate: vi.fn(() => Promise.resolve()) }));
vi.mock("@tanstack/react-router", async (orig) => ({
  ...(await orig<object>()),
  ...(await import("@/test/dom")).routerStubs,
  useRouter: () => router,
}));

vi.mock("@/features/auth/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/members/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));
vi.mock("@/features/notifications/fns", async (orig) => (await import("@/test/fake-fns")).fakeFns(orig));

import { ErrorPage, NotFound, NotFoundPage } from "@/app/layout/StatusPages";
import { rememberPreview } from "@/app/site-preview";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  router.invalidate.mockClear();
});

describe("NotFound", () => {
  it("renders one h1, a link home and quick links to Events, Join and Log in", () => {
    renderWithQueries(<NotFound />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("We couldn’t find that page.");
    expect(screen.getByRole("link", { name: /back to home/i }).getAttribute("href")).toBe("/");
    const quick = within(screen.getByRole("navigation", { name: "Try instead" })).getAllByRole("link");
    expect(quick.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Events", "/events"], ["Join", "/join"], ["Log in", "/account"]]);
    // Standalone links: each a 44px tap target on a phone (PUB-4).
    for (const a of quick) expect(a.classList.contains("twc-hit"), a.textContent!).toBe(true);
  });

  it("under /events says the same line for every address, so it tells nobody which events exist; signing in comes back to it (A-51)", () => {
    for (const path of ["/events/inner-circle", "/events/never-existed?business=rosa-studio"]) {
      window.history.replaceState(null, "", path);
      try {
        renderWithQueries(<NotFound />);
        expect(screen.getByRole("link", { name: "log in to see it" }).getAttribute("href")).toBe(`/auth?next=${encodeURIComponent(path)}`);
      } finally {
        window.history.replaceState(null, "", "/");
        cleanup();
      }
    }
    renderWithQueries(<NotFound />);
    expect(screen.queryByRole("link", { name: "log in to see it" })).toBeNull();
  });
});

describe("NotFound for someone signed in (TWCN-21, MEM-9)", () => {
  it("keeps the answer but offers her account instead of Join and Log in, on a member's page and under /events too", async () => {
    const signedIn: [readonly unknown[], unknown][] = [[["viewer"], { signedIn: true, member: false, admin: false, declined: false }]];
    window.history.replaceState(null, "", "/events/inner-circle");
    try {
      renderWithQueries(<NotFoundPage returnTo="/members/simone-brooks-7" />, signedIn);
      expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("We couldn’t find that page.");
      const nav = screen.getByRole("navigation", { name: "Try instead" });
      await within(nav).findByRole("link", { name: "Back to your account" });
      expect(within(nav).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Events", "/events"], ["Back to your account", "/account"]]);
      expect(screen.queryByRole("link", { name: "log in to see it" })).toBeNull();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("asks who is looking on a PIN-open address only once the site is public, as the header does", async () => {
    const signedIn: [readonly unknown[], unknown][] = [[["viewer"], { signedIn: true, member: true, admin: false, declined: false }]];
    window.history.replaceState(null, "", "/f/spring-survey");
    try {
      rememberPreview(false);
      renderWithQueries(<NotFound />, signedIn);
      await within(screen.getByRole("navigation", { name: "Try instead" })).findByRole("link", { name: "Back to your account" });
      cleanup();
      rememberPreview(true);
      renderWithQueries(<NotFound />, signedIn);
      const quick = within(screen.getByRole("navigation", { name: "Try instead" })).getAllByRole("link").map((a) => a.textContent);
      expect(quick).toEqual(["Events", "Join", "Log in"]);
    } finally {
      rememberPreview(undefined);
      window.history.replaceState(null, "", "/");
    }
  });
});

describe("NotFound under a signed-in address (UX audit GLB-02)", () => {
  const member: [readonly unknown[], unknown][] = [
    [["viewer"], { signedIn: true, member: true, admin: false, declined: false }],
    [["session"], { id: "u1", name: "Rosa Diaz", email: "rosa@x.test" }],
    [["profile", "u1"], { profile: { full_name: "Rosa Diaz", status: "approved", catalogue_number: 11 }, hasApplication: true }],
  ];
  const at = async (path: string, run: () => Promise<void>) => {
    window.history.replaceState(null, "", path);
    try { await run(); } finally { window.history.replaceState(null, "", "/"); }
  };

  it("signed in, keeps her member frame: its header, her account menu and the footer, with the same words and her way back", () => at("/account/does-not-exist", async () => {
    renderWithQueries(<NotFound />, member);
    expect((await screen.findByRole("heading", { level: 1 })).textContent).toBe("We couldn’t find that page.");
    expect(screen.getByRole("navigation", { name: "Members" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.getByRole("button", { name: /Rosa Diaz/ })).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Try instead" })).getByRole("link", { name: "Back to your account" }).getAttribute("href")).toBe("/account");
    const mains = screen.getAllByRole("main");
    expect(mains).toHaveLength(1);
    expect(mains[0].id).toBe("main");
    expect(screen.getByRole("navigation", { name: "Footer" })).toBeTruthy();
  }));

  it("signed in on any address, a public one too, gets the member frame", () => at("/no-such-page", async () => {
    renderWithQueries(<NotFound />, member);
    await screen.findByRole("heading", { level: 1 });
    // AirShell is told no page of its own, so it marks none of its links (the router may still mark the one an address
    // sits under, as My profile for /account/…).
    expect(within(screen.getByRole("navigation", { name: "Members" })).queryAllByRole("link").filter((a) => a.getAttribute("aria-current"))).toEqual([]);
  }));

  it("signed out, gets the public 404, its header and Log in", () => at("/account/does-not-exist", async () => {
    renderWithQueries(<NotFound />, [[["viewer"], { signedIn: false, member: false, admin: false, declined: false }]]);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("We couldn’t find that page.");
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Members" })).toBeNull();
    expect(within(screen.getByRole("navigation", { name: "Try instead" })).getByRole("link", { name: "Log in" })).toBeTruthy();
  }));

  it("while nobody knows yet who is looking, a signed-in address shows the member frame saying the page is missing, never the public header", () => at("/account/does-not-exist", async () => {
    const { container } = renderWithQueries(<NotFound />);
    // What the server's HTML says too, so without JavaScript she still reads that the page is missing.
    expect(screen.getByRole("status").textContent).toBe("We couldn’t find that page.");
    expect(container.querySelector("noscript")).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Members" })).toBeTruthy();
    cleanup();
    window.history.replaceState(null, "", "/no-such-page");
    renderWithQueries(<NotFound />);
    expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy();
  }));
});

describe("NotFoundPage returnTo (a member's page)", () => {
  const signIn = () => within(screen.getByRole("navigation", { name: "Try instead" })).getByRole("link", { name: "Log in" }).getAttribute("href");
  it("Log in comes back to her page after signing in", () => {
    renderWithQueries(<NotFoundPage returnTo="/members/simone-brooks-7" />);
    expect(signIn()).toBe(`/auth?next=${encodeURIComponent("/members/simone-brooks-7")}`);
  });
  it.each(["//evil.example/x", "https://evil.example", "/auth?next=/x", "/api/x", "/\\evil"])("keeps /account for %s", (bad) => {
    renderWithQueries(<NotFoundPage returnTo={bad} />);
    expect(signIn()).toBe("/account");
  });
});

describe("on an address that needs no PIN", () => {
  it.each(["/f/nope", "/f/a/b/c", "/review", "/Review", "/F/nope", "/REVIEW/"])("%s: the header is the bare one, its links loading from the server, so a visitor can't browse past the PIN", (path) => {
    window.history.replaceState(null, "", path);
    try {
      const { container, queryClient } = renderWithQueries(<NotFound />);
      // The site's nav (owner's decision, 2026-12-13), drawn bare: it never asks who is looking, as only the bare one doesn't.
      expect([...container.querySelector("header")!.querySelectorAll("nav a")].map((a) => a.getAttribute("href"))).toContain("/events");
      expect(queryClient.getQueryState(["viewer"])?.dataUpdatedAt ?? 0).toBe(0);
      expect(queryClient.getQueryState(["viewer"])?.fetchStatus ?? "idle").toBe("idle");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
  it("links load from the server: the file has no router Link", () => {
    expect(readFileSync(resolve(process.cwd(), "src/app/layout/StatusPages.tsx"), "utf8")).not.toMatch(/<Link\b/);
  });
});

describe("ErrorPage", () => {
  const boom = new Error("relation \"profiles\" does not exist");

  it("Try again resets the boundary and invalidates the router", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const reset = vi.fn();
    renderWithQueries(<ErrorPage error={boom} reset={reset} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(reset).toHaveBeenCalledTimes(1);
    expect(router.invalidate).toHaveBeenCalledTimes(1);
  });

  it("shows a generic message and a link home, never the raw error, and logs it", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { container } = renderWithQueries(<ErrorPage error={boom} reset={() => undefined} />);
    expect(container.textContent).not.toContain(boom.message);
    expect(screen.getByRole("link", { name: /back to home/i }).getAttribute("href")).toBe("/");
    expect(log).toHaveBeenCalledWith(expect.any(String), boom);
  });
});

describe("status pages landmarks", () => {
  const pages: [string, () => React.ReactElement][] = [
    ["NotFound", () => <NotFound />],
    ["ErrorPage", () => <ErrorPage error={new Error("x")} reset={() => undefined} />],
  ];
  for (const [name, ui] of pages) {
    it(`${name} starts with a skip link and wraps its content in one <main id="main">`, () => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const { container } = renderWithQueries(ui());
      const mains = screen.getAllByRole("main");
      expect(mains).toHaveLength(1);
      expect(mains[0].id).toBe("main");
      expect(mains[0].tabIndex).toBe(-1);
      expect(container.querySelector("a")!.getAttribute("href")).toBe("#main");
      expect(mains[0].querySelector("header")).toBeNull();
      expect(mains[0].contains(screen.getByRole("link", { name: /back to home/i }))).toBe(true);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expectNoSkippedHeadings(mains[0]);
      expect(screen.getByRole("navigation", { name: "Footer" })).toBeTruthy();
    });
  }
});
