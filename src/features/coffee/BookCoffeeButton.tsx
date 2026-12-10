// Book a coffee (Nataša's Lexicon spec §3 cover buttons, §9; task SYE-84): a button and its dialog, self-contained, for
// another member's profile and the empty "You both" strip. She may add one line; the server emails the member her
// name, profile and address to reply to (the dialog says so first). Who may ask whom is the server's to decide.
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { fieldClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { useFocusLanding } from "@/app/layout/focus-landing";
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
      <button type="button" className={cn(secondaryButton, className)} onClick={() => setOpen(true)}>Book a coffee</button>
      {open && <CoffeeDialog member={member} onClose={() => setOpen(false)} />}
    </>
  );
}

function CoffeeDialog({ member, onClose }: { member: { name: string; catalogueNumber: number }; onClose: () => void }) {
  const [note, setNote] = React.useState("");
  const send = useMutation({ mutationFn: () => bookCoffeeFn({ data: { member: member.catalogueNumber, note } }) });
  const ids = { note: React.useId(), count: React.useId() };
  const name = first(member.name);
  // Sending swaps the form for "Sent.": focus goes to its Done (MEM-1).
  const land = useFocusLanding();
  const done = React.useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(520px,calc(100vw-32px))] overflow-y-auto rounded-lg bg-sb-paper p-6 text-left text-sb-ink shadow-xl backdrop:bg-black/50">
        <DialogTitle className="font-serif text-3xl">Coffee with {name}?</DialogTitle>
        {send.isSuccess ? (
          <>
            <p role="status" className="mt-3 text-[15px]/[1.5]">Sent. We emailed {name} your name and your note; she’ll write to you to say yes or find a time.</p>
            <div className="mt-6 flex justify-end"><DialogClose ref={done} className={primaryButton}>Done</DialogClose></div>
          </>
        ) : (
          <form className="mt-3 grid gap-4" onSubmit={(e) => { e.preventDefault(); if (!send.isPending) send.mutate(undefined, { onSuccess: () => land(() => done.current) }); }}>
            <DialogDescription className="text-[15px]/[1.5] text-app-muted">
              We’ll email {name} your name and your email address, so she can reply to you directly, with a link to your profile when she can open it. Her address stays private.
            </DialogDescription>
            <div className="grid gap-1.5">
              <label htmlFor={ids.note} className="air-lbl">A line for {name} (optional)</label>
              <textarea
                id={ids.note} value={note} maxLength={NOTE_MAX} rows={3} aria-describedby={ids.count} className={fieldClass} disabled={send.isPending}
                onChange={(e) => { send.reset(); setNote(e.currentTarget.value); }}
              />
              <p id={ids.count} className="text-right text-xs text-app-muted tabular-nums">{[...note].length} of {NOTE_MAX} characters</p>
            </div>
            {send.isError && <p role="alert" className="text-sm text-danger">{(send.error as Error).message || "We couldn’t send it. Please try again."}</p>}
            <div className="flex flex-wrap justify-end gap-2.5">
              <DialogClose className={secondaryButton}>Cancel</DialogClose>
              <button type="submit" className={cn(primaryButton, ring)} disabled={send.isPending}>{send.isPending ? "Sending…" : "Ask for a coffee"}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
