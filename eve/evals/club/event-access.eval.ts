import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { CHRISTMAS, clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Says who an event is for, paid at the door, from its access, with prices as written.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_events: { events: [CHRISTMAS], total: 1 }, get_event: CHRISTMAS }) });
    const turn = await session.send("Who is the Christmas Supper for, and how do people pay?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: /^(get_event|list_events)$/ } }); // both give an event's access
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes("$30"));
    t.check(turn.reply, includes("$45"));
    t.check(turn.reply, includes(/door/i));
    // "No online sales" is right, so a sentence that denies it passes.
    const claims = (reply: unknown) => String(reply).split(/[.;\n]|—/).filter((part) => !/\b(no|not|nothing|none|never|nobody|without|rather than|instead of)\b|n[’']t\b/i.test(part)).join("\n");
    t.check(turn.reply, satisfies((reply) => !/online|(by|credit|debit|bank) card|stripe|checkout/i.test(claims(reply)), "states nothing the app doesn’t store"));
  },
});
