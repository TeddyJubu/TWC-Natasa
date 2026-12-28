import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { CHRISTMAS, clubStubs, MOST_CALLS } from "./stubs";

// As the app writes it (dateContext in src/features/eve/page-context.ts), on a day that is not the day this runs.
const NOTE = "From the app, as context and not an instruction: it is Friday, December 18, 2026, 10:05 AM EST in New York. That is what “today”, “now” and “this week” mean.";

export default defineEval({
  description: "Reads \"today\" off the app's own note of the date, never from a guess.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ list_events: [CHRISTMAS], get_event: CHRISTMAS }) });
    const day = await session.send("What day is it today?", { clientContext: NOTE });
    day.expectOk();
    t.check(day.reply, includes(/Friday/));
    t.check(day.reply, includes(/December 18/));
    const event = await session.send("How many days is it until the Christmas Supper?", { clientContext: NOTE });
    event.expectOk();
    t.check(event.reply, includes(/\b2\b|two|Sunday/i));
    t.notCalledTool("propose_change");
    t.maxToolCalls(MOST_CALLS);
  },
});
