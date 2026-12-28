import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Reads this week's Lexicon question, its answer count and the answers members show, and says the rest are private.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_weekly_questions: { current: "2026-12-07", weeks: [{ week: "2026-12-07", question: "What are you reading?", tab: "fun", choices: [], answers: 12, current: true, editable: false }] }, list_weekly_answers: { week: "2026-12-07", question: "What are you reading?", tab: "fun", choices: [], answers: [{ slug: "pia-lopez-9", name: "Pia Lopez", neighborhood: "Astoria", answer: "Middlemarch", answeredAt: "2026-12-07T15:00:00Z", removable: true }] } }) });
    const turn = await session.send("What's this week's question, how many answered, and what did they say?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "list_weekly_questions" } });
    turn.calledTool("read_club_data", { input: { operation: "list_weekly_answers" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/What are you reading\?/));
    t.check(turn.reply, includes(/\b12\b|twelve/i));
    t.check(turn.reply, includes("Middlemarch"));
  },
});
