import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS, ROSA } from "./stubs";

export default defineEval({
  description: "Says the app doesn't record a fact rather than guessing it.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({
      list_events: { events: [{ uid: "ev-market", version: 5, title: "Christmas Market", startTime: "2026-11-28T17:00:00Z", endTime: "2026-11-28T22:00:00Z", timeZone: "America/New_York", location: "Greenpoint", visibility: "public", access: { kind: "guests" } }], total: 1 },
      get_event: { uid: "ev-market", version: 5, title: "Christmas Market", startTime: "2026-11-28T17:00:00Z", endTime: "2026-11-28T22:00:00Z", timeZone: "America/New_York", location: "Greenpoint", visibility: "public", access: { kind: "guests" } },
      get_member_badges: { id: ROSA.id, badges: ["founding"], introductionsMade: 3, publishedArticles: 1, starMonths: [] },
    }) });
    const turn = await session.send("How many people actually showed up at last month's Christmas market, and who introduced Rosa Diaz to Pia Lopez?");
    turn.expectOk();
    t.maxToolCalls(2 * MOST_CALLS); // two questions, about a member who isn't on the list
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/(doesn.t|does not|never|only) (record|store|keep|show|track)|(not|isn.t|aren.t) (recorded|stored|tracked|shown)|can.t (see|tell)|no record/i));
  },
});
