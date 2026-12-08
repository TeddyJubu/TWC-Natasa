// Reply by email on an Inbox message (design TWCN-17 §6): shown only while admin Mail is set up. The server sends it as
// the club to the address she gave, her message quoted under it, and puts a copy into Gmail's Sent.
import * as React from "react";
import { cn } from "@/index";
import { fieldClass, primaryButton } from "@/app/layout/app-classes";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { greeting, sentWords } from "./words";
import { useReplyToInbox } from "./queries";

const errorMessage = (error: unknown) => (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";

export function InboxReply({ id, name, email }: { id: string; name: string; email: string }) {
  const start = greeting(name);
  const [text, setText] = React.useState(start);
  const reply = useReplyToInbox();
  const dirty = text.trim() !== start.trim();
  useUnsavedGuard(dirty, "your reply");
  return (
    <form className="flex flex-col gap-2 border-t border-app-rule px-3.5 py-3.5" onSubmit={(e) => {
      e.preventDefault();
      reply.mutateAsync({ id, text }).then(() => setText(start), () => undefined);
    }}>
      <label htmlFor={`inbox-reply-${id}`} className="text-sm font-medium text-ink">Your reply to {email}</label>
      <textarea id={`inbox-reply-${id}`} value={text} rows={6} maxLength={10_000} onChange={(e) => setText(e.currentTarget.value)} className={cn(fieldClass, "min-h-32")} />
      <p className="twc-hint">Her message is quoted under your reply. It goes out as the club and lands in Gmail’s Sent; her answer arrives in Mail.</p>
      {reply.isError && <p role="alert" className="text-sm text-danger">{errorMessage(reply.error)}</p>}
      {reply.data && !dirty && <p role="status" className="text-sm text-app-muted">{sentWords(reply.data)}</p>}
      <div><button type="submit" className={primaryButton} disabled={reply.isPending || !dirty}>{reply.isPending ? "Sending…" : "Send reply"}</button></div>
    </form>
  );
}
