// "Report on her messages": what she says is sent, with the one message she names, to the team (`MessagesSite.report`).
// Nothing else of the conversation goes.
import * as React from "react";
import { refusedWords } from "@/app/refusal";
import { Button, Dialog, DialogClose, Field, Textarea } from "@/ui";
import { useController } from "./use-messages.ts";
import type { Message } from "./wire.ts";

const MAX_WHY = 500;

export function ReportDialog({ message, name, onClose, onDone }: { message: Message; name: string; onClose: () => void; onDone: () => void }) {
  const c = useController();
  const [why, setWhy] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!why.trim() || busy) return;
    setBusy(true); setError("");
    try {
      await c.site.report(message.id, why.trim());
      onDone();
    } catch (err) {
      setError(refusedWords(err, "We couldn’t send your report. Please try again."));
    } finally { setBusy(false); }
  }
  return (
    <Dialog
      open onClose={onClose} size="md" title="Report this message" busy={busy} error={error} onSubmit={(e) => void send(e)}
      description={`Tell the team what’s wrong with this message from ${name}. We send them this one message and what you write here, nothing else from your conversation.`}
      footer={<><DialogClose>Cancel</DialogClose><Button type="submit" size="compact" busy={busy} busyLabel="Sending…" disabled={!why.trim()}>Send report</Button></>}
    >
      <blockquote className="msg-quote"><p>{message.body}</p></blockquote>
      <Field label="What happened?" count={why.length} max={MAX_WHY}>
        <Textarea value={why} onChange={(e) => setWhy(e.target.value)} maxLength={MAX_WHY} rows={4} />
      </Field>
    </Dialog>
  );
}
