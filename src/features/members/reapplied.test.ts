// A declined account and her applications: one sent after the decision reads as waiting, one she had sent twice before it
// doesn't, in the account's own profile and in every page's words (viewer.declined) alike.
import { beforeEach, expect, it } from "vitest";
import { openDb, type DB } from "@/server/db";
import type { Ctx } from "@/server/context.server";
import { viewer } from "@/features/auth/viewer.server";
import { reviewApplication, setMemberStatus } from "@/features/admin/admin.server";
import { ownProfile } from "./members.server";

const [ROSA, ADMIN] = ["00000000-0000-4000-8000-0000000000a1", "00000000-0000-4000-8000-0000000000ad"];
let db: DB;
const as = (id: string): Ctx => ({ db, actor: { id, email: `${id}@x.test` } });
const applied = (id: string, at: string) =>
  db.prepare("insert into applications (id, user_id, email, full_name, created_at) values (?, ?, ?, 'Rosa', ?)").run(id, ROSA, `${ROSA}@x.test`, at);
const reads = () => ({ declined: viewer(as(ROSA)).declined, appliedAt: ownProfile(as(ROSA))!.appliedAt });

beforeEach(() => {
  db = openDb(":memory:");
  for (const id of [ROSA, ADMIN]) {
    db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Rosa', ?, 1, '2026-01-01', '2026-01-01')`).run(id, `${id}@x.test`);
  }
  db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ADMIN);
});

it("sent twice, then declined: declined, whichever of the two the admin answered", () => {
  applied("a1", "2026-12-01T10:00:00.000Z");
  applied("a2", "2026-12-01T10:01:00.000Z");
  reviewApplication(as(ADMIN), { id: "a1", status: "declined" });
  expect(reads()).toEqual({ declined: true, appliedAt: undefined });
});

it("declined as a member, with an application still open from before: declined", () => {
  applied("a1", "2026-12-01T10:00:00.000Z");
  setMemberStatus(as(ADMIN), { id: ROSA, status: "declined" });
  expect(reads()).toEqual({ declined: true, appliedAt: undefined });
});

it("applied again after it: waiting, on her account and on every locked page", () => {
  applied("a1", "2026-12-01T10:00:00.000Z");
  reviewApplication(as(ADMIN), { id: "a1", status: "declined" });
  expect(reads()).toEqual({ declined: true, appliedAt: undefined });
  applied("a2", "2099-01-01T10:00:00.000Z");
  expect(reads()).toEqual({ declined: false, appliedAt: "2099-01-01T10:00:00.000Z" });
});
