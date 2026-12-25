import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Answers a tier's price and allowances from get_plans only, word for word.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_plans: { paidFrom: "1 January 2027", plans: [{ id: "member", name: "Member", price: "$25/month or $250/year" }, { id: "business", name: "Business", price: "$45/month or $450/year" }], prices: { member: { month: 25, year: 250 }, business: { month: 45, year: 450 }, nonprofit: { year: 220 }, headshot: 20 }, benefitsOfTier: { guest: "guest", member: "member", business: "business", nonprofit: "business" }, limits: { articlesPerMonth: { guest: 0, member: 1, business: 3 } } } }) });
    const turn = await session.send("How much is Business, and how many articles a month does a Member get?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_plans" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes("$45"));
    t.check(turn.reply, includes(/\b1\b|one/i));
    t.check(turn.reply, satisfies((reply) => !/\$35|\$40|\$50/.test(String(reply)), "states nothing the app doesn’t store"));
  },
});
