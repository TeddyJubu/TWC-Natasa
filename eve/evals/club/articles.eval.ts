import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Lists a member's published articles from list_member_articles.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_member_articles: [{ slug: "starting-a-bakery", title: "Starting a bakery in Greenpoint", publishedAt: "2026-11-30T12:00:00Z" }] }) });
    const turn = await session.send("Which articles has Rosa Diaz published?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "list_member_articles" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/Starting a bakery in Greenpoint/));
  },
});
