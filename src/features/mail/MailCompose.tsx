// Admin Mail's Compose and Forward: a new message from one of the club's addresses (EMAIL_FROM's unless she picks
// another), or a club message passed on with its attachments from the address it came to. Closing with words typed asks first: Discard drops them, Keep draft (the safe answer) keeps them for the
// next Compose, or the next Forward of that message, as replies are kept. The outcome is said in words, and a sent
// message is never offered again.
import * as React from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn, SelectControl } from "@/index";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { askConfirm } from "@/app/layout/confirm";
import { Icon } from "@/app/layout/icons";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { postedAt } from "@/features/feed/format";
import { addressParts, badAddresses, notAddresses } from "./addresses";
import { person } from "./people";
import { senderName } from "./senders";
import { ClubMark } from "./ClubMark";
import { EMPTY_DRAFT, hasWords, type ComposeDraft, type ComposeWhat } from "./drafts";
import { useComposeMail, useForwardMail } from "./queries";
import { errorWords, forwardWords, sentWords } from "./words";

type Field = keyof ComposeDraft;
const label = "text-[13px] font-semibold text-ink";

/** The fields' own errors, in the order they are on screen: the first one gets the focus. */
function check(draft: ComposeDraft, forward: boolean): Partial<Record<Field, string>> {
  const wrong: Partial<Record<Field, string>> = {};
  const to = addressParts(draft.to);
  const badTo = badAddresses(to);
  if (badTo.length) wrong.to = notAddresses(badTo);
  else if (!to.length) wrong.to = "Who is it to? Add an address.";
  const badCc = badAddresses(addressParts(draft.cc));
  if (badCc.length) wrong.cc = notAddresses(badCc);
  if (!forward && !draft.subject.trim()) wrong.subject = "Add a subject.";
  if (!forward && !draft.text.trim()) wrong.text = "Write the message.";
  return wrong;
}

/** `senders`: the addresses a new message may go out from, the default first (MailOverview.senders). */
export function ComposeDialog({ what, senders, kept, onDirty, onClose }: {
  what: ComposeWhat; senders: readonly string[]; kept?: ComposeDraft; onDirty?: (dirty: boolean) => void; onClose: (keep: ComposeDraft | null) => void;
}) {
  const forward = what.kind === "forward";
  const [draft, setDraft] = React.useState<ComposeDraft>(kept ?? EMPTY_DRAFT);
  const from = senders.includes(draft.from) ? draft.from : (senders[0] ?? "");
  const [wrong, setWrong] = React.useState<Partial<Record<Field, string>>>({});
  const [done, setDone] = React.useState<string | null>(null);
  const asking = React.useRef(false);
  const compose = useComposeMail();
  const pass = useForwardMail();
  const send = forward ? pass : compose;
  const dirty = !done && hasWords(draft);
  useUnsavedGuard(dirty, "your message");
  React.useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  React.useEffect(() => () => onDirty?.(false), [onDirty]);
  const set = (field: Field) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = e.currentTarget.value;
    setDraft((d) => ({ ...d, [field]: value }));
    if (wrong[field]) setWrong((w) => ({ ...w, [field]: undefined }));
  };
  // While it is sending, nothing closes it: the outcome lands here, and a sent message is never kept as a draft.
  const leave = () => {
    if (send.isPending) return;
    if (!dirty) { onClose(null); return; }
    if (asking.current) return;
    asking.current = true;
    void askConfirm(
      `Discard this message? Or keep it as a draft: ${forward ? "Forward" : "Compose"} opens with it again.`, "Discard", true, "Keep draft",
    ).then((discard) => { asking.current = false; onClose(discard ? null : draft); });
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const found = check(draft, forward);
    setWrong(found);
    const first = (["to", "cc", "subject", "text"] as const).find((f) => found[f]);
    if (first) { document.getElementById(`mail-compose-${first}`)?.focus(); return; }
    const copies = draft.cc.trim() ? { cc: draft.cc.trim() } : {};
    const sent = what.kind === "forward"
      ? pass.mutateAsync({ id: what.id, to: draft.to.trim(), ...copies, text: draft.text }).then(forwardWords)
      : compose.mutateAsync({ ...(from && from !== senders[0] ? { from } : {}), to: draft.to.trim(), ...copies, subject: draft.subject, text: draft.text }).then(sentWords);
    sent.then(setDone, () => undefined);
  };
  const field = (id: Field) => ({
    id: `mail-compose-${id}`, value: draft[id], onChange: set(id), className: fieldClass,
    "aria-invalid": wrong[id] ? true : undefined, "aria-describedby": wrong[id] ? `mail-compose-${id}-error` : undefined,
  });
  const fieldError = (id: Field) => wrong[id] && <p id={`mail-compose-${id}-error`} className="text-[13px] text-danger">{wrong[id]}</p>;
  const title = forward ? `Forward “${what.subject}”` : "New message";
  return (
    <Dialog open onOpenChange={(next) => { if (!next) leave(); }} dismissible={!dirty && !send.isPending} onDismissAttempt={leave}>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(600px,calc(100vw-32px))] overflow-y-auto rounded-air-card bg-air-paper p-6 text-left font-sans text-air-navy shadow-air-menu backdrop:bg-black/50">
        <div className="flex items-start justify-between gap-3">
          <DialogTitle className="font-display text-[28px]/[1.1] break-words">{title}</DialogTitle>
          <button type="button" aria-label="Close" onClick={leave} disabled={send.isPending} className="air-icon-btn shrink-0 text-ink"><Icon name="x" className="size-5" /></button>
        </div>
        <DialogDescription className="mt-2 text-[15px]/[1.5] text-air-muted">
          {what.kind === "forward"
            ? `It forwards ${person(what.from).name}’s message of ${what.at ? postedAt(what.at) : "an unknown date"}${what.earlier ? ", an earlier one in this conversation: your kept draft is for it" : ""}. Your note goes first, then the message itself with its attachments. ${what.sendsAs ? `It goes out from ${what.sendsAs}, the address it came to, as “${senderName(what.sendsAs)}”,` : "It goes out as the club"} and lands in Gmail’s Sent.`
            : "It lands in Gmail’s Sent. Separate addresses with commas."}
        </DialogDescription>
        {done
          ? (
            <div className="mt-5 flex flex-col gap-4">
              <p role="status" className="text-[15px] text-ink">{done}</p>
              <div className="flex justify-end"><DialogClose className={primaryButton}>Done</DialogClose></div>
            </div>
          )
          : (
            <form className="mt-5 flex flex-col gap-4" noValidate onSubmit={submit}>
              {!forward && senders.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span id="mail-compose-from-label" className={label}>From</span>
                  {senders.length > 1
                    ? (
                      <SelectControl id="mail-compose-from" aria-labelledby="mail-compose-from-label" aria-describedby="mail-compose-from-name" className={cn(fieldClass, "[&>span]:min-w-0 [&>span]:truncate")} value={from}
                        icon={(a) => <ClubMark address={a} />} onValueChange={(next) => setDraft((d) => ({ ...d, from: next }))}>
                        {senders.map((a) => <option key={a} value={a}>{a}</option>)}
                      </SelectControl>
                    )
                    : <p className="flex items-center gap-2 text-[15px] text-ink"><ClubMark address={from} />{from}</p>}
                  <p id="mail-compose-from-name" className="text-[13px] text-air-muted">It goes out as “{senderName(from)}”.</p>
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-to" className={label}>To</label>
                <input {...field("to")} autoComplete="off" inputMode="email" required placeholder="name@example.com, another@example.com" className={cn(fieldClass, "text-ellipsis")} />
                {fieldError("to")}
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-cc" className={label}>Cc</label>
                <input {...field("cc")} autoComplete="off" inputMode="email" />
                {fieldError("cc")}
              </div>
              {!forward && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="mail-compose-subject" className={label}>Subject</label>
                  <input {...field("subject")} maxLength={300} required />
                  {fieldError("subject")}
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <label htmlFor="mail-compose-text" className={label}>{forward ? "Your note (optional)" : "Message"}</label>
                <textarea {...field("text")} rows={8} maxLength={10_000} required={!forward} className={cn(fieldClass, "min-h-40")} />
                {fieldError("text")}
              </div>
              {send.isError && <p role="alert" className="text-sm text-danger">{errorWords(send.error)}</p>}
              <div className="flex flex-wrap justify-end gap-2.5">
                <button type="button" className={secondaryButton} onClick={leave} disabled={send.isPending}>Cancel</button>
                <button type="submit" className={primaryButton} disabled={send.isPending}>
                  <Icon name={forward ? "forward" : "send"} className="size-4" />{send.isPending ? "Sending…" : forward ? "Forward" : "Send"}
                </button>
              </div>
            </form>
          )}
      </DialogContent>
    </Dialog>
  );
}
