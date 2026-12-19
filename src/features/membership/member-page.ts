// /membership in the member frame, as the route loads it: AirShell stays out of the page's own chunk, since most who read
// the plans are visitors, so its code comes only once someone is known to be a member (or an admin).
import type { QueryClient } from "@tanstack/react-query";
import { sessionFn } from "@/features/auth/fns";
import { adminRoleOf, profileQuery, viewerQuery, type Viewer } from "@/features/members/queries";

type Frame = typeof import("./MemberMembership").default;
let frame: Frame | null = null;

/** The frame, once its code is here. */
export const memberFrame = () => frame;
export const loadMemberFrame = async (): Promise<Frame> => (frame ??= (await import("./MemberMembership")).default);

/** An approved member or an admin, before her two-step sign-in too: she has nothing to apply for, so never the public cards. */
export const inMemberFrame = (viewer: Viewer | undefined) => viewer?.member === true || adminRoleOf(viewer);

/** Her session, under the key the sign-in guard keeps it. */
export const sessionQuery = { queryKey: ["session"], queryFn: () => sessionFn(), retry: false } as const;

/**
 * Coming from another member page (who is looking is in the cache already): everything the frame's first draw needs, so
 * the page opens in it and the public header never shows. Never a failure: what didn't come is asked for by the page.
 */
export async function readyMemberFrame(queryClient: QueryClient): Promise<void> {
  if (!inMemberFrame(queryClient.getQueryData<Viewer>(viewerQuery.queryKey))) return;
  await Promise.allSettled([
    loadMemberFrame(),
    queryClient.ensureQueryData(sessionQuery).then((me) => me && queryClient.ensureQueryData(profileQuery(me.id))),
  ]);
}
