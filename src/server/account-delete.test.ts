// "Delete my account" asks Cal first (task E-18): her upcoming answers become "can't go", and only then is she erased
// here. When Cal can't be reached nothing is deleted and she is asked to try again; an admin is refused before Cal.
import { describe, expect, it, vi } from "vitest";
import { beforeAccountDeleteEverywhere } from "./account-delete";
import { openDb, type DB } from "./db";

const ID = "00000000-0000-4000-8000-0000000000e1";
function withHer(): DB {
  const db = openDb(":memory:");
  const now = new Date().toISOString();
  db.prepare(`insert into "user" (id, name, email, emailVerified, createdAt, updatedAt) values (?, 'Rosa', 'rosa@x.test', 1, ?, ?)`).run(ID, now, now);
  db.prepare("insert into event_waitlist (event_uid, email, name, user_id) values ('evt1', 'rosa@x.test', 'Rosa', ?)").run(ID);
  return db;
}
const hers = (db: DB) => ({
  user: db.prepare(`select count(*) as n from "user" where id = ?`).get(ID),
  waiting: db.prepare("select count(*) as n from event_waitlist where email = 'rosa@x.test'").get(),
});

describe("beforeAccountDeleteEverywhere", () => {
  it("asks Cal with her address, then erases her here", async () => {
    const db = withHer();
    const cal = vi.fn(async () => 1);
    await beforeAccountDeleteEverywhere(db, { id: ID, email: "rosa@x.test" }, cal);
    expect(cal).toHaveBeenCalledWith(db, "rosa@x.test");
    expect(hers(db)).toEqual({ user: { n: 0 }, waiting: { n: 0 } });
  });

  it("deletes nothing when Cal can't be reached, and says to try again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = withHer();
    await expect(beforeAccountDeleteEverywhere(db, { id: ID, email: "rosa@x.test" }, async () => { throw new Error("down"); }))
      .rejects.toMatchObject({ body: { code: "CAL_UNAVAILABLE" } });
    expect(hers(db)).toEqual({ user: { n: 1 }, waiting: { n: 1 } });
  });

  it("refuses an admin before anything reaches Cal", async () => {
    const db = withHer();
    db.prepare("insert into user_roles (user_id, role) values (?, 'admin')").run(ID);
    const cal = vi.fn(async () => 0);
    await expect(beforeAccountDeleteEverywhere(db, { id: ID, email: "rosa@x.test" }, cal)).rejects.toMatchObject({ body: { code: "ADMIN_CANNOT_DELETE" } });
    expect(cal).not.toHaveBeenCalled();
  });
});
