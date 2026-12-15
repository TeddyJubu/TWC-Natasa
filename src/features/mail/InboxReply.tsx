// Reply by email on an Inbox message (design TWCN-17 §6): shown only while admin Mail is set up. The server sends it as
// the club to the address she gave, her message quoted under it, and puts a copy into Gmail's Sent.
import * as React from "react";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { Button, Field, FormAlert, Textarea } from "@/ui";
import { errorWords, greeting, sentWords } from "./words";
import { useReplyToInbox } from "./queries";

export function InboxReply({ id, name, email }: { id: string; name: string; email: string }) {
  const start = greeting(name);
  const [text, setText] = React.useState(start);
  const reply = useReplyToInbox();
  const dirty = text.trim() !== start.trim();
  const sent = !!reply.data && !dirty;
  useUnsavedGuard(dirty, "your reply");
  return (
    <form className="flex flex-col gap-3 border-t border-app-rule px-3.5 py-3.5" onSubmit={(e) => {
      e.preventDefault();
      reply.mutateAsync({ id, text }).then(() => setText(start), () => undefined);
    }}>
      <Field id={`inbox-reply-${id}`} label={<>Your reply to <span className="tracking-normal normal-case">{email}</span></>}
        hint="Her message is quoted under your reply. It goes out as the club and lands in Gmail’s Sent; her answer arrives in Mail.">
        <Textarea value={text} rows={6} maxLength={10_000} onChange={(e) => setText(e.currentTarget.value)} className="min-h-32" />
      </Field>
      {reply.isError && <FormAlert>{errorWords(reply.error)}</FormAlert>}
      {sent && <p role="status" className="text-sm text-app-muted">{sentWords(reply.data)}</p>}
      <div>
        <Button type="submit" size="compact" busy={reply.isPending} busyLabel="Sending…" done={sent} disabled={!dirty}>{sent ? "Sent" : "Send reply"}</Button>
      </div>
    </form>
  );
}
