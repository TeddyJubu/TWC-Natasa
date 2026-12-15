import * as React from "react";
import type { ChatMessage, ChatNotice, ChatUndo } from "@eve-chat";
import type { Proposal } from "@/features/eve/ProposalCard";
import { Loading } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { ERROR_NOTICE, EVE_TALK, LINK_NOTICE, PROPOSAL, UNDO } from "@/showcase/admin-tools-fixtures";

// The chat loads on its own, as it does on the admin pages, so its component kit stays out of the workbench's chunk.
const ChatView = React.lazy(() => import("@eve-chat").then((m) => ({ default: m.ChatView })));

/** One moment of the chat in a panel the dock's size. Nothing reaches Eve: sending only fills the field. */
function Chat({ messages = [], running = false, proposals = [], busy = null, notice = null, undos = [], error = null, draft: first = "" }: {
  messages?: ChatMessage[]; running?: boolean; proposals?: Proposal[]; busy?: string | null; notice?: ChatNotice | null; undos?: ChatUndo[];
  error?: { message: string } | null; draft?: string;
}) {
  const [draft, setDraft] = React.useState(first);
  return (
    <div className="air app-ground h-[34rem] w-[min(25rem,calc(100vw-2.5rem))] overflow-hidden border border-air-line bg-air-paper">
      <div className="eve-root h-full">
        <React.Suspense fallback={<Loading className="p-4">Opening Eve…</Loading>}>
          <ChatView messages={messages} isRunning={running} threadError={error} proposals={proposals} busyId={busy} notice={notice} undos={undos}
            draft={draft} setDraft={setDraft} onSend={setDraft} onStop={() => {}} onClose={() => {}} onDecide={() => {}} onUndo={() => {}}
            logRef={toNewest} />
        </React.Suspense>
      </div>
    </div>
  );
}

/** The conversation opens at its newest, as the dock's does when a card arrives, so a card's Confirm is in view. */
const toNewest = (log: HTMLDivElement | null) => { if (log) log.scrollTop = log.scrollHeight; };

const asked = EVE_TALK.slice(0, 3);
const entry: Entry = {
  id: "eve-chat", name: "Eve: the chat", group: "Eve", source: "src/features/eve/EveChat.tsx",
  use: "The admin’s assistant: a conversation, Eve’s confirm cards (nothing changes until the admin confirms), one-time links, Undo.",
  render: () => (
    <Stage title="ChatView" on="app">
      <State name="empty: the starters"><Chat /></State>
      <State name="a conversation"><Chat messages={EVE_TALK.slice(0, 2)} draft="Show upcoming events" /></State>
      <State name="Eve is working"><Chat messages={asked} running /></State>
      <State name="a change to confirm"><Chat messages={EVE_TALK} proposals={[PROPOSAL]} /></State>
      <State name="confirming, on its way"><Chat messages={EVE_TALK} proposals={[PROPOSAL]} busy={PROPOSAL.id} /></State>
      <State name="done, with Undo"><Chat messages={EVE_TALK} undos={[UNDO]} /></State>
      <State name="a one-time link"><Chat messages={asked} notice={LINK_NOTICE} /></State>
      <State name="a change refused"><Chat messages={EVE_TALK} notice={ERROR_NOTICE} /></State>
      <State name="Eve couldn’t answer"><Chat messages={asked} error={{ message: "Eve couldn’t answer just now. Please try again." }} /></State>
    </Stage>
  ),
};
export default entry;
