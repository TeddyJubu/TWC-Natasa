// Messages' server functions; each handler lazy-imports the server code and runs it through serve() (docs/agents/messages.md).
import { createServerFn } from "@tanstack/react-start";

const pass = <T,>(input: unknown) => input as T;

/** The service's address, her fresh member token and her account id. Approved members and admins with the feature; the server checks. */
export const messagesSessionFn = createServerFn()
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.session(c));
  });

/** The people behind account ids she has a conversation with (a stranger's id comes back as gone). */
export const messagesPeopleFn = createServerFn({ method: "POST" })
  .validator(pass<{ ids: string[] }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.people(c, data));
  });

/** Members she may write to, by name. */
export const messagesSearchFn = createServerFn({ method: "POST" })
  .validator(pass<{ words: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.search(c, data));
  });

/** A grant to begin a conversation with the member of a catalogue number. */
export const messagesGrantFn = createServerFn({ method: "POST" })
  .validator(pass<{ number: number }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.grant(c, data));
  });

/** Reports one message she received to the team, with why. */
export const messagesReportFn = createServerFn({ method: "POST" })
  .validator(pass<{ messageId: number; why: string }>)
  .handler(async ({ data }) => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.report(c, data));
  });

/** How many conversations have something unread, or null (no badge) when the service doesn't answer in time. */
export const messagesUnreadFn = createServerFn()
  .handler(async () => {
    const [{ serve }, m] = await Promise.all([import("@/server/context.server"), import("./messages.server")]);
    return serve((c) => m.unread(c));
  });
