import * as React from "react";
import { ComposeDialog } from "@/features/mail/MailCompose";
import type { ComposeDraft, ComposeWhat } from "@/features/mail/drafts";
import type { ForwardOutcome, ReplyOutcome } from "@/features/mail/mail.server";
import { Button } from "@/ui";
import { Stage, State, type Entry } from "@/showcase/library-kit";
import { ANSWER, HANG, REFUSE, Staged, type Answer } from "@/showcase/admin-tools-stage";
import { CLUB_ADDRESSES } from "@/showcase/admin-tools-fixtures";

const WRITTEN: ComposeDraft = {
  from: "", to: "lena@example.test", cc: "", subject: "Thursday’s supper",
  text: "Hi Lena,\n\nOf course, bring her along. We’ll set an extra place.\n\nSee you Thursday!",
};
const FORWARD: ComposeWhat = { kind: "forward", subject: "Photos from the market morning", id: "m2", from: "Iris Okafor <iris@example.test>", at: "2026-12-14T17:20:00.000Z", sendsAs: "info@club.example.test" };
const SENT: ReplyOutcome = { sent: true, copied: true };

/** A button that opens the composer in one moment: the dialog is modal, so each one opens alone. */
function Opens({ label, what = { kind: "compose" }, senders = CLUB_ADDRESSES, kept, answer, press }: {
  label: string; what?: ComposeWhat; senders?: string[]; kept?: ComposeDraft; answer?: Answer; press?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="compact" onClick={() => setOpen(true)}>{label}</Button>
      {open && (
        <Staged data={[]} answer={answer} press={press}>
          <ComposeDialog what={what} senders={senders} kept={kept} onClose={() => setOpen(false)} />
        </Staged>
      )}
    </>
  );
}

const entry: Entry = {
  id: "admin-mail-compose", name: "Mail: Compose and Forward", group: "Admin", source: "src/features/mail/MailCompose.tsx",
  use: "Write a new message from a club address, or forward one with a note; it keeps an unsent draft and says what Gmail did with it.",
  render: () => (
    <Stage title="ComposeDialog" on="app">
      <State name="blank, three club addresses"><Opens label="New message" /></State>
      <State name="one club address"><Opens label="New message, one sender" senders={CLUB_ADDRESSES.slice(0, 1)} /></State>
      <State name="addresses that aren’t"><Opens label="Wrong addresses" kept={{ ...WRITTEN, to: "lena@example", cc: "june at example" }} press="Send" /></State>
      <State name="sending"><Opens label="Sending" kept={WRITTEN} answer={HANG} press="Send" /></State>
      <State name="sent"><Opens label="Sent" kept={WRITTEN} answer={ANSWER(SENT)} press="Send" /></State>
      <State name="sent, the copy to Sent missed"><Opens label="Sent, no copy" kept={WRITTEN} answer={ANSWER({ sent: true, copied: false })} press="Send" /></State>
      <State name="refused"><Opens label="Refused" kept={WRITTEN} answer={REFUSE("Gmail didn’t take the message. Please try again in a minute.")} press="Send" /></State>
      <State name="Forward, with a note"><Opens label="Forward" what={FORWARD} kept={{ ...WRITTEN, subject: "", text: "Iris’s photos for Friday’s letter." }} /></State>
      <State name="Forward sent, two files"><Opens label="Forward sent" what={FORWARD} kept={{ ...WRITTEN, subject: "" }} answer={ANSWER({ ...SENT, attachments: 2 } satisfies ForwardOutcome)} press="Forward" /></State>
    </Stage>
  ),
};
export default entry;
