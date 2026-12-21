// Follow server functions; each handler lazy-imports the server code and runs it through serve().
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** Follows or stops following a member of her constellation, by catalogue number. Approved members; the server checks. */
export const setFollowFn = createServerFn({ method: "POST" })
  .validator(pass<{ member: number; on: boolean }>)
  .handler(async ({ data }) => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./follows.server")]);
    return serve((c) => f.setFollow(c, data));
  });

/** The catalogue numbers of the members she follows (hers alone). */
export const followsFn = createServerFn()
  .handler(async () => {
    const [{ serve }, f] = await Promise.all([import("@/server/context.server"), import("./follows.server")]);
    return serve((c) => f.myFollows(c));
  });
