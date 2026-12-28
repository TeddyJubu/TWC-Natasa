// Eve's server function: the brief her panel opens on. Its domain code starts with requireAdmin (today.server.ts).
import { createServerFn } from "@tanstack/react-start";

/** The "Today" brief, read when the chat opens. It never calls the model. */
export const todayBriefFn = createServerFn().handler(async () => {
  const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./today.server")]);
  return serve((c) => m.todayBrief(c));
});
