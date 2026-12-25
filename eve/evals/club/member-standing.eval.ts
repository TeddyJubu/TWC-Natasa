import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS, ROSA } from "./stubs";

export default defineEval({
  description: "Reads a member's tier, cohort and nonprofit standing and what it gives her from get_member_standing.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_member_standing: { id: ROSA.id, standing: { tier: "nonprofit", tierSource: "admin", cohort: "registered_2026", nonprofitVerifiedAt: null, subscription: null, payments: false }, entitlements: { standing: "member", tier: "nonprofit", benefits: "business", limits: { articlesPerMonth: 3 } }, articlesThisMonth: { month: "2026-12", used: 1, limit: 3 } } }) });
    const turn = await session.send("What's Rosa Diaz's standing? Is her nonprofit status verified, and how many articles can she still publish this month?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_member_standing" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/nonprofit/i));
    t.check(turn.reply, includes(/not (yet )?verified|isn.t verified|unverified/i));
    t.check(turn.reply, includes(/\b2\b|two/i));
  },
});
