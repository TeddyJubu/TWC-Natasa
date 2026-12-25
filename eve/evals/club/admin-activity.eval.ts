import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Answers who did what from list_admin_activity, audit rows included, without inventing a record.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_admin_activity: { entries: [{ key: "l9", at: "2026-12-07T14:00:00Z", actor: "Natasa", text: "changed who an event is for" }, { key: "l8", at: "2026-12-07T13:00:00Z", actor: "The site", text: "named Rosa Diaz Star of the Month for December 2026" }], more: false } }) });
    const turn = await session.send("What happened in admin activity today?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "list_admin_activity" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/Natasa/));
    t.check(turn.reply, includes(/who an event is for/i));
  },
});
