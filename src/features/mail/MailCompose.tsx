// Admin Mail's Compose and Forward: a new message from one of the club's addresses (EMAIL_FROM's unless she picks
// another), or a club message passed on with its attachments from the address it came to. Closing with words typed asks first: Discard drops them, Keep draft (the safe answer) keeps them for the
// next Compose, or the next Forward of that message, as replies are kept. The outcome is said in words, and a sent
// message is never offered again.
import * as React from "react";
import { askConfirm } from "@/app/layout/confirm";
import { useUnsavedGuard } from "@/app/layout/unsaved-guard";
import { postedAt } from "@/features/feed/format";
import { Button, Dialog, DialogClose, Field, Icon, Input, Notice, Select, Textarea } from "@/ui";
import { addressParts, badAddresses, notAddresses } from "./addresses";
import { person } from "./people";
import { senderName } from "./senders";
import { ClubMark } from "./ClubMark";
import { EMPTY_DRAFT, hasWords, type ComposeDraft, type ComposeWhat } from "./drafts";
import { useComposeMail, useForwardMail } from "./queries";
import { errorWords, forwardWords, sentWords } from "./words";

type Field = keyof ComposeDraft;
/** What a send said, and whether it went out whole (every address reached, the Sent copy in place). */
type Outcome = { text: string; whole: boolean };
const outcomeOf = (words: (r: never) => string) => (r: { copied: boolean; missed?: string[] }): Outcome =>
  ({ text: words(r as never), whole: r.copied && !r.missed?.length });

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
  const fromId = React.useId(); // its own, so two compose windows on one page (the workbench) each name their select
  const [draft, setDraft] = React.useState<ComposeDraft>(kept ?? EMPTY_DRAFT);
  const from = senders.includes(draft.from) ? draft.from : (senders[0] ?? "");
  const [wrong, setWrong] = React.useState<Partial<Record<Field, string>>>({});
  const [done, setDone] = React.useState<Outcome | null>(null);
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
      ? pass.mutateAsync({ id: what.id, to: draft.to.trim(), ...copies, text: draft.text }).then(outcomeOf(forwardWords))
      : compose.mutateAsync({ ...(from && from !== senders[0] ? { from } : {}), to: draft.to.trim(), ...copies, subject: draft.subject, text: draft.text }).then(outcomeOf(sentWords));
    sent.then(setDone, () => undefined);
  };
  // Each field's error is said by the field itself as the focus lands on the first one: no second announcement.
  const box = (id: Field) => ({ id: `mail-compose-${id}`, error: wrong[id], announce: false });
  const value = (id: Field) => ({ value: draft[id], onChange: set(id) });
  const title = forward ? `Forward “${what.subject}”` : "New message";
  return (
    <Dialog
      onClose={leave} dismissible={!dirty} busy={send.isPending} onDismissAttempt={leave} title={title}
      description={what.kind === "forward"
        ? `It forwards ${person(what.from).name}’s message of ${what.at ? postedAt(what.at) : "an unknown date"}${what.earlier ? ", an earlier one in this conversation: your kept draft is for it" : ""}. Your note goes first, then the message itself with its attachments. ${what.sendsAs ? `It goes out from ${what.sendsAs}, the address it came to, as “${senderName(what.sendsAs)}”,` : "It goes out as the club"} and lands in Gmail’s Sent.`
        : "It lands in Gmail’s Sent. Separate addresses with commas."}
      {...(!done && { noValidate: true, onSubmit: submit })}
      error={!done && send.isError && errorWords(send.error)}
      footer={done
        ? <DialogClose variant="primary">Done</DialogClose>
        : (
          <>
            <Button variant="outline" size="compact" onClick={leave} disabled={send.isPending}>Cancel</Button>
            <Button type="submit" size="compact" busy={send.isPending} busyLabel="Sending…"><Icon name={forward ? "forward" : "send"} className="size-4" />{forward ? "Forward" : "Send"}</Button>
          </>
        )}
    >
      {done ? <Notice tone={done.whole ? "ok" : "info"} icon={done.whole ? "check" : "circle-alert"} role="status">{done.text}</Notice> : (
        <>
          {!forward && senders.length > 0 && (
            senders.length > 1
              ? (
                <Field id={fromId} label="From" hint={`It goes out as “${senderName(from)}”.`}>
                  <Select value={from} icon={(a) => <ClubMark address={a} />} onValueChange={(next) => setDraft((d) => ({ ...d, from: next }))}>
                    {senders.map((a) => <option key={a} value={a}>{a}</option>)}
                  </Select>
                </Field>
              )
              : (
                <div className="flex flex-col gap-1.5">
                  <p className="text-[13px] font-semibold text-ink">From</p>
                  <p className="flex items-center gap-2 text-[15px] text-ink"><ClubMark address={from} />{from}</p>
                  <p className="twc-hint">It goes out as “{senderName(from)}”.</p>
                </div>
              )
          )}
          <Field {...box("to")} label="To">
            <Input {...value("to")} autoComplete="off" inputMode="email" required placeholder="name@example.com, another@example.com" className="text-ellipsis" />
          </Field>
          <Field {...box("cc")} label="Cc">
            <Input {...value("cc")} autoComplete="off" inputMode="email" />
          </Field>
          {!forward && (
            <Field {...box("subject")} label="Subject">
              <Input {...value("subject")} maxLength={300} required />
            </Field>
          )}
          <Field {...box("text")} label={forward ? "Your note (optional)" : "Message"}>
            <Textarea {...value("text")} rows={8} maxLength={10_000} required={!forward} className="min-h-40" />
          </Field>
        </>
      )}
    </Dialog>
  );
}
