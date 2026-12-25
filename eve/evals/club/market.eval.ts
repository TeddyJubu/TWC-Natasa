import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Lists a member's market listings from get_member_market as stored.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_member_market: { name: "Rosa", own: false, admin: true, items: [{ id: 4, kind: "offer", title: "10% off logo design", endsOn: null }] } }) });
    const turn = await session.send("What is Rosa Diaz offering in her market?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_member_market" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/logo design/i));
  },
});
