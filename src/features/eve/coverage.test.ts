// Every admin action has an Eve operation, or a reason it hasn't (TWCN-20). The admin actions are found in the code
// itself (src/test/admin-actions.ts): functions that reach requireAdmin, themselves or through another function; powers
// given by an `isAdmin(` branch; admin checks inside a route or a server function; and CSV downloads. An operation
// "has" one when the catalogue or an area module (ops/*.server.ts) imports it from its own module and uses it, and
// a download is Eve's through offer_download, which names the page's function the admin's browser fetches it from
// (FETCHED_FROM). Then every write's card is compared with the fields its page sends (page-fields.ts), and every operation is run as a
// member and as an admin whose session isn't proven, and each must be refused (403).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openDb } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { findAdminActions } from "@/test/admin-actions";
import { EVE_OPERATIONS } from "./catalog.server";
import { EVE_EXCEPTIONS } from "./coverage";
import { FIELDS_PENDING, FIELD_REASONS, PAGE_FIELDS } from "./page-fields";
import { PEOPLE_PENDING } from "./ops/people.server";
import { PAYMENTS_PENDING } from "./ops/payments.server";
import { MEMBERS_PENDING } from "./ops/members.server";
import { EVENTS_PENDING } from "./ops/events.server";
import { MAIL_PENDING } from "./ops/mail.server";
import { FETCHED_FROM } from "./ops/downloads.server";

const SRC = join(__dirname, "..", "..");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const code = (text: string) => text.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");

/** The app's own code, as the finder reads it: no tests, no test helpers. */
const sources = () => walk(SRC).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|\.d\.ts$/.test(f) && !f.startsWith(join(SRC, "test")))
  .map((f) => ({ path: relative(SRC, f), text: readFileSync(f, "utf8") }));

/** What the catalogue and the area modules import from a *.server module and use. */
function usedByEve(): Set<string> {
  const used = new Set<string>();
  const sources = [join(__dirname, "catalog.server.ts"), ...walk(join(__dirname, "ops")).filter((f) => f.endsWith(".server.ts"))];
  for (const file of sources) {
    const text = code(readFileSync(file, "utf8"));
    const body = text.replace(/^import [\s\S]*?;$/gm, "");
    for (const m of text.matchAll(/^import \{([^}]+)\} from "@\/([^"]+\.server)";$/gm)) {
      for (const part of m[1]!.split(",").map((p) => p.trim()).filter(Boolean)) {
        if (part.startsWith("type ")) continue;
        const [name, local = name] = part.split(/\s+as\s+/);
        if (new RegExp(`\\b${local}\\b`).test(body)) used.add(`${m[2]}.ts#${name}`);
      }
    }
    for (const m of text.matchAll(/^import \* as (\w+) from "@\/([^"]+\.server)";$/gm)) {
      for (const call of body.matchAll(new RegExp(`\\b${m[1]}\\.(\\w+)\\b`, "g"))) used.add(`${m[2]}.ts#${call[1]}`);
    }
  }
  // A download card's file comes to the admin's browser from the page's own function, never through Eve's code.
  for (const key of Object.values(FETCHED_FROM)) used.add(key);
  return used;
}

const PENDING: Record<string, string> = { ...PEOPLE_PENDING, ...PAYMENTS_PENDING, ...MEMBERS_PENDING, ...EVENTS_PENDING, ...MAIL_PENDING };

describe("Eve's coverage of the admin actions", () => {
  const { required, branches, handlers, downloads } = findAdminActions(sources());
  const actions = [...new Set([...required, ...branches, ...handlers, ...downloads])];
  const used = usedByEve();

  it("finds the admin actions it is about", () => {
    expect(required.length).toBeGreaterThan(120);
    expect(required).toEqual(expect.arrayContaining(["features/admin/admin.server.ts#addNote", "features/cal/cal.server.ts#saveAdminEvent", "features/mail/mail.server.ts#replyMail", "features/admin/admin.server.ts#adminCsv"]));
    expect(branches).toEqual(expect.arrayContaining(["features/rooms/rooms.server.ts#deleteMessage", "features/mail/routes.server.ts#gmailAttachmentRequest", "features/feed/feed.server.ts#deletePost"]));
    expect(downloads).toEqual(["features/admin/admin.server.ts#adminCsv", "features/cal/admin-state.ts#rsvpCsv", "features/forms/forms.server.ts#formResponsesCsv"]);
    // Every file a download card fetches is an admin action the finder knows, so a misspelt one can't stand in for it.
    expect(actions).toEqual(expect.arrayContaining(Object.values(FETCHED_FROM)));
  });

  it("gives every admin action an operation, or a named reason", () => {
    const gaps = actions.filter((a) => !used.has(a) && !Object.hasOwn(EVE_EXCEPTIONS, a) && !Object.hasOwn(PENDING, a));
    expect(gaps).toEqual([]);
  });

  it("names no exception that has an operation, or that is no admin action", () => {
    for (const key of [...Object.keys(EVE_EXCEPTIONS), ...Object.keys(PENDING)]) {
      expect(actions, key).toContain(key);
      expect(used.has(key), key).toBe(false);
    }
    for (const [key, why] of Object.entries(EVE_EXCEPTIONS)) expect(why.length, key).toBeGreaterThan(20);
  });
});

describe("the finder", () => {
  const find = (files: Record<string, string>) => findAdminActions(Object.entries(files).map(([path, text]) => ({ path, text })));

  it("follows requireAdmin through other functions, in the same module and across modules", () => {
    expect(find({
      "features/a/a.server.ts": `import { rows as all } from "./b.server";
        import * as b from "@/features/a/b.server";
        function gate(c) { return requireAdmin(c.db, c.actor); }
        export function direct(c) { requireAdmin(c.db, c.actor); }
        export function viaHelper(c) { gate(c); }
        export async function viaModule(c) { return (await all(c)).length; }
        export function viaNamespace(c) { return b.rows(c); }
        export function member(c) { requireMember(c.db, c.actor); }`,
      "features/a/b.server.ts": "export const rows = (c) => { requireAdmin(c.db, c.actor); return []; };",
    }).required).toEqual(["features/a/a.server.ts#direct", "features/a/a.server.ts#viaHelper", "features/a/a.server.ts#viaModule", "features/a/a.server.ts#viaNamespace", "features/a/b.server.ts#rows"]);
  });

  it("finds arrow functions, function expressions and functions exported at the end", () => {
    expect(find({
      "features/a/a.server.ts": `export const arrow = async (c: Ctx): Promise<void> => { requireAdmin(c.db, c.actor); };
        export const expression = function (c) { requireAdmin(c.db, c.actor); };
        export const cast = ((c) => requireAdmin(c.db, c.actor)) as Run;
        const later = (c) => requireAdmin(c.db, c.actor);
        const hidden = (c) => requireAdmin(c.db, c.actor);
        export const TABLE = { run: (c) => requireAdmin(c.db, c.actor) };
        export { later };`,
    }).required).toEqual(["arrow", "cast", "expression", "later"].map((name) => `features/a/a.server.ts#${name}`));
  });

  it("finds a power given by an isAdmin branch, its own helper's too, and ignores words in comments and strings", () => {
    expect(find({
      "features/a/a.server.ts": `const readerOf = (c) => ({ admin: isAdmin(c.db, c.actor) });
        export function remove(c) { if (row.author !== me.id && !isAdmin(c.db, me)) throw no(); }
        export function page(c) { return readerOf(c); }
        /** isAdmin(db) */
        export function plain() { return "requireAdmin( isAdmin("; }`,
    })).toMatchObject({ required: [], branches: ["features/a/a.server.ts#page", "features/a/a.server.ts#remove"] });
  });

  it("finds an admin check inside a route or a server function, and a CSV made in the browser", () => {
    expect(find({
      "routes/api/export.ts": `export const Route = createFileRoute("/api/export")({ server: { handlers: { GET: async ({ request }) => { const g = await import("@/server/guard"); g.requireAdmin(db, actor); } } } });`,
      "routes/api/open.ts": `export const Route = createFileRoute("/api/open")({ server: { handlers: { GET: () => new Response("ok") } } });`,
      "features/a/fns.ts": "export const wipeFn = createServerFn().handler(async () => serve((c) => { requireAdmin(c.db, c.actor); }));",
      "features/a/state.ts": "export const listCsv = (rows) => toCsv(rows);",
    })).toMatchObject({ handlers: ["features/a/fns.ts#wipeFn", "routes/api/export.ts#Route"], downloads: ["features/a/state.ts#listCsv"] });
  });
});

describe("Eve can send what each page sends", () => {
  // A batch is one card for items of other writes and has no admin page of its own.
  const writes = Object.entries(EVE_OPERATIONS).filter(([name, op]) => op.kind === "write" && name !== "batch_change");
  /** `<operation>.<field>` for each field its page's function takes and Eve's card doesn't; a nested one counts as taken. */
  const missing = writes.flatMap(([name, op]) => (PAGE_FIELDS[name] ?? [])
    .filter((field) => !op.keys!.some((key) => key === field || key.startsWith(`${field}.`))).map((field) => `${name}.${field}`));
  const reasonFor = (gap: string) => FIELD_REASONS[gap] ?? FIELD_REASONS[`*.${gap.slice(gap.indexOf(".") + 1)}`];

  it("has the page's fields for every write, and for no other operation", () => {
    expect(Object.keys(PAGE_FIELDS).sort()).toEqual(writes.map(([name]) => name).sort());
    for (const [name, fields] of Object.entries(PAGE_FIELDS)) expect(fields.length, name).toBeGreaterThan(0);
  });

  it("names every field Eve can't send, with a reason or as pending", () => {
    expect(missing.filter((gap) => !reasonFor(gap) && !FIELDS_PENDING.includes(gap))).toEqual([]);
  });

  it("names no field she can send: a line here goes once its operation takes the field", () => {
    expect(FIELDS_PENDING.filter((gap) => !missing.includes(gap))).toEqual([]);
    const used = new Set(missing.flatMap((gap) => [gap, `*.${gap.slice(gap.indexOf(".") + 1)}`]));
    expect(Object.keys(FIELD_REASONS).filter((gap) => !used.has(gap))).toEqual([]);
    for (const [gap, why] of Object.entries(FIELD_REASONS)) expect(why.length, gap).toBeGreaterThan(20);
  });
});

describe("every Eve operation checks the admin first", () => {
  const MEMBER = "00000000-0000-4000-8000-00000000000c";
  const ADMIN = "00000000-0000-4000-8000-00000000000a";
  const setup = () => {
    vi.stubEnv("PAYMENTS_ENABLED", "true");
    const db = openDb(":memory:");
    const now = new Date().toISOString();
    for (const id of [MEMBER, ADMIN]) db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, `${id}@x.test`, now, now);
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
    db.prepare("update profiles set status = 'approved' where id = ?").run(MEMBER);
    return db;
  };
  const refusal = async (c: Ctx, name: string) => {
    try {
      await EVE_OPERATIONS[name]!.run(c, {});
      return "ran";
    } catch (error) {
      return `${(error as { status?: number }).status}`;
    }
  };

  it.each(Object.keys(EVE_OPERATIONS))("%s refuses a member and an admin whose session isn't proven", async (name) => {
    const db = setup();
    expect(await refusal({ db, actor: { id: MEMBER, email: "m@x.test" } }, name)).toBe("403");
    expect(await refusal({ db, actor: { id: ADMIN, email: "a@x.test", unprovenAdmin: "expired" } }, name)).toBe("403");
    expect(await refusal({ db, actor: { id: ADMIN, email: "a@x.test", unprovenAdmin: "second-factor" } }, name)).toBe("403");
    vi.unstubAllEnvs();
  });
});
