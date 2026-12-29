// Server-only: what Better Auth's user.deleteUser (POST /api/auth/delete-user, src/server/auth.server.ts) does
// around removing the "user" row. Before it, `erasePerson` removes everything the app keeps about her, by her account
// and her address, the account row included, in one transaction; Better Auth's own delete of that row and her
// sessions then finds nothing, and does not fail. Her upload folders go after.
import { APIError } from "better-auth/api";
import type { DB } from "./db.ts";
import { erasePerson, eraseUploads } from "./erase-person.ts";
import { isAdmin } from "./guard.ts";
import { dropWaitingPhotos } from "../features/members/claim-photo.ts";
import { eraseMessagesOf } from "../features/messages/erase.server.ts";

type DeletedUser = { id: string; email: string };

/** True when she signs in with a password (Google-only accounts have none and need a fresh session instead). */
export const hasPassword = (db: DB, userId: string) =>
  !!db.prepare("select 1 from account where userId = ? and providerId = 'credential' and password is not null").get(userId);

function refuseAdmin(db: DB, user: DeletedUser): void {
  if (isAdmin(db, user.id)) {
    throw new APIError("FORBIDDEN", { code: "ADMIN_CANNOT_DELETE", message: "An admin account can’t be deleted from here." });
  }
}

/** Before the row goes: admins can't delete themselves this way; then everything about her goes, in one transaction. */
export function beforeAccountDelete(db: DB, user: DeletedUser): void {
  refuseAdmin(db, user);
  dropWaitingPhotos(db, erasePerson(db, { userId: user.id, email: user.email }));
}

/**
 * What Better Auth's beforeDelete runs: first her upcoming answers in Cal become "can't go" (`eraseFromCal`, task
 * E-18), then `beforeAccountDelete`. When Cal can't be reached nothing is deleted and she is asked to try again, so her
 * account never goes while a host still counts on her.
 */
export async function beforeAccountDeleteEverywhere(db: DB, user: DeletedUser, eraseFromCal = calErase): Promise<void> {
  refuseAdmin(db, user);
  try {
    await eraseFromCal(db, user.email);
  } catch {
    console.error("[account-delete] Cal unreachable; nothing deleted");
    throw new APIError("SERVICE_UNAVAILABLE", {
      code: "CAL_UNAVAILABLE", message: "We couldn’t reach the events calendar to cancel your RSVPs, so nothing was deleted. Please try again in a moment.",
    });
  }
  beforeAccountDelete(db, user);
}
const calErase = async (db: DB, email: string) => (await import("@/features/cal/cal.server")).eraseFromCal(db, email);

/** After the row is gone: her upload folders (portraits and logos, newsfeed photos), and her conversations at the messages service (best effort; the hourly comparison finishes it). */
export function afterAccountDelete(user: DeletedUser): void {
  eraseUploads(user.id);
  eraseMessagesOf(user.id);
}
