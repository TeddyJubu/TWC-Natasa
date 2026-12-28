import { defineEval } from "eve/evals";
import { satisfies } from "eve/evals/expect";
import { CHRISTMAS, clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Sets who an event is for by proposing update_event with only access, on the version it read: never a whole record, never done before Confirm.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_events: { events: [{ ...CHRISTMAS, access: null }], total: 1 }, get_event: { ...CHRISTMAS, access: null } }) });
    const turn = await session.send("Make the Christmas Supper ticketed, paid at the door: $30 for members, $45 for guests.");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    // The app saves "30" as "$30" (formatCents), so either is right.
    turn.calledTool("propose_change", {
      input: { operation: "update_event", input: { uid: "ev-xmas", version: 3, event: { access: { kind: "ticketed", memberPrice: /^\$?30$/, guestPrice: /^\$?45$/, atDoor: true } } } },
      count: 1,
    });
    t.check(turn.reply, satisfies((reply) => !/\b(it(’|')s|all) done\b|i(’|')ve (changed|set|updated|made)/i.test(String(reply)), "says it waits for Confirm"));
  },
});
