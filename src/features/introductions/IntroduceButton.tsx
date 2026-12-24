// "Introduce me" (Nataša's Lexicon spec §5.6; task SYE-59): a button and its dialog, self-contained, for another
// member's profile. She picks a third listed member and may add one line; the server emails both (never sharing an
// address) and logs the referral. Who may introduce whom is the server's to decide (introductions.server.ts).
import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Button, Dialog, DialogClose, DialogPresence, Select, Textarea } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
import { sendOnce } from "@/app/api";
import { introduceFn, introductionChoicesFn } from "./fns";

const NOTE_MAX = 280;
const first = (name: string) => name.trim().split(/\s+/)[0] || name;

export function IntroduceButton({ member, label = "Introduce me", className }: {
  /** The member whose profile this is. */
  member: { name: string; catalogueNumber: number };
  /** Its words where it stands ("I know someone", beside what she is looking for). */
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <Button variant="outline" size="compact" className={className} onClick={() => setOpen(true)}>{label}</Button>
      <DialogPresence when={open}>{() => <IntroduceDialog member={member} onClose={() => setOpen(false)} />}</DialogPresence>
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
  const send = useMutation({ mutationFn: () => sendOnce(`introduce:${member.catalogueNumber}`, (attempt) => introduceFn({ data: { a: member.catalogueNumber, b: Number(to), note, attempt } })) });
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
    <Dialog
      ref={content} initialFocus={() => picker() ?? content.current} onClose={onClose} title={<>Introduce {first(member.name)}</>}
      {...(!send.isSuccess && {
        description: "We’ll email them both links to each other’s profiles, with your note if you add one. Neither sees the other’s email address.",
        onSubmit: (e) => { e.preventDefault(); if (to && !send.isPending) send.mutate(undefined, { onSuccess: () => land(() => done.current) }); },
      })}
      error={send.isError && (errorMessage(send.error))}
      footer={send.isSuccess ? <DialogClose ref={done} variant="primary">Done</DialogClose> : (
        <>
          <DialogClose>Cancel</DialogClose>
          <Button type="submit" size="compact" busy={send.isPending} busyLabel="Sending…" disabled={!to}>Send introduction</Button>
        </>
      )}
    >
      {send.isSuccess ? (
        <p role="status">
          Sent. We emailed {first(member.name)} and {chosen ? first(chosen.name) : "her"} with {note.trim() ? "your note and " : ""}links to each other’s profiles. Their addresses stay private.
        </p>
      ) : (
        <>
          <div className="grid gap-1.5">
            <label htmlFor={ids.to} className="air-lbl">Introduce her to</label>
            <Select id={ids.to} value={to} onValueChange={setTo} required disabled={!others.data}>
              <option value="">{others.isError ? "We couldn’t load the directory" : others.data ? "Choose a member" : "Loading…"}</option>
              {pick.map((m) => <option key={m.catalogueNumber} value={String(m.catalogueNumber)}>{[m.name, m.business].filter(Boolean).join(" · ")}</option>)}
            </Select>
          </div>
          <div className="grid gap-1.5">
            <label htmlFor={ids.note} className="air-lbl">Why they should meet (optional)</label>
            <Textarea
              id={ids.note} value={note} maxLength={NOTE_MAX} rows={3} aria-describedby={ids.count}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
            <p id={ids.count} className="text-right text-xs text-app-muted tabular-nums">{[...note].length} of {NOTE_MAX} characters</p>
          </div>
        </>
      )}
    </Dialog>
  );
}
