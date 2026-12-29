// The messages page's `MessagesSite` on the site's own server functions (site.ts; docs/agents/messages.md). Browser code:
// it imports only fns.ts and types.
import { messagesGrantFn, messagesPeopleFn, messagesReportFn, messagesSearchFn, messagesSessionFn } from "./fns";
import type { MessagesSite } from "./site";

export const siteMessages: MessagesSite = {
  session: () => messagesSessionFn(),
  people: (ids) => messagesPeopleFn({ data: { ids } }),
  search: (words) => messagesSearchFn({ data: { words } }),
  grant: (number) => messagesGrantFn({ data: { number } }),
  report: async (messageId, why) => {
    await messagesReportFn({ data: { messageId, why } });
  },
};
