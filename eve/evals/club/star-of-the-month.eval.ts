import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { ROSA, clubStubs } from "./stubs";

export default defineEval({
  description: "Names the Star of the Month from list_stars_of_the_month.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_stars_of_the_month: [{ month: "2026-12", id: ROSA.id, name: "Rosa Diaz", catalogueNumber: 7 }] }) });
    const turn = await session.send("Who is this month's Star of the Month?");
    turn.expectOk();
    turn.calledTool("read_club_data", { input: { operation: "list_stars_of_the_month" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes("Rosa Diaz"));
  },
});
