// DEMO=on only (absent, these addresses are 404): six made-up members, a session for any of them, a grant to open a
// conversation, and a reset that wipes and seeds a few friendly ones. It never touches a real account: it refuses to run
// over a database that holds an account id not beginning `demo-`.
import { sign } from "../../src/features/messages/token.ts";
import { Refusal } from "./errors.ts";
import * as store from "./store.ts";

export const DEMO_PREFIX = "demo-";

export type DemoPerson = { id: string; /** The catalogue number a grant is asked for with. */ number: number; name: string; area: string };

export const DEMO_PEOPLE: readonly DemoPerson[] = [
  { id: "demo-1", number: 1, name: "Maya Okonkwo", area: "North Brooklyn" },
  { id: "demo-2", number: 2, name: "Daniel Reyes-Park", area: "Western Queens" },
  { id: "demo-3", number: 3, name: "Priya Venkataraman", area: "Brownstone Brooklyn" },
  { id: "demo-4", number: 4, name: "Tomás Whitfield", area: "Uptown Manhattan" },
  { id: "demo-5", number: 5, name: "Amara Lindqvist", area: "Downtown Manhattan" },
  { id: "demo-6", number: 6, name: "Jules Abernathy-Cho", area: "North Brooklyn" },
];

export class DemoRefused extends Error {
  constructor() {
    super("The demo refuses to run: the database holds an account that isn't a demo member's.");
    this.name = "DemoRefused";
  }
}

export type DemoRoute = {
  method: string;
  path: RegExp;
  run: (c: { params: string[]; body: () => Promise<Record<string, unknown>> }) => Promise<unknown>;
};

const MIN = 60_000;
const HOUR = 60 * MIN;

function seeds(at: number): store.SeedConversation[] {
  return [
    {
      opener: "demo-1", other: "demo-2",
      messages: [
        { from: "demo-1", body: "Hi Daniel! I saw you're coming to the Thursday supper club too.", at: at - 5 * HOUR },
        { from: "demo-2", body: "I am! I'm bringing a lemon cake. Is that too much?", at: at - 5 * HOUR + 4 * MIN },
        { from: "demo-1", body: "Never too much. I'll save you a seat by the window.", at: at - 4 * HOUR },
      ],
      read: [{ account: "demo-1", upTo: 2 }, { account: "demo-2", upTo: 2 }],
    },
    {
      opener: "demo-3", other: "demo-1",
      messages: [
        { from: "demo-3", body: "Maya, your garden photos made my whole week.", at: at - 25 * MIN },
        { from: "demo-3", body: "Would you show me how you started the tomatoes?", at: at - 24 * MIN },
      ],
      read: [{ account: "demo-3", upTo: 1 }],
    },
    {
      opener: "demo-1", other: "demo-4",
      messages: [
        { from: "demo-1", body: "Thanks for the book recommendation, Tomás. I finished it on the train.", at: at - 3 * 24 * HOUR },
        { from: "demo-4", body: "Wonderful. Next month I'll lend you the sequel.", at: at - 3 * 24 * HOUR + 20 * MIN },
      ],
      read: [{ account: "demo-1", upTo: 1 }, { account: "demo-4", upTo: 1 }],
    },
    {
      opener: "demo-5", other: "demo-2",
      messages: [
        { from: "demo-5", body: "Welcome to the neighborhood, Daniel! Coffee sometime this week?", at: at - 2 * HOUR },
      ],
      read: [{ account: "demo-5", upTo: 0 }],
    },
    {
      opener: "demo-6", other: "demo-3",
      messages: [
        { from: "demo-6", body: "Are you going to the market on Saturday?", at: at - 26 * HOUR },
        { from: "demo-3", body: "Yes, around ten. I'll look for you by the flower stall.", at: at - 25 * HOUR },
        { from: "demo-6", body: "See you there.", at: at - 25 * HOUR + 2 * MIN },
      ],
      read: [{ account: "demo-6", upTo: 2 }, { account: "demo-3", upTo: 2 }],
    },
  ];
}

/** Before the first answer: refuse over real accounts, and seed a database with no conversation at all. */
export async function prepareDemo(ctx: store.Ctx): Promise<void> {
  if (await store.hasForeignAccounts(ctx, DEMO_PREFIX)) throw new DemoRefused();
  if ((await store.countConversations(ctx)) === 0) await store.replaceAllWith(ctx, seeds(ctx.now()));
}

const member = (v: unknown): DemoPerson => DEMO_PEOPLE.find((p) => p.id === v) ?? (() => { throw new Refusal("INVALID"); })();

export function demoRoutes(env: { ctx: store.Ctx; secret: string; now: () => number }): DemoRoute[] {
  return [
    { method: "GET", path: /^\/demo\/people$/, run: async () => ({ people: DEMO_PEOPLE }) },
    {
      method: "POST", path: /^\/demo\/session$/,
      run: async ({ body }) => {
        const as = member((await body()).as);
        return { token: sign(env.secret, { scope: "member", sub: as.id }, env.now()), me: as.id };
      },
    },
    {
      method: "POST", path: /^\/demo\/grant$/,
      run: async ({ body }) => {
        const { as, number } = await body();
        const from = member(as);
        const to = DEMO_PEOPLE.find((p) => p.number === number);
        if (!to || to.id === from.id) throw new Refusal("INVALID");
        return { grant: sign(env.secret, { scope: "open", sub: from.id, with: to.id }, env.now()) };
      },
    },
    {
      method: "POST", path: /^\/demo\/reset$/,
      run: async () => {
        // Checked again, since this wipes everything.
        if (await store.hasForeignAccounts(env.ctx, DEMO_PREFIX)) throw new DemoRefused();
        await store.replaceAllWith(env.ctx, seeds(env.ctx.now()));
        return { ok: true };
      },
    },
  ];
}
