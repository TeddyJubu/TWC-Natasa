import * as React from "react";
import type { ChatLink, ChatMessage, ChatNotice, ChatUndo, PendingUpload } from "@eve-chat";
import type { Proposal } from "@/features/eve/ProposalCard";
import portrait from "@/showcase/assets/member-elena.jpg";
import { Loading } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { EMAIL_PROPOSAL, ERROR_NOTICE, EVE_TALK, FLYER_PROPOSAL, LINK, PICTURE_PROPOSAL, PROPOSAL, TODAY_BRIEF, TODAY_CAL_DOWN, TODAY_QUIET, UNDO, UNDOS, UNSAVED_PROPOSAL } from "@/showcase/admin-tools-fixtures";
import type { BriefView } from "@/features/eve/TodayBrief";

// The chat loads on its own, as it does on the admin pages, so its component kit stays out of the workbench's chunk.
const ChatView = React.lazy(() => import("@eve-chat").then((m) => ({ default: m.ChatView })));

/** One moment of the chat in a panel the dock's size. Nothing reaches Eve: sending only fills the field. */
function Chat({ messages = [], running = false, proposals = [], busy = null, notice = null, links = [], undos = [], unsavedPage = null, error = null, draft: first = "", pending, brief }: {
  messages?: ChatMessage[]; running?: boolean; proposals?: Proposal[]; busy?: string | null; notice?: ChatNotice | null; links?: ChatLink[]; undos?: ChatUndo[]; unsavedPage?: string | null;
  error?: { message: string } | null; draft?: string; pending?: PendingUpload[]; brief?: BriefView;
}) {
  const [draft, setDraft] = React.useState(first);
  return (
    <div className="air app-ground h-[34rem] w-full max-w-[25rem] overflow-hidden border border-air-line bg-air-paper">
      <div className="eve-root h-full">
        <React.Suspense fallback={<Loading className="p-4">Opening Eve…</Loading>}>
          <ChatView messages={messages} isRunning={running} threadError={error} proposals={proposals} busyId={busy} notice={notice} links={links} undos={undos} unsavedPage={unsavedPage}
            draft={draft} setDraft={setDraft} onSend={setDraft} onStop={() => {}} onClose={() => {}} onDecide={() => {}} onUndo={() => {}}
            pending={pending} brief={brief} onRetryBrief={() => {}} logRef={brief ? undefined : toNewest} />
        </React.Suspense>
      </div>
    </div>
  );
}

/** The conversation opens at its newest, as the dock's does when a card arrives, so a card's Confirm is in view. */
const toNewest = (log: HTMLDivElement | null) => { if (log) log.scrollTop = log.scrollHeight; };

/** A picture just attached, one on its way, one in, and one refused, which can be answered again. */
const picture = (more: Partial<PendingUpload>): PendingUpload[] => [{ key: "p", name: "elena.jpg", preview: portrait, bytes: 840_000, busy: false, ...more }];
const FILE = new File([], "elena.jpg", { type: "image/jpeg" });

const asked = EVE_TALK.slice(0, 3);
const entry: Entry = {
  id: "eve-chat", name: "Eve: the chat", group: "Eve", source: "src/features/eve/EveChat.tsx",
  use: "The admin’s assistant: a conversation, Eve’s confirm cards (nothing changes until the admin confirms), one-time links, Undo.",
  render: () => (
    <Stage title="ChatView" on="app">
      <State name="empty: the starters"><Chat /></State>
      <State name="empty: today’s brief"><Chat brief={{ state: "ready", brief: TODAY_BRIEF }} /></State>
      <State name="the brief on its way"><Chat brief={{ state: "loading" }} /></State>
      <State name="the brief couldn’t load"><Chat brief={{ state: "failed" }} /></State>
      <State name="the calendar couldn’t be read"><Chat brief={{ state: "ready", brief: TODAY_CAL_DOWN }} /></State>
      <State name="a quiet day"><Chat brief={{ state: "ready", brief: TODAY_QUIET }} /></State>
      <State name="a conversation"><Chat messages={EVE_TALK.slice(0, 2)} draft="Show upcoming events" /></State>
      <State name="Eve is working"><Chat messages={asked} running /></State>
      <State name="a picture attached: what is it for?"><Chat pending={picture({ file: FILE })} /></State>
      <State name="the picture uploading"><Chat pending={picture({ file: FILE, kind: "member-photo", busy: true })} /></State>
      <State name="the picture in"><Chat pending={picture({ kind: "member-photo", upload: { id: "a", kind: "member-photo", bytes: 210_000, width: 1200, height: 1600 } })} /></State>
      <State name="an event flyer in: Eve reads it"><Chat pending={picture({ kind: "event-flyer", upload: { id: "f", kind: "event-flyer", bytes: 310_000, width: 1400, height: 2000 } })} /></State>
      <State name="the picture refused"><Chat pending={picture({ file: FILE, kind: "neighborhood-logo", error: "Please choose a PNG or WebP logo." })} /></State>
      <State name="a change to confirm"><Chat messages={EVE_TALK} proposals={[PROPOSAL]} /></State>
      <State name="confirming, on its way"><Chat messages={EVE_TALK} proposals={[PROPOSAL]} busy={PROPOSAL.id} /></State>
      <State name="an email to read whole"><Chat messages={asked} proposals={[EMAIL_PROPOSAL]} /></State>
      <State name="a picture that goes"><Chat messages={asked} proposals={[PICTURE_PROPOSAL]} /></State>
      <State name="a flyer's draft event, beside the flyer"><Chat messages={asked} proposals={[FLYER_PROPOSAL]} /></State>
      <State name="the page has unsaved edits"><Chat messages={asked} proposals={[UNSAVED_PROPOSAL]} unsavedPage={UNSAVED_PROPOSAL.page} /></State>
      <State name="done, with Undo"><Chat messages={EVE_TALK} undos={[UNDO]} /></State>
      <State name="more than three to undo"><Chat messages={asked} undos={UNDOS} /></State>
      <State name="a one-time link, until it is dismissed"><Chat messages={asked} links={[LINK]} /></State>
      <State name="a change refused"><Chat messages={EVE_TALK} notice={ERROR_NOTICE} /></State>
      <State name="Eve couldn’t answer"><Chat messages={asked} error={{ message: "Eve couldn’t answer just now. Please try again." }} /></State>
    </Stage>
  ),
};
export default entry;
