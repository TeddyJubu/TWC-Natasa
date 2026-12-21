// What Eve knows about the admin area itself: the page map (no admin page missing), the features' on and off (never a
// value), and the admins' alert emails (never an address, a token or a one-time link).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADMIN_SECTIONS, isAdminSection, sectionItem } from "@/app/layout/shell-nav";
import { FAKE_AI_MODEL } from "@/server/ai-fake";
import type { Ctx } from "@/server/context.server";
import { openDb, type DB } from "@/server/db";
import { notify, notifyAdmins } from "@/server/notify";
import { GMAIL_ENV } from "@/test/fake-gmail";
import { EVE_OPERATIONS } from "../catalog.server";
import { shapeRead } from "../eve.server";
import { isSitePath } from "../genui/safe";
import { FORM_TABS } from "@/features/admin/format";
import { AUTOMATION_TABS } from "@/features/automations/edit";
import { BUILT_IN_INFO } from "@/features/form-copy/manifest";
import * as site from "./site.server";
import { mayHoldToken, PAGE_NOTES, RECORD_PAGES } from "./site.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const MEMBER = "00000000-0000-4000-8000-00000000000c";
let db: DB;
const ctx = (id = ADMIN): Ctx => ({ db, actor: { id, email: `${id}@x.test` } });
const ask = async <T,>(operation: string) => await EVE_OPERATIONS[operation]!.run(ctx(), {}) as T;

beforeEach(() => {
  db = openDb(":memory:");
  const now = new Date().toISOString();
  for (const id of [ADMIN, MEMBER]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
  db.prepare("update profiles set status = 'approved' where id = ?").run(MEMBER);
  vi.stubEnv("APP_URL", "https://club.test");
  vi.stubEnv("ADMIN_ALERT_TO", "inbox@club.test");
});
afterEach(() => vi.unstubAllEnvs());

describe("the page map", () => {
  type Page = { name: string; address: string; purpose: string; search?: string };
  type Map = { pages: Page[]; records: Page[]; elsewhere: Page[] };
  const gmail = () => { for (const [name, value] of Object.entries(GMAIL_ENV)) vi.stubEnv(name, value); };
  const ROUTES = join(__dirname, "../../../routes/_authenticated/_admin");

  it("has every section of the navigation, Home and Forms, each once and with what it is for", async () => {
    gmail();
    const { pages } = await ask<Map>("list_admin_pages");
    expect(pages.map((p) => p.address).sort()).toEqual(["/admin", "/admin/forms", ...ADMIN_SECTIONS.map((s) => `/admin/${s}`)].sort());
    for (const s of ADMIN_SECTIONS) expect(pages.find((p) => p.address === `/admin/${s}`)!.name).toBe(sectionItem(s).label);
    for (const p of pages) expect(p.purpose.length, p.address).toBeGreaterThan(10);
  });

  it("has every route of the admin area", async () => {
    gmail();
    const { pages, records } = await ask<Map>("list_admin_pages");
    const known = [...pages, ...records].map((p) => p.address.replace(/<\w+>/g, "$"));
    const routes = readdirSync(ROUTES).filter((f) => f.endsWith(".tsx") && !f.includes(".test.") && f !== "route.tsx")
      .map((f) => `/${f.replace(/\.tsx$/, "").replace("admin_", "admin").replace(/\.index$/, "").replaceAll(".", "/").replace(/\$\w+/g, "$")}`);
    expect(routes).toEqual(expect.arrayContaining(["/admin", "/admin/$", "/admin/events/$", "/admin/forms"]));
    // /admin/$ is the sections' one route, checked by name above.
    expect(routes.filter((r) => r !== "/admin/$" && !known.includes(r))).toEqual([]);
  });

  it("offers ?q= on exactly the sections whose page has a search box", () => {
    const route = readFileSync(join(ROUTES, "admin_.$section.tsx"), "utf8");
    const rows = [...route.matchAll(/^ {2}(\w+): \{ intro: .*$/gm)].filter((m) => isAdminSection(m[1]!));
    expect(rows).toHaveLength(ADMIN_SECTIONS.length);
    const searched = rows.filter((m) => /\bsearch: true\b/.test(m[0])).map((m) => m[1]).sort();
    expect(Object.entries(PAGE_NOTES).filter(([, n]) => n.search).map(([s]) => s).sort()).toEqual(searched);
  });

  it("gives addresses her chat can link, and a searched one once its words are encoded", async () => {
    const { pages, records, elsewhere } = await ask<Map>("list_admin_pages");
    for (const p of [...pages, ...records, ...elsewhere]) expect(isSitePath(p.address), p.address).toBe(true);
    const members = pages.find((p) => p.address === "/admin/members")!.search!;
    expect(isSitePath(members.replace("<words>", encodeURIComponent("Rosa Diaz")))).toBe(true);
  });

  it("says what stays the admin's own, and leaves Mail out while Gmail is off", async () => {
    const { pages } = await ask<Map>("list_admin_pages");
    expect(pages.some((p) => p.address === "/admin/mail")).toBe(false);
    expect(PAGE_NOTES.mail.hers).toMatch(/Connect/);
    expect(PAGE_NOTES.automations.hers).toMatch(/Switch/);
    expect(PAGE_NOTES.members.hers).toMatch(/CSV/);
    expect(PAGE_NOTES.newsletter.hers).toMatch(/Beehiiv/);
    expect(RECORD_PAGES[0]!.hers).toMatch(/RSVPs as a CSV/);
  });

  it("names the tabs and built-in forms the pages have", () => {
    expect(site.FORM_TABS).toEqual(FORM_TABS);
    expect(site.AUTOMATION_TABS).toEqual(AUTOMATION_TABS);
    expect([...site.BUILT_IN_FORMS].sort()).toEqual(Object.keys(BUILT_IN_INFO).sort());
  });

  it("reaches Eve on one page of each list", async () => {
    gmail();
    const shaped = shapeRead(await ask("list_admin_pages")) as { pages: { total: number; items: unknown[] } };
    expect(shaped.pages.items).toHaveLength(shaped.pages.total);
  });
});

describe("which features are on", () => {
  type Row = { feature: string; label: string; on: boolean };
  const PIN = "482913";
  const FEATURES = ["payments", "gmail", "ai_helper", "beehiiv", "push", "weekly_email", "new_notifications", "site_pin", "eve_writes"];

  it("says on or off and nothing else, whatever the server's settings hold", async () => {
    // Every name the app reads from the environment gets a value that would show if any part of it got out.
    const src = join(__dirname, "../../..");
    const names = new Set<string>(["CLIENT_IP_HEADER"]);
    for (const f of readdirSync(src, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(f) || f.includes(".test.")) continue;
      for (const m of readFileSync(join(src, f), "utf8").matchAll(/\b(?:process\.env|env)\.([A-Z][A-Z0-9_]+)/g)) names.add(m[1]!);
    }
    expect(names.size).toBeGreaterThan(20);
    for (const name of names) if (name !== "NODE_ENV") vi.stubEnv(name, `LEAK-${name}@leak.test`);
    const rows = await ask<Row[]>("get_site_status");
    expect(JSON.stringify(rows)).not.toMatch(/leak/i);
    expect(rows.map((r) => r.feature)).toEqual(FEATURES);
    for (const r of rows) {
      expect(Object.keys(r).sort()).toEqual(["feature", "label", "on"]);
      expect(typeof r.on).toBe("boolean");
    }
  });

  it("reads each switch as the app does, with the same fixed labels on and off", async () => {
    const set = (values: Record<string, string>) => { for (const [k, v] of Object.entries(values)) vi.stubEnv(k, v); };
    const off = { PAYMENTS_ENABLED: "", AI_HELPER: "", WEEKLY_EMAIL: "", NOTIFY_NEW: "", SITE_PIN: "", EVE_ADMIN_WRITES: "", VAPID_PUBLIC_KEY: "", BEEHIIV_API_KEY: "", ...Object.fromEntries(Object.keys(GMAIL_ENV).map((k) => [k, ""])) };
    set(off);
    const before = await ask<Row[]>("get_site_status");
    expect(before.map((r) => r.on)).toEqual(FEATURES.map(() => false));
    set({ PAYMENTS_ENABLED: "true", AI_HELPER: "true", AI_HELPER_MODEL: FAKE_AI_MODEL, WEEKLY_EMAIL: "on", NOTIFY_NEW: "on", EVE_ADMIN_WRITES: "on", ...GMAIL_ENV });
    vi.stubEnv("SITE_PIN", PIN);
    const after = await ask<Row[]>("get_site_status");
    expect(after.filter((r) => !r.on).map((r) => r.feature)).toEqual(["beehiiv", "push"]);
    expect(after.map((r) => r.label)).toEqual(before.map((r) => r.label));
    expect(JSON.stringify(after)).not.toContain(PIN);
  });
});

describe("the admins' alert emails", () => {
  type Alert = { subject: string; at: string; kind: string; group: string; to: string; state: string; why?: string; text: string | null; textNote?: string };
  const alerts = () => ask<Alert[]>("list_admin_alerts");
  const alert = (subject: string, text: string, at: number) => notifyAdmins(db, { kind: "admin.contact", subject, text }, at);
  const settle = (subject: string, status: string, error: string | null = null) => db.prepare("update outbox set status = ?, last_error = ? where subject = ?").run(status, error, subject);

  it("lists them newest first with what became of each, and never an address", async () => {
    for (const [i, s] of ["First", "Second", "Third", "Fourth"].entries()) alert(s, `About ${s}.`, 1_000_000 * (i + 1));
    settle("First", "sent");
    settle("Second", "failed", "send-failed");
    settle("Third", "capped", "recipient-cap");
    const list = await alerts();
    expect(list.map((a) => [a.subject, a.state])).toEqual([["Fourth", "waiting"], ["Third", "failed"], ["Second", "failed"], ["First", "delivered"]]);
    expect(list[3]).toEqual({ subject: "First", at: new Date(1_000_000).toISOString(), kind: "admin.contact", group: "Messages", to: "the club inbox", state: "delivered", text: "About First." });
    expect(list[2]!.why).toBe("The mail service didn’t take it.");
    expect(JSON.stringify(list)).not.toContain("inbox@club.test");
  });

  it("shows no mail to anyone but the admins", async () => {
    notify(db, { kind: "account.confirm_email", to: `${MEMBER}@x.test`, subject: "Hers", text: "Hers alone." });
    alert("Ours", "Ours.", 1);
    expect((await alerts()).map((a) => a.subject)).toEqual(["Ours"]);
  });

  it("withholds the text of an admin's own copy, which ends with her unsubscribe link", async () => {
    vi.stubEnv("ADMIN_ALERT_TO", "");
    alert("A message", "Someone wrote.", 1);
    const body = (db.prepare("select body from outbox").get() as { body: string }).body;
    expect(body).toContain("/unsubscribe");
    const [copy] = await alerts();
    expect(copy).toMatchObject({ to: "an admin", text: null, textNote: "Not shown: it holds a personal link." });
    expect(JSON.stringify(copy)).not.toContain("unsubscribe");
  });

  it("takes any link with a query or a fragment, and any long token, for one", () => {
    for (const text of ["See https://club.test/review?x=1", "https://club.test/f#abc", `https://club.test/guest/${"aB3_".repeat(11)}`, `Code ${"0f".repeat(20)}`]) expect(mayHoldToken(text), text).toBe(true);
    for (const text of ["Rosa wrote. Is it on? Yes.", "See https://club.test/admin/inbox", "https://club.test/admin/forms/10000000-0000-4000-8000-000000000001"]) expect(mayHoldToken(text), text).toBe(false);
  });

  it("cuts a long text", async () => {
    alert("Long", "word ".repeat(1_000), 1);
    expect((await alerts())[0]!.text!.length).toBe(1_501);
  });
});
