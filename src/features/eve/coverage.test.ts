// Every admin action has an Eve operation, or a reason it hasn't (TWCN-20). The admin actions are found in the code
// itself: every exported function of a *.server.ts module whose body calls requireAdmin(. An operation "has" one when
// the catalogue or an area module (ops/*.server.ts) imports it from its own module and uses it. A second pass runs
// every operation as a member and as an admin whose session isn't proven, and each must be refused (403).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { openDb } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { EVE_OPERATIONS } from "./catalog.server";
import { EVE_EXCEPTIONS } from "./coverage";
import { PEOPLE_PENDING } from "./ops/people.server";
import { PAYMENTS_PENDING } from "./ops/payments.server";
import { MEMBERS_PENDING } from "./ops/members.server";
import { EVENTS_PENDING } from "./ops/events.server";
import { MAIL_PENDING } from "./ops/mail.server";

const SRC = join(__dirname, "..", "..");
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const code = (text: string) => text.split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");

/** `<path under src>#<function>` for every exported function whose body calls requireAdmin. */
function adminFunctions(): string[] {
  const found: string[] = [];
  for (const file of walk(SRC).filter((f) => f.endsWith(".server.ts") && !f.includes(".test."))) {
    const text = readFileSync(file, "utf8");
    const starts = [...text.matchAll(/^export (?:async )?function (\w+)/gm)];
    for (const start of starts) {
      const from = start.index;
      const end = text.indexOf("\n}\n", from);
      const body = code(text.slice(from, end === -1 ? undefined : end));
      if (/\brequireAdmin\(/.test(body)) found.push(`${relative(SRC, file)}#${start[1]}`);
    }
  }
  return found.sort();
}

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
  return used;
}

const PENDING: Record<string, string> = { ...PEOPLE_PENDING, ...PAYMENTS_PENDING, ...MEMBERS_PENDING, ...EVENTS_PENDING, ...MAIL_PENDING };

describe("Eve's coverage of the admin actions", () => {
  const actions = adminFunctions();
  const used = usedByEve();

  it("finds the admin actions it is about", () => {
    expect(actions.length).toBeGreaterThan(80);
    expect(actions).toEqual(expect.arrayContaining(["features/admin/admin.server.ts#addNote", "features/cal/cal.server.ts#saveAdminEvent", "features/mail/mail.server.ts#replyMail"]));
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
