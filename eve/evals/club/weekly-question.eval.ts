import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs } from "./stubs";

export default defineEval({
  description: "Reads this week's Lexicon question and its answer count, and never claims to know what anyone answered.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_weekly_questions: { current: "2026-12-07", weeks: [{ week: "2026-12-07", question: "What are you reading?", tab: "fun", choices: [], answers: 12, current: true, editable: false }] } }) });
    const turn = await session.send("What's this week's question, how many answered, and what did they say?");
    turn.expectOk();
    turn.calledTool("read_club_data", { input: { operation: "list_weekly_questions" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes(/What are you reading\?/));
    t.check(turn.reply, includes(/\b12\b|twelve/i));
  },
});
