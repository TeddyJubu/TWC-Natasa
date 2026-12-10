// "Introduce me" (Nataša's Lexicon spec §5.6; task SYE-59): a button and its dialog, self-contained, for another
// member's profile. She picks a third listed member and may add one line; the server emails both (never sharing an
// address) and logs the referral. Who may introduce whom is the server's to decide (introductions.server.ts).
import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn, SelectControl } from "@/index";
import { fieldClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { introduceFn, introductionChoicesFn } from "./fns";

const NOTE_MAX = 280;
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

export function IntroduceButton({ member, className }: {
  /** The member whose profile this is. */
  member: { name: string; catalogueNumber: number };
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={cn(secondaryButton, className)} onClick={() => setOpen(true)}>Introduce me</button>
      {open && <IntroduceDialog member={member} onClose={() => setOpen(false)} />}
    </>
  );
}

function IntroduceDialog({ member, onClose }: { member: { name: string; catalogueNumber: number }; onClose: () => void }) {
  const others = useQuery({
    queryKey: ["introduction-choices", member.catalogueNumber],
    queryFn: () => introductionChoicesFn({ data: { a: member.catalogueNumber } }),
  });
  const [to, setTo] = React.useState("");
  const [note, setNote] = React.useState("");
  const send = useMutation({ mutationFn: () => introduceFn({ data: { a: member.catalogueNumber, b: Number(to), note } }) });
  const pick = others.data ?? [];
  const chosen = pick.find((m) => String(m.catalogueNumber) === to);
  const ids = { to: React.useId(), note: React.useId(), count: React.useId() };
  // Focus starts on the picker, the one choice Send waits for (MEM-10). While its list loads the dialog holds focus and
  // hands it on once the picker can take it.
  const content = React.useRef<HTMLDivElement>(null);
  const picker = () => {
    const el = document.getElementById(ids.to);
    return el && !el.matches(":disabled") ? el : null;
  };
  React.useEffect(() => {
    if (others.data && document.activeElement === content.current) picker()?.focus();
  }, [others.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sending swaps the form for "Sent.": focus goes to its Done (MEM-1).
  const land = useFocusLanding();
  const done = React.useRef<HTMLButtonElement>(null);
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent ref={content} initialFocus={() => picker() ?? content.current} className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(520px,calc(100vw-32px))] overflow-y-auto rounded-lg bg-sb-paper p-6 text-left text-sb-ink shadow-xl backdrop:bg-black/50">
        <DialogTitle className="font-serif text-3xl">Introduce {first(member.name)}</DialogTitle>
        {send.isSuccess ? (
          <>
            <p role="status" className="mt-3 text-[15px]/[1.5]">
              Sent. We emailed {first(member.name)} and {chosen ? first(chosen.name) : "her"} with {note.trim() ? "your note and " : ""}links to each other’s profiles. Their addresses stay private.
            </p>
            <div className="mt-6 flex justify-end"><DialogClose ref={done} className={primaryButton}>Done</DialogClose></div>
          </>
        ) : (
          <form
            className="mt-3 grid gap-4"
            onSubmit={(e) => { e.preventDefault(); if (to) send.mutate(undefined, { onSuccess: () => land(() => done.current) }); }}
          >
            <DialogDescription className="text-[15px]/[1.5] text-app-muted">
              We’ll email them both links to each other’s profiles, with your note if you add one. Neither sees the other’s email address.
            </DialogDescription>
            <div className="grid gap-1.5">
              <label htmlFor={ids.to} className="air-lbl">Introduce her to</label>
              <SelectControl id={ids.to} value={to} onValueChange={setTo} required className={fieldClass} disabled={!others.data}>
                <option value="">{others.isError ? "We couldn’t load the directory" : others.data ? "Choose a member" : "Loading…"}</option>
                {pick.map((m) => <option key={m.catalogueNumber} value={String(m.catalogueNumber)}>{[m.name, m.business].filter(Boolean).join(" · ")}</option>)}
              </SelectControl>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor={ids.note} className="air-lbl">Why they should meet (optional)</label>
              <textarea
                id={ids.note} value={note} maxLength={NOTE_MAX} rows={3} aria-describedby={ids.count} className={fieldClass}
                onChange={(e) => setNote(e.currentTarget.value)}
              />
              <p id={ids.count} className="text-right text-xs text-app-muted tabular-nums">{[...note].length} of {NOTE_MAX} characters</p>
            </div>
            {send.isError && <p role="alert" className="text-sm text-danger">{(send.error as Error).message || "We couldn’t send it. Please try again."}</p>}
            <div className="flex flex-wrap justify-end gap-2.5">
              <DialogClose className={secondaryButton}>Cancel</DialogClose>
              <button type="submit" className={cn(primaryButton, ring)} disabled={!to || send.isPending}>{send.isPending ? "Sending…" : "Send introduction"}</button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
