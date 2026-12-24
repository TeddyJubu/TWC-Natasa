// "Help me write it" (Nataša's Lexicon spec §10.4; SYE-94): a button beside her business description and story on the
// Lexicon editor and beside her bio in the Profile card, and its dialog. She writes a few words; the server returns a draft cut to the field's limit, which she
// edits here and puts into the field herself. Nothing is saved until she saves the editor or her profile. Rendered only while the
// server says the helper is on for her (`helperStateQuery`).
import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { postApi } from "@/app/api";
import { Button, Dialog, DialogClose, DialogPresence, Field, FormAlert, Textarea, TextButton } from "@/ui";
import { errorMessage } from "@/features/account/helpers";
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
      <TextButton look="tool" className="justify-self-start" onClick={() => setOpen(true)}>
        Help me write it<span className="sr-only">: {HELP_FIELDS[prompt].label}</span>
      </TextButton>
      <DialogPresence when={open}>
        {() => <HelpDialog prompt={prompt} current={current} left={left} onUse={(t) => { onUse(t); setOpen(false); }} onClose={() => setOpen(false)} />}
      </DialogPresence>
    </>
  );
}

/** Its dialog, drawn alone by the workbench (src/showcase/library/account-help.tsx). */
function HelpDialog({ prompt, current, left, onUse, onClose }: {
  prompt: HelpPrompt; current: string; left: number | null; onUse: (text: string) => void; onClose: () => void;
}) {
  const [notes, setNotes] = React.useState(current.slice(0, NOTES_MAX));
  const [draft, setDraft] = React.useState<string | null>(null);
  const [last, setLast] = React.useState<number | null>(null);
  const qc = useQueryClient();
  const write = useMutation({
    mutationFn: () => postApi<Draft>("/api/lexicon/help", { prompt, notes }),
    onSuccess: (d) => { setDraft(d.draft); setLast(d.left); },
    // A draft that failed may count too: what is left is the server's to say.
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["lexicon-ai", "helper"] }); },
  });
  const remaining = last === null || left === null ? left : Math.min(last, left);
  const { max, oneLine } = HELP_FIELDS[prompt];
  return (
    // Rendered outside the editor's form, which its button sits in: a form may not hold another. In the shell's ground, so
    // the fields keep the signed-in look.
    <Dialog
      container={document.querySelector(".app-ground") ?? document.body} onClose={onClose} title="Help me write it"
      description={<>{asSentence(HELP_FIELDS[prompt].label)} Give us a few rough notes and we’ll suggest a draft. You edit it, and nothing is saved until you save. Only your notes are sent to the writing helper.</>}
      footer={draft !== null && (
        <>
          <DialogClose>Cancel</DialogClose>
          <Button size="compact" disabled={!draft.trim()} onClick={() => onUse(oneLine ? draft.replace(/\s+/g, " ").trim() : draft.trim())}>Use this draft</Button>
        </>
      )}
    >
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (!write.isPending && notes.trim()) write.mutate(); }}>
        <Field label="Your notes" count={[...notes].length} max={NOTES_MAX}>
          <Textarea value={notes} maxLength={NOTES_MAX} rows={3} disabled={write.isPending} onChange={(e) => setNotes(e.currentTarget.value)} />
        </Field>
        {write.isError && <FormAlert>{errorMessage(write.error)}</FormAlert>}
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          {remaining !== null && <p role="status" className="mr-auto text-xs text-app-muted">{leftLine(remaining)}</p>}
          <Button type="submit" size="compact" variant={draft === null ? "primary" : "outline"} busy={write.isPending} busyLabel="Writing…" disabled={!notes.trim() || remaining === 0}>
            {draft === null ? "Write a draft" : "Write another"}
          </Button>
        </div>
      </form>
      {draft !== null && (
        <Field label="Your draft" count={[...draft].length} max={max} className="border-t border-app-rule pt-4">
          <Textarea value={draft} maxLength={max} rows={oneLine ? 2 : 6} onChange={(e) => setDraft(e.currentTarget.value)} />
        </Field>
      )}
    </Dialog>
  );
}
