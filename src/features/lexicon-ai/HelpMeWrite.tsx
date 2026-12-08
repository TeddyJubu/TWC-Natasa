// "Help me write it" (Nataša's Lexicon spec §10.4; SYE-94): a button beside her business description and story on the
// Lexicon editor and beside her bio in the Profile card, and its dialog. She writes a few words; the server returns a draft cut to the field's limit, which she
// edits here and puts into the field herself. Nothing is saved until she saves the editor or her profile. Rendered only while the
// server says the helper is on for her (`helperStateQuery`).
import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { cn } from "@/index";
import { postApi } from "@/app/api";
import { fieldClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
import { asSentence, HELP_FIELDS, NOTES_MAX, type Draft, type HelpPrompt } from "./help";
const leftLine = (left: number | null) => (left === null ? "" : left === 1 ? "1 draft left today." : `${left} drafts left today.`);

export function HelpMeWrite({ prompt, current, left, onUse }: {
  prompt: HelpPrompt;
  /** The field's text now, offered as her notes' start. */
  current: string;
  left: number | null;
  /** Puts the draft into the field, unsaved. */
  onUse: (text: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <button type="button" className={cn("air-link justify-self-start text-sm", ring)} onClick={() => setOpen(true)}>
        Help me write it<span className="sr-only">: {HELP_FIELDS[prompt].label}</span>
      </button>
      {open && <HelpDialog prompt={prompt} current={current} left={left} onUse={(t) => { onUse(t); setOpen(false); }} onClose={() => setOpen(false)} />}
    </>
  );
}

function HelpDialog({ prompt, current, left, onUse, onClose }: {
  prompt: HelpPrompt; current: string; left: number | null; onUse: (text: string) => void; onClose: () => void;
}) {
  const [notes, setNotes] = React.useState(current.slice(0, NOTES_MAX));
  const [draft, setDraft] = React.useState<string | null>(null);
  const write = useMutation({
    mutationFn: () => postApi<Draft>("/api/lexicon/help", { prompt, notes }),
    onSuccess: (d) => setDraft(d.draft),
  });
  const remaining = write.data ? write.data.left : left;
  const ids = { notes: React.useId(), count: React.useId(), draft: React.useId(), draftCount: React.useId() };
  const { max, oneLine } = HELP_FIELDS[prompt];
  return (
    // Rendered into the body: the button sits inside the Lexicon editor's form, and a form may not hold another.
    <Dialog open container={document.body} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="fixed inset-0 m-auto h-fit max-h-[calc(100dvh-32px)] w-[min(560px,calc(100vw-32px))] overflow-y-auto rounded-lg bg-sb-paper p-6 text-left text-sb-ink shadow-xl backdrop:bg-black/50">
        <DialogTitle className="font-serif text-3xl">Help me write it</DialogTitle>
        <DialogDescription className="mt-2 text-[15px]/[1.5] text-app-muted">
          {asSentence(HELP_FIELDS[prompt].label)} Give us a few rough notes and we’ll suggest a draft. You edit it, and nothing is saved until you save. Only your notes are sent to the writing helper.
        </DialogDescription>
        <form className="mt-4 grid gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (!write.isPending && notes.trim()) write.mutate(); }}>
          <div className="grid gap-1.5">
            <label htmlFor={ids.notes} className="air-lbl">Your notes</label>
            <textarea
              id={ids.notes} value={notes} maxLength={NOTES_MAX} rows={3} aria-describedby={ids.count} className={fieldClass} disabled={write.isPending}
              onChange={(e) => setNotes(e.currentTarget.value)}
            />
            <p id={ids.count} className="text-right text-xs text-app-muted tabular-nums">{[...notes].length} of {NOTES_MAX} characters</p>
          </div>
          {write.isError && <p role="alert" className="text-sm text-danger">{(write.error as Error).message || "We couldn’t write a draft. Please try again."}</p>}
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            {remaining !== null && <p role="status" className="mr-auto text-xs text-app-muted">{leftLine(remaining)}</p>}
            <button type="submit" className={cn(draft === null ? primaryButton : secondaryButton)} disabled={write.isPending || !notes.trim() || remaining === 0}>
              {write.isPending ? "Writing…" : draft === null ? "Write a draft" : "Write another"}
            </button>
          </div>
        </form>
        {draft !== null && (
          <div className="mt-4 grid gap-1.5 border-t border-app-rule pt-4">
            <label htmlFor={ids.draft} className="air-lbl">Your draft</label>
            <textarea
              id={ids.draft} value={draft} maxLength={max} rows={oneLine ? 2 : 6} aria-describedby={ids.draftCount} className={fieldClass}
              onChange={(e) => setDraft(e.currentTarget.value)}
            />
            <p id={ids.draftCount} className="text-right text-xs text-app-muted tabular-nums">{[...draft].length} of {max} characters</p>
            <div className="mt-2 flex flex-wrap justify-end gap-2.5">
              <DialogClose className={secondaryButton}>Cancel</DialogClose>
              <button type="button" className={primaryButton} disabled={!draft.trim()} onClick={() => onUse(oneLine ? draft.replace(/\s+/g, " ").trim() : draft.trim())}>Use this draft</button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
