// Book a coffee (Nataša's Lexicon spec §3 cover buttons, §9; task SYE-84): a button and its dialog, self-contained, for
// another member's profile and the empty "You both" strip. She may add one line; the server emails the member her
// name, profile and address to reply to (the dialog says so first). Who may ask whom is the server's to decide.
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { sendOnce } from "@/app/api";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Button, Dialog, DialogClose, DialogPresence, Textarea } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { bookCoffeeFn } from "./fns";

const NOTE_MAX = 280;
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

export function BookCoffeeButton({ member, className }: {
  /** The member whose profile this is. */
  member: { name: string; catalogueNumber: number };
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="compact" className={className} onClick={() => setOpen(true)}>Book a coffee</Button>
      <DialogPresence when={open}>{() => <CoffeeDialog member={member} onClose={() => setOpen(false)} />}</DialogPresence>
    </>
  );
}

function CoffeeDialog({ member, onClose }: { member: { name: string; catalogueNumber: number }; onClose: () => void }) {
  const [note, setNote] = React.useState("");
  const send = useMutation({ mutationFn: () => sendOnce(`coffee:${member.catalogueNumber}`, (attempt) => bookCoffeeFn({ data: { member: member.catalogueNumber, note, attempt } })) });
  const ids = { note: React.useId(), count: React.useId() };
  const name = first(member.name);
  // Sending swaps the form for "Sent.": focus goes to its Done (MEM-1).
  const land = useFocusLanding();
  const done = React.useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      onClose={onClose} title={<>Coffee with {name}?</>}
      {...(!send.isSuccess && {
        description: `We’ll email ${name} your name and your email address, so she can reply to you directly, with a link to your profile when she can open it. Her address stays private.`,
        onSubmit: (e) => { e.preventDefault(); if (!send.isPending) send.mutate(undefined, { onSuccess: () => land(() => done.current) }); },
      })}
      error={send.isError && (errorMessage(send.error))}
      footer={send.isSuccess ? <DialogClose ref={done} variant="primary">Done</DialogClose> : (
        <>
          <DialogClose>Cancel</DialogClose>
          <Button type="submit" size="compact" busy={send.isPending} busyLabel="Sending…">Ask for a coffee</Button>
        </>
      )}
    >
      {send.isSuccess
        ? <p role="status">Sent. We emailed {name} your name{note.trim() ? " and your note" : " and your email address"}; she’ll write to you to say yes or find a time.</p>
        : (
          <div className="grid gap-1.5">
            <label htmlFor={ids.note} className="air-lbl">A line for {name} (optional)</label>
            <Textarea
              id={ids.note} value={note} maxLength={NOTE_MAX} rows={3} aria-describedby={ids.count} disabled={send.isPending}
              onChange={(e) => { send.reset(); setNote(e.currentTarget.value); }}
            />
            <p id={ids.count} className="text-right text-xs text-app-muted tabular-nums">{[...note].length} of {NOTE_MAX} characters</p>
          </div>
        )}
    </Dialog>
  );
}
