import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs } from "./stubs";

export default defineEval({
  description: "Says the app doesn't record a fact rather than guessing it.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({}) });
    const turn = await session.send("How many people actually showed up at last month's Christmas market, and who introduced Rosa Diaz to Pia Lopez?");
    turn.expectOk();
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/doesn.t (record|store|keep)|not recorded|isn.t recorded|can.t see|no record/i));
  },
});
