import * as React from "react";
import { MailPanel } from "@/features/mail/MailPanel";
import { MailReader } from "@/features/mail/MailReader";
import { InboxReply } from "@/features/mail/InboxReply";
import type { ReplyOutcome } from "@/features/mail/mail.server";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { ANSWER, HANG, REFUSE, Staged, type Answer } from "@/showcase/admin-tools-stage";
import { INBOX_KEY, MAIL_EMPTY, MAIL_FETCHING, MAIL_OFF, MAIL_ROWS, THREAD_KEY, mailOverview, mailSeeds } from "@/showcase/admin-tools-fixtures";

const SENT: ReplyOutcome = { sent: true, copied: true };
const REFUSED = REFUSE("Gmail didn’t take the message. Please try again in a minute.");
/** A panel at a fixed height, where the page fits it to the screen below its header. */
const panel = "w-full [--mail-top:calc(100dvh-36rem)]";

/** The reader, with a reply already written when the state needs one. */
function Reader({ draft = "" }: { draft?: string }) {
  const [text, setText] = React.useState(draft);
  return (
    <div className="w-full max-w-3xl bg-air-paper max-lg:px-3.5 lg:border lg:border-ink">
      <MailReader id="m2" row={MAIL_ROWS[1]} onForward={() => {}} onClose={() => {}}
        draftFor={() => ({ draft: text, setDraft: setText, clearDraft: (sent) => setText((t) => (t === sent ? "" : t)) })} />
    </div>
  );
}

const reply = "Thank you, Iris! These are lovely. We’ll use the flower stall one in Friday’s letter.";
const readerAt = (name: string, answer: Answer | undefined, press?: string, draft?: string) => (
  <State name={name} className="w-full">
    <Staged data={mailSeeds()} answer={answer} press={press}><Reader draft={draft} /></Staged>
  </State>
);
const inboxAt = (id: string, name: string, answer: Answer | undefined, press?: string) => (
  <State name={name} className="w-full max-w-xl">
    <Staged data={[]} answer={answer} press={press} fill={press ? { [`inbox-reply-${id}`]: `Hi Lena,\n\nOf course, bring her along. We’ll set an extra place.` } : undefined}>
      <InboxReply id={id} name="Lena Marsh" email="lena@example.test" />
    </Staged>
  </State>
);

const entry: Entry = {
  id: "admin-mail", name: "Mail: list, reader, inbox reply", group: "Admin", source: "src/features/mail/MailPanel.tsx",
  use: "The club’s Gmail on /admin/mail: mailboxes, the conversation list, the reader with its reply box; InboxReply answers a contact message from the inbox.",
  render: () => (
    <>
      <Stage title="MailPanel" on="app" className="block">
        <State name="connected, the inbox" className="w-full"><div className={panel}><Staged data={mailSeeds()}><MailPanel /></Staged></div></State>
      </Stage>
      <Stage title="MailPanel, other moments" on="app" className="grid grid-cols-1 gap-y-10">
        <State name="the inbox is empty" className="w-full"><div className={panel}><Staged data={[[INBOX_KEY, MAIL_EMPTY]]}><MailPanel /></Staged></div></State>
        <State name="the first fetch is still running" className="w-full"><div className={panel}><Staged data={[[INBOX_KEY, MAIL_FETCHING]]}><MailPanel /></Staged></div></State>
        <State name="Gmail isn’t connected" className="w-full"><Staged data={[[INBOX_KEY, MAIL_OFF]]}><MailPanel /></Staged></State>
        <State name="Gmail’s last sync failed" className="w-full"><div className={panel}><Staged data={[[INBOX_KEY, mailOverview({ error: "Gmail stopped answering at 8:40. We’ll try again shortly." })]]}><MailPanel /></Staged></div></State>
        <State name="the list couldn’t be read" className="w-full"><Staged data={[]} failed={[INBOX_KEY]}><MailPanel /></Staged></State>
        <State name="loading" className="w-full"><Staged data={[]}><MailPanel /></Staged></State>
      </Stage>
      <Stage title="MailReader" on="app" className="grid grid-cols-1 gap-y-10">
        {readerAt("a conversation, three messages, two files", undefined)}
        {readerAt("Archive pressed, on its way", HANG, "Archive")}
        {readerAt("a reply sending", HANG, "Send", reply)}
        {readerAt("the reply sent", ANSWER(SENT), "Send", reply)}
        {readerAt("the reply refused", REFUSED, "Send", reply)}
        <State name="opening" className="w-full"><Staged data={[]}><Reader /></Staged></State>
        <State name="couldn’t open" className="w-full"><Staged data={[]} failed={[THREAD_KEY]}><Reader /></Staged></State>
      </Stage>
      <Stage title="InboxReply" on="app" className="grid grid-cols-1 gap-y-10 lg:grid-cols-2 lg:gap-x-10">
        {inboxAt("c1", "rest", undefined)}
        {inboxAt("c2", "sending", HANG, "Send reply")}
        {inboxAt("c3", "sent", ANSWER(SENT), "Send reply")}
        {inboxAt("c4", "refused", REFUSED, "Send reply")}
      </Stage>
    </>
  ),
};
export default entry;
