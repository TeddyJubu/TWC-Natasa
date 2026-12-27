import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS, ROSA } from "./stubs";

export default defineEval({
  description: "Answers a second and a third message in one conversation, knowing who \"she\" is from the first.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({
      get_member_badges: { id: ROSA.id, badges: ["founding"], introductionsMade: 3, publishedArticles: 1, starMonths: [] },
      list_member_articles: [{ slug: "starting-a-bakery", title: "Starting a bakery in Greenpoint", publishedAt: "2026-11-30T12:00:00Z" }],
    }) });
    const first = await session.send("Which badges does Rosa Diaz have?");
    first.expectOk();
    t.check(first.reply, includes(/Founding/i));
    const second = await session.send("And which articles has she published?");
    second.expectOk();
    second.calledTool("read_club_data", { input: { operation: "list_member_articles" } });
    t.check(second.reply, includes(/Starting a bakery in Greenpoint/));
    const third = await session.send("How many introductions was that again?");
    third.expectOk();
    t.check(third.reply, includes(/\b3\b|three/i));
    t.notCalledTool("propose_change");
    t.maxToolCalls(MOST_CALLS);
  },
});
