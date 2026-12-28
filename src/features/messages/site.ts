// What the messages page needs from the place it is shown in: who she is, whom she may write to, and what to call them.
// The site answers with its server functions (site-client.ts); the service's own demo with six made-up members
// (messages/demo/). Types only (docs/agents/messages.md).

/** A member as the page draws her. `gone`: no longer here, or no longer hers to write to; her words stay readable. */
export type Person = { id: string; name: string; /** Her constellation's name, "" without one. */ area: string; image?: string; /** Her profile page, when she may open it. */ slug?: string; gone?: true };
/** A member to begin a conversation with, by catalogue number. */
export type Pick = { number: number; name: string; area: string; image?: string };

export type MessagesSite = {
  /** Where the service is and a fresh member token (TOKEN_SECONDS); asked again before it runs out and after a 401. */
  session: () => Promise<{ url: string; token: string; me: string }>;
  /** The people behind account ids she has a conversation with; an id it can't name comes back as gone. */
  people: (ids: string[]) => Promise<Person[]>;
  /** Members she may write to, by name; at most 20. */
  search: (words: string) => Promise<Pick[]>;
  /** A grant to open a conversation with this member (POST /v1/conversations takes it). */
  grant: (number: number) => Promise<{ grant: string }>;
  /** Sends one message she received to the team, with why. */
  report: (messageId: number, why: string) => Promise<void>;
};
