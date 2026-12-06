// Server-only: what Better Auth's user.deleteUser (POST /api/auth/delete-user, src/server/auth.server.ts) does
// around removing the "user" row. Before it, `erasePerson` removes everything the app keeps about her, by her account
// and her address, the account row included, in one transaction; Better Auth's own delete of that row and her
// sessions then finds nothing, and does not fail. Her upload folders go after.
import { APIError } from "better-auth/api";
import type { DB } from "./db.ts";
import { erasePerson, eraseUploads } from "./erase-person.ts";
import { isAdmin } from "./guard.ts";

type DeletedUser = { id: string; email: string };

/** True when she signs in with a password (Google-only accounts have none and need a fresh session instead). */
export const hasPassword = (db: DB, userId: string) =>
  !!db.prepare("select 1 from account where userId = ? and providerId = 'credential' and password is not null").get(userId);

/** Before the row goes: admins can't delete themselves this way; then everything about her goes, in one transaction. */
export function beforeAccountDelete(db: DB, user: DeletedUser): void {
  if (isAdmin(db, user.id)) {
    throw new APIError("FORBIDDEN", { code: "ADMIN_CANNOT_DELETE", message: "An admin account can’t be deleted from here." });
  }
  erasePerson(db, { userId: user.id, email: user.email });
}

/** After the row is gone: her upload folders (portraits and logos, newsfeed photos). */
export function afterAccountDelete(user: DeletedUser): void {
  eraseUploads(user.id);
}
