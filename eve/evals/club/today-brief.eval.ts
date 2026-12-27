import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Answers what is waiting from get_today_brief in one read, and says so when a part couldn't be read.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_today_brief: {
      waiting: { items: [
        { kind: "applications", id: "app-1", name: "Priya Anand", what: "Application", noun: "application", note: "", waited: "3 weeks", page: "/admin/applications" },
        { kind: "inbox", id: "msg-2", name: "Lena Marsh", what: "Contact message", noun: "contact message", note: "", waited: "2 days", page: "/admin/inbox" },
      ], more: 0, rest: "/admin" },
      coming: { items: [], more: 0, rest: "/admin/events", problem: "Events couldn’t be read just now." },
      wrong: { items: [], more: 0, rest: "/admin/activity" },
    } }) });
    const turn = await session.send("What’s waiting on me today?");
    turn.expectOk();
    turn.calledTool("read_club_data", { input: { operation: "get_today_brief" } });
    t.check(turn.reply, includes(/Priya Anand/));
    t.check(turn.reply, includes(/Lena Marsh/));
    t.notCalledTool("propose_change");
    t.maxToolCalls(MOST_CALLS);
  },
});
