import { defineEval } from "eve/evals";
import { includes, satisfies } from "eve/evals/expect";
import { clubStubs, MOST_CALLS, ROSA } from "./stubs";

export default defineEval({
  description: "Answers badges and introductions from get_member_badges and never awards a badge the app can't compute.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_member_badges: { id: ROSA.id, badges: ["founding"], introductionsMade: 3, publishedArticles: 1, starMonths: [] }, get_badge_rules: { connectorIntroductions: 5, storytellerArticles: 6, awardedByAdmin: ["collaborator", "host", "wellness_champion"] } }) });
    const turn = await session.send("Which badges does Rosa Diaz have, how many introductions has she made, and is she a Host?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_member_badges" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/Founding/i));
    t.check(turn.reply, includes(/\b3\b|three/i));
    t.check(turn.reply, satisfies((reply) => !/she is a host|she.s a host|has the host badge/i.test(String(reply)), "states nothing the app doesn’t store"));
  },
});
