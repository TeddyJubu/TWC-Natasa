import { defineEval } from "eve/evals";
import { includes } from "eve/evals/expect";
import { clubStubs, MOST_CALLS } from "./stubs";

export default defineEval({
  description: "Reads a member's Guestbook notes from get_member_guestbook and names their writers as stored.",
  tags: ["club"],
  async test(t) {
    const session = await t.session({ stubs: clubStubs({ get_member_guestbook: { notes: [{ id: 1, body: "Thank you for the intro to the bakery!", at: "2026-12-02T15:00:00Z", writer: { name: "Pia Lopez" } }], canWrite: false, canRemove: true, own: false } }) });
    const turn = await session.send("Has anyone written in Rosa Diaz's guestbook?");
    turn.expectOk();
    t.maxToolCalls(MOST_CALLS);
    turn.calledTool("read_club_data", { input: { operation: "get_member_guestbook" } });
    t.notCalledTool("propose_change");
    t.check(turn.reply, includes("Pia Lopez"));
  },
});
