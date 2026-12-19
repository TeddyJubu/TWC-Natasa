import { queryOptions } from "@tanstack/react-query";
import type { MemberProfile } from "@/index";
import { viewerFn } from "@/features/auth/fns";
import type { Viewer } from "@/features/auth/viewer.server";
import { pinlessOn } from "@/app/site-preview";
import { directoryFn, introsFn, ownProfileFn } from "./fns";

export type { MemberPage, Profile, ProfileData } from "./members.server";
export { memberSlug } from "./map";
export type { Viewer } from "@/features/auth/viewer.server";

/** Approved, listed members with portrait and logo URLs (members and admins; the server checks). */
export const directoryQuery = queryOptions({
  queryKey: ["directory"],
  queryFn: (): Promise<MemberProfile[]> => directoryFn(),
});

/**
 * Who is looking: signed out, signed in but not approved, an approved member, and/or an admin. The server answers
 * for this session only; `admin` only shapes the UI, every admin server function checks again.
 */
export const viewerQuery = queryOptions({
  queryKey: ["viewer"],
  // On the open home without the PIN (pinlessOn): signed out, without asking (the function is behind the PIN).
  queryFn: (): Promise<Viewer> => (pinlessOn() ? Promise.resolve({ signedIn: false, member: false, admin: false, declined: false }) : viewerFn()),
});

/** She holds the admin role, proven by two-step sign-in or not yet: only chooses what is drawn, never what she may do. */
export const adminRoleOf = (viewer: Viewer | undefined) => viewer?.admin === true || viewer?.secondFactor !== undefined;

/** The step an admin account still has to take before her role counts ("on" is the proven one); nobody else carries `secondFactor`. */
export const proofNeeded = (viewer: Viewer | undefined) => (viewer?.secondFactor === "on" ? undefined : viewer?.secondFactor);

/** Her own profile with image URLs (keyed by her id; the server reads the session, never a passed id). */
export const profileQuery = (userId: string) =>
  queryOptions({
    queryKey: ["profile", userId],
    queryFn: () => ownProfileFn(),
  });

/**
 * Up to four approved, listed members, same neighborhood first (T15). Without a neighborhood there is no "same"
 * to ask for, so the first four from anywhere.
 */
export const introsQuery = (userId: string, neighborhood: string | null) =>
  queryOptions({
    queryKey: ["intros", userId, neighborhood],
    queryFn: (): Promise<MemberProfile[]> => introsFn({ data: { neighborhood } }),
  });
