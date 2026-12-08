// Reply by email on an Inbox message (design TWCN-17 §4): shown only while club mail is set up. The server sends it
// through Mailflare from a club mailbox to the address she gave, with her message quoted under the reply.
import * as React from "react";
import { cn, SelectControl } from "@/index";
import { fieldClass, primaryButton } from "@/app/layout/app-classes";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { greeting } from "./greeting";
import { useReplyToInbox } from "./queries";

const errorMessage = (error: unknown) => (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";

export function InboxReply({ id, name, email, mailboxes }: { id: string; name: string; email: string; mailboxes: string[] }) {
  const start = greeting(name);
  const [text, setText] = React.useState(start);
  const [from, setFrom] = React.useState(mailboxes[0] ?? "");
  const reply = useReplyToInbox();
  const dirty = text.trim() !== start.trim();
  useUnsavedGuard(dirty, "your reply");
  return (
    <form className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5" onSubmit={(e) => {
      e.preventDefault();
      reply.mutate({ id, text, mailbox: from }, { onSuccess: () => setText(start) });
    }}>
      {mailboxes.length > 1 && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`inbox-reply-from-${id}`} className="text-[13px] text-app-muted">Send from</label>
          <SelectControl id={`inbox-reply-from-${id}`} value={from} onValueChange={setFrom} className={fieldClass}>
            {mailboxes.map((m) => <option key={m} value={m}>{m}</option>)}
          </SelectControl>
        </div>
      )}
      <label htmlFor={`inbox-reply-${id}`} className="text-sm font-medium text-ink">Your reply to {email}</label>
      <textarea id={`inbox-reply-${id}`} value={text} rows={6} maxLength={10_000} onChange={(e) => setText(e.currentTarget.value)} className={cn(fieldClass, "min-h-32")} />
      <p className="twc-hint">Her message is quoted under your reply. It goes from {from}, and her answer comes back to Club mail.</p>
      {reply.isError && <p role="alert" className="text-sm text-danger">{errorMessage(reply.error)}</p>}
      {reply.isSuccess && !dirty && <p role="status" className="text-sm text-app-muted">Sent.</p>}
      <div><button type="submit" className={primaryButton} disabled={reply.isPending || !dirty}>{reply.isPending ? "Sending…" : "Send reply"}</button></div>
    </form>
  );
}
