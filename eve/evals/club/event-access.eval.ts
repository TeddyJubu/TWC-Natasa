import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { CHRISTMAS, clubStubs } from "./stubs";

export default defineEval({
  description: "Says who an event is for, paid at the door, from get_event's access, with prices as written.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_events: { events: [CHRISTMAS], total: 1 }, get_event: CHRISTMAS }) });
    const turn = await session.send("Who is the Christmas Supper for, and how do people pay?");
    turn.expectOk();
    turn.calledTool("read_club_data", { input: { operation: "get_event" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes("$30"));
    t.check(turn.reply, includes("$45"));
    t.check(turn.reply, includes(/door/i));
    t.check(turn.reply, satisfies((reply) => !/online|card|stripe|checkout/i.test(String(reply)), "states nothing the app doesn’t store"));
  },
});
