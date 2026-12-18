// Audit A-28, task M-9c: an admin removes an application, confirmed and logged; nothing about the person moves.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import { removeApplication } from "./remove-application.server";

const ADMIN = "00000000-0000-4000-8000-00000000000a";
const RIA = "00000000-0000-4000-8000-0000000000b1";
let db: DB;
const as = (id: string | null) => ({ db, actor: id ? { id, email: `${id}@x.test` } : null });
const refused = (run: () => unknown) => {
  try { run(); } catch (error) { return { message: (error as Error).message, status: (error as { status?: number }).status }; }
  throw new Error("was not refused");
};
const user = (id: string, email: string) => {
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'X', ?, 1, ?, ?)`).run(id, email, now, now);
};
const application = (email: string, status = "pending", userId: string | null = null) =>
  (db.prepare("insert into applications (email, full_name, status, user_id) values (?, 'Ria Example', ?, ?) returning id").get(email, status, userId) as { id: string }).id;
const count = (sql: string, ...args: string[]) => (db.prepare(sql).get(...args) as { n: number }).n;
const log = () => db.prepare("select actor_id, kind, subject_type, subject_id, detail from audit_log").all();

beforeEach(() => {
  db = openDb(":memory:");
  user(ADMIN, "a@x.test");
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});

describe("removeApplication", () => {
  it("deletes the application with its notes and logged actions, and logs ids and facts only", () => {
    const id = application("ria@x.test");
    const other = application("bea@x.test");
    db.prepare("insert into admin_notes (author_id, application_id, body) values (?, ?, 'Called her')").run(ADMIN, id);
    removeApplication(as(ADMIN), { id, confirm: true });
    expect(count("select count(*) n from applications where id = ?", id)).toBe(0);
    expect(count("select count(*) n from applications where id = ?", other)).toBe(1);
    expect(count("select count(*) n from admin_notes where application_id = ?", id)).toBe(0);
    expect(log()).toEqual([{ actor_id: ADMIN, kind: "application.removed", subject_type: "application", subject_id: id, detail: JSON.stringify({ status: "pending", linked: false }) }]);
    expect(JSON.stringify(log())).not.toMatch(/ria@|Ria/);
  });

  it("takes its decision emails and admin alerts, waiting or sent and to any address, and leaves another application's", () => {
    const id = application("ria@x.test", "approved");
    const other = application("bea@x.test", "approved");
    const mail = (topic: string, to: string, status: string) =>
      db.prepare("insert into outbox (kind, recipient, subject, body, topic, status, next_at, created_at, updated_at) values ('email', ?, 'S', 'B', ?, ?, 0, 0, 0)").run(to, topic, status);
    mail(`welcome:${id}`, "ria@x.test", "pending");
    mail(`decline:application:${id}`, "ria.old@x.test", "sent");
    mail(`application-alert:${id}`, "a@x.test", "pending");
    mail(`application-alert:${id}`, "a2@x.test", "sent");
    mail(`welcome:${other}`, "bea@x.test", "pending");
    mail(`application-alert:${other}`, "a@x.test", "sent");
    removeApplication(as(ADMIN), { id, confirm: true });
    expect(db.prepare("select topic from outbox order by topic").all().map((r) => (r as { topic: string }).topic)).toEqual([`application-alert:${other}`, `welcome:${other}`]);
  });

  it("moves nothing about her: a member stays approved after her approved application goes", () => {
    user(RIA, "ria@x.test");
    const id = application("ria@x.test", "approved", RIA);
    db.prepare("update profiles set status = 'approved' where id = ?").run(RIA);
    removeApplication(as(ADMIN), { id, confirm: true });
    expect((db.prepare("select status from profiles where id = ?").get(RIA) as { status: string }).status).toBe("approved");
    expect(JSON.parse((db.prepare("select detail from audit_log").get() as { detail: string }).detail)).toEqual({ status: "approved", linked: true });
  });

  it("an approved application removed before she signs up no longer lets her in", () => {
    const id = application("ria@x.test", "approved");
    removeApplication(as(ADMIN), { id, confirm: true });
    user(RIA, "ria@x.test");
    expect((db.prepare("select status from profiles where id = ?").get(RIA) as { status: string }).status).toBe("pending");
  });

  it("is refused without confirm, for an unknown id, and for anyone but an admin, and then removes and logs nothing", () => {
    const id = application("ria@x.test");
    user(RIA, "ria@x.test");
    expect(refused(() => removeApplication(as(ADMIN), { id }))?.status).toBe(400);
    expect(refused(() => removeApplication(as(ADMIN), { id, confirm: "yes" }))?.status).toBe(400);
    expect(refused(() => removeApplication(as(ADMIN), { id: "nope", confirm: true }))).toEqual({ message: "We couldn’t find that application. It may have been removed; reload the page.", status: 404 });
    expect(refused(() => removeApplication(as(RIA), { id, confirm: true }))?.status).toBe(403);
    expect(refused(() => removeApplication(as(null), { id, confirm: true }))?.status).toBe(401);
    expect(count("select count(*) n from applications where id = ?", id)).toBe(1);
    expect(log()).toEqual([]);
  });
});
