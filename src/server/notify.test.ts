// firstName / confirmFooter: greeting-safe names and the fixed confirmation footer; notifyAdmins and confirmSubmitter queue.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openDb, type DB } from "./db";
import { adminAddresses, confirmFooter, confirmSubmitter, firstName, notifyAdmins, oneLine } from "./notify";

describe("firstName", () => {
  it("takes the first word of a plain name", () => {
    expect(firstName("Rosa Diaz")).toBe("Rosa");
    expect(firstName("  Ana-Maria  Ruiz ")).toBe("Ana-Maria");
    expect(firstName("O'Brien")).toBe("O'Brien");
    for (const name of ["प्रिया", "น้ำฝน", "Zoé".normalize("NFD")]) expect(firstName(name)).toBe(name);
  });

  it("falls back to 'there' for empty, URL-ish or address-ish words", () => {
    expect(firstName("")).toBe("there");
    expect(firstName("   ")).toBe("there");
    expect(firstName("https://evil.test")).toBe("there");
    expect(firstName("www.evil.test")).toBe("there");
    expect(firstName("a@b.test")).toBe("there");
    expect(firstName("Hi<script>")).toBe("there");
    expect(firstName("x".repeat(61))).toBe("there");
  });
});

describe("oneLine / confirmFooter", () => {
  it("strips line breaks from a subject fragment", () => {
    expect(oneLine("Bea\r\nBcc: x@evil.test")).toBe("Bea Bcc: x@evil.test");
  });

  it("names the form and says a stranger can ignore it", () => {
    expect(confirmFooter("contact form")).toContain("contact form");
    expect(confirmFooter("contact form")).toContain("If that wasn't you");
    expect(confirmFooter("contact form")).toContain("The Women's Collective");
  });
});

describe("adminAddresses", () => {
  const db = { prepare: () => ({ all: () => [{ email: "admin-a@x.test" }, { email: "admin-b@x.test" }] }) } as unknown as Parameters<typeof adminAddresses>[0];
  afterEach(() => { vi.unstubAllEnvs(); });

  it("is every admin account while ADMIN_ALERT_TO is unset", () => {
    vi.stubEnv("ADMIN_ALERT_TO", "");
    expect(adminAddresses(db)).toEqual(["admin-a@x.test", "admin-b@x.test"]);
  });

  it("is only the club inbox(es) in ADMIN_ALERT_TO when it is set", () => {
    vi.stubEnv("ADMIN_ALERT_TO", " club@x.test , second@x.test ,");
    expect(adminAddresses(db)).toEqual(["club@x.test", "second@x.test"]);
  });
});

describe("notifyAdmins / confirmSubmitter (outbox rows, task M-7a)", () => {
  const alert = { kind: "admin.application" as const, subject: "New application: Rosa Diaz", text: "From rosa@x.test" };
  const queued = (db: DB) => db.prepare("select kind, recipient, subject, status from outbox order by id").all().map((r) => ({ ...r }));
  let db: DB;
  beforeEach(() => {
    db = openDb(":memory:");
    for (const [id, email] of [["a", "admin-a@x.test"], ["b", "admin-b@x.test"]]) {
      db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, '', ?, 1, '2026-01-01', '2026-01-01')`).run(id, email);
      db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(id);
    }
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("queues one mail per admin and sends nothing itself", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(notifyAdmins(db, alert)).toBe(true);
    expect(queued(db)).toEqual([
      { kind: "email", recipient: "admin-a@x.test", subject: alert.subject, status: "pending" },
      { kind: "email", recipient: "admin-b@x.test", subject: alert.subject, status: "pending" },
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a mail that can't be stored is logged by its place in the list, never the address, and the others are still queued", () => {
    vi.stubEnv("ADMIN_ALERT_TO", "x, inbox@club.test");
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => { lines.push(args.join(" ")); });
    expect(notifyAdmins(db, alert)).toBe(true);
    expect(queued(db).map((r) => r.recipient)).toEqual(["inbox@club.test"]);
    expect(lines).toEqual(["[notify] admin alert to recipient 1 of 2 not queued: Error"]);
  });

  it("is false when there is nobody to tell", () => {
    db.prepare("delete from user_roles").run();
    expect(notifyAdmins(db, alert)).toBe(false);
    expect(queued(db)).toEqual([]);
  });

  it("queues the submitter's confirmation, its subject cut to what a row holds", () => {
    confirmSubmitter(db, { kind: "confirmation.contact", to: "Rosa@X.test", subject: "x".repeat(400), text: "Thanks" }, "[test]");
    expect(queued(db)).toEqual([{ kind: "email", recipient: "rosa@x.test", subject: "x".repeat(300), status: "pending" }]);
  });
});
