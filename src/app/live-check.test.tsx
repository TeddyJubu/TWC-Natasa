// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { renderWithQueries } from "@/test/dom";

vi.mock("@tanstack/react-router", async (orig) => ({ ...(await orig<object>()), ...(await import("@/test/dom")).routerStubs }));

import { Route as Membership } from "@/routes/membership";
import { ACCESS_TAG, EVENT_ACCESS, type EventAccessKind } from "@/features/cal/types";
import { EventAccessFacts } from "@/features/cal/events-ui";
import { constellationOfZip } from "@/features/directory/zip-constellation";
import { conName } from "@/features/directory/constellations";
import { FIND } from "@/app/canvas/find-areas";
import { buildCalendar } from "@/features/cal/time";
import { ACCESS_CHECKS, archPrices, checkCalendarFeed, LEXICON_FIELDS, readConfig, redact, results, Runner, secretsOf, ZIP } from "../../scripts/live-check-core";

// scripts/live-check.ts (SYE-74) walks the live site after a deploy. Its browser steps run only there; these hold its
// pure parts, and the facts it expects, to the app's own code, so a change to a price or a label fails here first.
afterEach(cleanup);

const ENV = { BASE_URL: "https://new.example.test/some/path", PIN_COOKIE_NAME: "twc_pin", PIN_COOKIE_VALUE: "pin-cookie-value-123", MEMBER_EMAIL: "check@example.test", MEMBER_PASSWORD: "member-password-456" };

describe("readConfig", () => {
  it("keeps the origin only, and reads the PIN cookie, the member and the defaults", () => {
    const c = readConfig(ENV);
    expect(c.base.href).toBe("https://new.example.test/");
    expect(c.pin).toEqual({ name: "twc_pin", value: "pin-cookie-value-123" });
    expect(c.member).toEqual({ email: "check@example.test", password: "member-password-456" });
    expect(c.outDir).toBe("live-check-out");
    expect(readConfig({ BASE_URL: "https://x.test" })).toMatchObject({ pin: undefined, member: undefined });
  });

  it("refuses a missing or plain-http BASE_URL and a half-set pair, naming no value", () => {
    expect(() => readConfig({})).toThrow(/Set BASE_URL/);
    expect(() => readConfig({ BASE_URL: "http://new.example.test" })).toThrow(/must be https/);
    expect(() => readConfig({ BASE_URL: "not a url" })).toThrow(/not a URL/);
    expect(() => readConfig({ ...ENV, PIN_COOKIE_VALUE: "" })).toThrow("Set both PIN_COOKIE_NAME and PIN_COOKIE_VALUE, or neither.");
    try { readConfig({ ...ENV, MEMBER_EMAIL: "" }); } catch (e) { expect(String(e)).not.toContain("member-password-456"); }
    expect(readConfig({ BASE_URL: "http://127.0.0.1:3000" }).base.origin).toBe("http://127.0.0.1:3000");
  });
});

describe("redact", () => {
  it("removes the PIN cookie and the password wherever they appear", () => {
    const secrets = secretsOf(readConfig(ENV));
    expect(redact("cookie twc_pin=pin-cookie-value-123; fill(\"member-password-456\") twice member-password-456", secrets))
      .toBe("cookie twc_pin=[redacted]; fill(\"[redacted]\") twice [redacted]");
  });
});

describe("Runner", () => {
  const steps = (log: string[]) => [
    { name: "one", run: async () => { log.push("one"); return "fine"; } },
    { name: "two", run: async () => { log.push("two"); throw new Error("saw member-password-456\nsecond line"); } },
    { name: "three", run: async () => { log.push("three"); } },
  ];

  it("stops at the first failure, names the step, redacts the error and still runs every undo, newest first", async () => {
    const out: string[] = [], ran: string[] = [];
    const r = new Runner(["member-password-456"], (l) => out.push(l));
    r.undo("first", async () => { ran.push("undo first"); });
    r.undo("second", async () => { ran.push("undo second"); });
    expect(await r.run(steps(ran))).toBe(false);
    expect(ran).toEqual(["one", "two", "undo second", "undo first"]);
    expect(r.steps.map((s) => [s.name, s.ok])).toEqual([["one", true], ["two", false]]);
    expect(r.steps[1].error).toBe("saw [redacted]\nsecond line");
    expect(out.join("\n")).not.toContain("member-password-456");
    expect(out).toContain("FAIL  two: saw [redacted]\nsecond line");
    expect(r.undone).toEqual([{ name: "second", ok: true }, { name: "first", ok: true }]);
  });

  it("undoNow puts back at once and throws when an undo fails; a failed undo is recorded, not thrown, after a failure", async () => {
    const r = new Runner([], () => {});
    r.undo("listing", async () => { throw new Error("gone"); });
    await expect(r.undoNow()).rejects.toThrow("Putting back listing failed: gone");
    r.undo("lexicon", async () => { throw new Error("offline"); });
    expect(await r.run([{ name: "x", run: async () => { throw new Error("no"); } }])).toBe(false);
    expect(r.undone.at(-1)).toEqual({ name: "lexicon", ok: false, error: "offline" });
  });

  it("results.json names the failed step and carries no cookie, password or address", async () => {
    const c = readConfig(ENV);
    const r = new Runner(secretsOf(c), () => {});
    await r.run(steps([]));
    const json = JSON.stringify(results(c, r, new Date(), false));
    expect(JSON.parse(json)).toMatchObject({ base: "https://new.example.test", ok: false, failedStep: "two", signedIn: true, undoOk: true });
    for (const s of ["pin-cookie-value-123", "member-password-456", "check@example.test"]) expect(json).not.toContain(s);
  });
});

describe("the facts the walk expects", () => {
  it("the arches on /membership show archPrices in each billing view", () => {
    const Page = Membership.options.component as React.ComponentType;
    renderWithQueries(<Page />, [[["viewer"], { signedIn: false, member: false, admin: false }], [["roster"], { members: [], leads: {} }]]);
    const billing = screen.getByRole("group", { name: "Billing" });
    for (const [view, button] of [["monthly", "Monthly"], ["yearly", /^Yearly/]] as const) {
      fireEvent.click(within(billing).getByRole("button", { name: button }));
      for (const p of archPrices(view)) {
        const arch = screen.getByRole("heading", { name: p.tier, exact: true } as never).closest(".twc-arch") as HTMLElement;
        expect([arch.querySelector(".twc-arch__amt")?.textContent, arch.querySelector(".twc-arch__per")?.textContent]).toEqual([p.amount, p.per]);
      }
    }
  });

  it("the zip it looks up is in the constellation and area it expects", () => {
    const answer = constellationOfZip(ZIP.zip);
    expect(answer.kind).toBe("in");
    if (answer.kind !== "in") return;
    expect(FIND[answer.con].area).toBe(ZIP.area);
    expect(conName(answer.con)).toBe(ZIP.constellation);
  });

  it("each access kind's list tag and detail line are the events pages' own", () => {
    expect(ACCESS_CHECKS.map((a) => a.kind).sort()).toEqual([...EVENT_ACCESS].sort());
    for (const a of ACCESS_CHECKS) {
      expect(a.tag).toBe(ACCESS_TAG[a.kind as EventAccessKind]);
      const { container } = render(<EventAccessFacts visitor={false} event={{ title: "Supper", location: "", mode: "in-person", access: { kind: a.kind, memberPrice: "$30", guestPrice: "$45" } } as never} />);
      expect(container.textContent).toMatch(a.detail);
      for (const other of ACCESS_CHECKS.filter((o) => o.kind !== a.kind && typeof o.detail === "string")) expect(container.textContent).not.toContain(other.detail);
      cleanup();
    }
  });

  it("the three Lexicon fields are labels the account page's lexicon has", async () => {
    const { readFileSync } = await import("node:fs");
    const prompts = readFileSync("src/features/lexicon/prompts.ts", "utf8") + readFileSync("src/features/account/LexiconSection.tsx", "utf8");
    for (const l of LEXICON_FIELDS) expect(prompts).toContain(l.replace(/^★ /, ""));
  });
});

describe("the command", () => {
  it("runs main when started from a path with a space (through a link), and stops with code 2 when BASE_URL is missing", async () => {
    const { mkdtempSync, rmSync, symlinkSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join, resolve } = await import("node:path");
    const { spawnSync } = await import("node:child_process");
    const dir = mkdtempSync(join(tmpdir(), "live check "));
    try {
      symlinkSync(resolve("scripts/live-check.ts"), join(dir, "live-check.ts"));
      const run = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(dir, "live-check.ts")], { env: { PATH: process.env.PATH }, encoding: "utf8" });
      expect(run.stderr).toContain("Set BASE_URL");
      expect(run.status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the live check's calendar feed step (SYE-89)", () => {
  const SITE = "https://club.test";
  const entry = (uid: string, over: Record<string, unknown> = {}) => ({
    uid, title: uid, startTime: "2027-01-05T23:00:00Z", endTime: "2027-01-06T01:00:00Z", url: `${SITE}/events/${uid}`, location: "Online", ...over,
  });
  it("passes the feed the app writes, a cancelled event and an empty calendar included", () => {
    expect(checkCalendarFeed(buildCalendar([entry("supper"), entry("picnic", { cancelled: true })], { name: "TWC" }), SITE)).toBe("2 events, 1 cancelled");
    expect(checkCalendarFeed(buildCalendar([], { name: "TWC" }), SITE)).toBe("0 events");
    // A description may name a provider, and a scheduled event's own title may start with "Cancelled:".
    expect(checkCalendarFeed(buildCalendar([entry("tips", { description: "Bring questions about zoom.us etiquette." }), entry("Cancelled: the musical")]), SITE)).toBe("2 events");
  });
  it("fails on a call's link, a UID twice, an event that ends before it starts, a link elsewhere, or no calendar at all", () => {
    expect(() => checkCalendarFeed(buildCalendar([entry("talk", { location: "https://zoom.us/j/1" })]), SITE)).toThrow("a call's link as its place");
    expect(() => checkCalendarFeed(buildCalendar([entry("talk", { description: "Join at https://us02web.zoom.us/j/8812345?pwd=x" })]), SITE)).toThrow("a call's link in its description");
    expect(() => checkCalendarFeed(buildCalendar([entry("talk", { description: "meet.google.com/abc-defg-hij" })]), SITE)).toThrow("in its description");
    expect(() => checkCalendarFeed(buildCalendar([entry("talk", { description: "In a browser: https://app.zoom.us/wc/join/8812345" })]), SITE)).toThrow("in its description");
    expect(() => checkCalendarFeed(buildCalendar([entry("supper"), entry("supper")]), SITE)).toThrow("twice");
    expect(() => checkCalendarFeed(buildCalendar([entry("late", { endTime: "2027-01-05T22:00:00Z" })]), SITE)).toThrow("start before it ends");
    expect(() => checkCalendarFeed(buildCalendar([entry("away", { url: "https://elsewhere.test/events/away" })]), SITE)).toThrow("not this site's events");
    expect(() => checkCalendarFeed("<!doctype html><title>PIN</title>", SITE)).toThrow("doesn't parse");
    const unmarked = buildCalendar([entry("picnic", { cancelled: true })]).replace("SUMMARY:Cancelled: picnic", "SUMMARY:picnic");
    expect(() => checkCalendarFeed(unmarked, SITE)).toThrow("without a cancelled title");
  });
});

