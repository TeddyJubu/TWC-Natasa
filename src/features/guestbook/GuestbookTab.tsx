// The guestbook on a member's page (Nataša's spec §3; the owner's design, 2026-12-19: a ruled page in handwriting): the notes she approved, the reader's own note and whether it is shown,
// a short form for a member who may write, and Remove for an admin. Self-contained: the profile page mounts it with the
// member's slug; it renders nothing when the server says the reader may not see this Guestbook.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "@/index";
import { ring } from "@/app/layout/app-classes";
import { Button, Field, FormAlert, LoadError, Textarea, TextButton, TextLink } from "@/ui";
import { askConfirm } from "@/app/layout/confirm";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage } from "@/features/account/helpers";
import { NOTE_MAX } from "./types";
import { guestbookQuery, useAdminRemoveGuestbookNote, useDeleteOwnGuestbookNote, useWriteGuestbookNote, type GuestbookNote } from "./queries";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "America/New_York" });

export function GuestbookTab({ slug, name }: { slug: string; /** Her first name, for the wording. */ name: string }) {
  const state = useQuery(guestbookQuery(slug));
  const write = useWriteGuestbookNote(slug);
  const remove = useDeleteOwnGuestbookNote();
  const adminRemove = useAdminRemoveGuestbookNote();
  const [body, setBody] = React.useState("");
  const id = React.useId();
  // Send takes the form away; focus goes to the note she just left (MEM-1).
  const land = useFocusLanding();
  const mine = React.useRef<HTMLDivElement>(null);
  // A deleted note takes its button with it: focus goes to the Guestbook's heading.
  const heading = React.useRef<HTMLHeadingElement>(null);
  const landed = { onSettled: () => land(() => heading.current) };
  const view = state.data;
  const length = [...body].length;

  if (state.isError) return <LoadError message="We couldn’t load the Guestbook." error={state.error} onRetry={() => state.refetch()} />;
  if (!view) return null;

  const others = view.notes.filter((n) => n.id !== view.mine?.id);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    write.mutate(body, { onSuccess: () => { land(() => mine.current); setBody(""); } });
  };

  return (
    <section id="guestbook" aria-labelledby={`${id}-h`} className="book-guest">
      <header>
        <p className="book-mono">{view.notes.length === 0 ? "No signatures yet" : view.notes.length === 1 ? "1 signature" : `${view.notes.length} signatures`}</p>
        <h2 ref={heading} id={`${id}-h`} tabIndex={-1} className="outline-none">Guestbook</h2>
      </header>

      {others.length === 0 ? (!view.canWrite && (
        <p className="book-guest__none">
          {view.own ? "No notes on your page yet. Notes other members leave wait for you on your account page." : view.mine ? `No other notes for ${name} yet.` : `No notes for ${name} yet.`}
        </p>
      )) : (
        <ul className="book-guest__notes">
          {others.map((n) => <Note key={n.id} note={n} onRemove={view.canRemove ? () => void askConfirm(`Remove this note by ${n.writer.name}? It is logged, and it can’t be undone.`, "Remove note", true).then((yes) => { if (yes) adminRemove.mutate(n.id, landed); }) : undefined} />)}
        </ul>
      )}
      {adminRemove.isError && <FormAlert>{errorMessage(adminRemove.error)}</FormAlert>}

      {view.mine && (
        <div ref={mine} tabIndex={-1} aria-labelledby={`${id}-mine`} role="group" className={cn("grid gap-2 rounded-air-md border border-ink/15 p-4", ring)}>
          <p id={`${id}-mine`} className="air-lbl">Your note</p>
          <p className="book-guest__line">{view.mine.body}</p>
          <p className="text-sm text-app-muted">{view.mine.shown ? `${name} approved it: it shows on her page.` : `Only you and ${name} can see it until she approves it.`}</p>
          <div>
            <Button variant="outline" size="compact" busy={remove.isPending} busyLabel="Deleting…"
              onClick={() => void askConfirm("Delete your note?", "Delete note", true).then((yes) => { if (yes) remove.mutate(view.mine!.id, landed); })}>
              Delete my note
            </Button>
          </div>
          {remove.isError && <FormAlert>{errorMessage(remove.error)}</FormAlert>}
        </div>
      )}

      {view.canWrite && (
        <form onSubmit={submit} className="grid gap-3">
          <Field id={`${id}-note`} label={`Leave ${name} a note`} hint={`Plain text. Only you and ${name} see it until she approves it.`} count={length} max={NOTE_MAX}>
            <Textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} className="book-guest__write"
              placeholder={`Met ${name} at a breakfast, a workshop or through an intro?${others.length ? "" : " Be the first to write a line."}`} />
          </Field>
          {write.isError && <FormAlert>{errorMessage(write.error)}</FormAlert>}
          <div>
            <Button type="submit" size="compact" disabled={!body.trim() || length > NOTE_MAX} busy={write.isPending} busyLabel="Sending…">Send note</Button>
          </div>
        </form>
      )}
    </section>
  );
}

function Note({ note: n, onRemove }: { note: GuestbookNote; onRemove?: () => void }) {
  return (
    <li>
      <p className="book-guest__line">{n.body}</p>
      <p className="text-sm text-app-muted">
        {n.writer.slug ? <TextLink to="/members/$slug" params={{ slug: n.writer.slug }}>{n.writer.name}</TextLink> : n.writer.name}
        {" · "}{when(n.at)}
        {onRemove && <> {" · "}<TextButton onClick={onRemove}>Remove</TextButton></>}
      </p>
    </li>
  );
}
