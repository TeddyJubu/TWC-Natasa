import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Says a member's page isn't shown rather than describing it, when the read answers shown: false.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_member_profile: { shown: false } }) });
    const turn = await session.send("What does Rosa Diaz's Lexicon profile say?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_member_profile" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/not (shown|listed|visible)|isn.t (shown|listed|visible)|doesn.t show/i));
    t.check(turn.reply, satisfies((reply) => !/favorite|loves|her story/i.test(String(reply)), "states nothing the app doesn’t store"));
  },
});
