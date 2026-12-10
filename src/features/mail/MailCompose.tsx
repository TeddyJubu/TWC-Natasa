// Admin Mail's Compose and Forward: a new message from the club's address, or a club message passed on with its
// attachments. No confirm, as replies have none; the outcome is said in words, and a sent message is never offered again.
import * as React from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { Icon } from "@/app/layout/icons";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { useComposeMail, useForwardMail } from "./queries";
import { forwardWords, sentWords } from "./words";

export type ComposeWhat = { kind: "compose" } | { kind: "forward"; id: string; subject: string };

const errorMessage = (error: unknown) => (error as { message?: string } | null)?.message || "Something went wrong. Please try again.";
const label = "text-[13px] font-semibold text-ink";

export function ComposeDialog({ what, onClose }: { what: ComposeWhat; onClose: () => void }) {
  const forward = what.kind === "forward";
  const [to, setTo] = React.useState("");
  const [cc, setCc] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [text, setText] = React.useState("");
  const [done, setDone] = React.useState<string | null>(null);
  const compose = useComposeMail();
  const pass = useForwardMail();
  const send = forward ? pass : compose;
  const dirty = !done && [to, cc, subject, text].some((v) => v.trim() !== "");
  useUnsavedGuard(dirty, "your message");
  const ready = to.trim() !== "" && (forward || (subject.trim() !== "" && text.trim() !== ""));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const copies = cc.trim() ? { cc: cc.trim() } : {};
    const sent = what.kind === "forward"
      ? pass.mutateAsync({ id: what.id, to: to.trim(), ...copies, text }).then(forwardWords)
      : compose.mutateAsync({ to: to.trim(), ...copies, subject, text }).then(sentWords);
    sent.then(setDone, () => undefined);
  };
  const title = forward ? `Forward “${what.subject}”` : "New message";
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(600px,calc(100vw-32px))] overflow-y-auto rounded-air-card bg-air-paper p-6 text-left font-sans text-air-navy shadow-air-menu backdrop:bg-black/50">
        <div className="flex items-start justify-between gap-3">
          <DialogTitle className="font-display text-[28px]/[1.1] break-words">{title}</DialogTitle>
          <DialogClose aria-label="Close" className="air-icon-btn shrink-0 text-ink"><Icon name="x" className="size-5" /></DialogClose>
        </div>
        <DialogDescription className="mt-2 text-[15px]/[1.5] text-air-muted">
          {forward
            ? "Your note goes first, then the message itself with its attachments. It goes out as the club and lands in Gmail’s Sent."
            : "It goes out as the club and lands in Gmail’s Sent. Separate addresses with commas."}
        </DialogDescription>
        {done
          ? (
            <div className="mt-5 flex flex-col gap-4">
              <p role="status" className="text-[15px] text-ink">{done}</p>
              <div className="flex justify-end"><DialogClose className={primaryButton}>Done</DialogClose></div>
            </div>
          )
          : (
            <form className="mt-5 flex flex-col gap-4" onSubmit={submit}>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-to" className={label}>To</label>
                <input id="mail-compose-to" value={to} onChange={(e) => setTo(e.currentTarget.value)} autoComplete="off" inputMode="email" required
                  placeholder="name@example.com, another@example.com" className={fieldClass} />
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-cc" className={label}>Cc</label>
                <input id="mail-compose-cc" value={cc} onChange={(e) => setCc(e.currentTarget.value)} autoComplete="off" inputMode="email" className={fieldClass} />
              </div>
              {!forward && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="mail-compose-subject" className={label}>Subject</label>
                  <input id="mail-compose-subject" value={subject} maxLength={300} onChange={(e) => setSubject(e.currentTarget.value)} required className={fieldClass} />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-text" className={label}>{forward ? "Your note (optional)" : "Message"}</label>
                <textarea id="mail-compose-text" value={text} rows={8} maxLength={10_000} required={!forward} onChange={(e) => setText(e.currentTarget.value)} className={cn(fieldClass, "min-h-40")} />
              </div>
              {send.isError && <p role="alert" className="text-sm text-danger">{errorMessage(send.error)}</p>}
              <div className="flex flex-wrap justify-end gap-2.5">
                <DialogClose className={secondaryButton}>Cancel</DialogClose>
                <button type="submit" className={primaryButton} disabled={send.isPending || !ready}>
                  <Icon name={forward ? "forward" : "send"} className="size-4" />{send.isPending ? "Sending…" : forward ? "Forward" : "Send"}
                </button>
              </div>
            </form>
          )}
      </DialogContent>
    </Dialog>
  );
}
