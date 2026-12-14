// The profile's Guestbook tab (Nataša's spec §3): the notes she approved, the reader's own note and whether it is shown,
// a short form for a member who may write, and Remove for an admin. Self-contained: the profile page mounts it with the
// member's slug; it renders nothing when the server says the reader may not see this Guestbook.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { cn } from "@/index";
import { EmptySlot, InlineError } from "@/app/layout/app-ui";
import { fieldClass, linkClass, primaryButton, ring, secondaryButton } from "@/app/layout/app-classes";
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
  const view = state.data;
  const length = [...body].length;

  if (state.isError) return <InlineError message="We couldn’t load the Guestbook." onRetry={() => void state.refetch()} />;
  if (!view) return null;

  const others = view.notes.filter((n) => n.id !== view.mine?.id);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    write.mutate(body, { onSuccess: () => { land(() => mine.current); setBody(""); } });
  };

  return (
    <section aria-labelledby={`${id}-h`} className="grid gap-5">
      <h3 id={`${id}-h`} className="font-serif text-2xl">Guestbook</h3>

      {others.length === 0 ? (
        <EmptySlot icon="users">
          <p>{view.own ? "No notes on your page yet. Notes other members leave wait for you on your account page." : view.mine ? `No other notes for ${name} yet.` : `No notes for ${name} yet.`}</p>
        </EmptySlot>
      ) : (
        <ul className="grid gap-4">
          {others.map((n) => <Note key={n.id} note={n} onRemove={view.canRemove ? () => void askConfirm(`Remove this note by ${n.writer.name}? It is logged, and it can’t be undone.`, "Remove note", true).then((yes) => { if (yes) adminRemove.mutate(n.id); }) : undefined} />)}
        </ul>
      )}
      {adminRemove.isError && <p role="alert" className="text-sm text-danger">{errorMessage(adminRemove.error)}</p>}

      {view.mine && (
        <div ref={mine} tabIndex={-1} aria-labelledby={`${id}-mine`} role="group" className={cn("grid gap-2 rounded-air-md border border-ink/15 p-4", ring)}>
          <p id={`${id}-mine`} className="air-lbl">Your note</p>
          <p className="whitespace-pre-line">{view.mine.body}</p>
          <p className="text-sm text-app-muted">{view.mine.shown ? `${name} approved it: it shows on her page.` : `Only you and ${name} can see it until she approves it.`}</p>
          <div>
            <button type="button" className={secondaryButton} disabled={remove.isPending}
              onClick={() => void askConfirm("Delete your note?", "Delete note", true).then((yes) => { if (yes) remove.mutate(view.mine!.id); })}>
              Delete my note
            </button>
          </div>
          {remove.isError && <p role="alert" className="text-sm text-danger">{errorMessage(remove.error)}</p>}
        </div>
      )}

      {view.canWrite && (
        <form onSubmit={submit} className="grid gap-2">
          <label htmlFor={`${id}-note`} className="air-lbl">Leave {name} a note</label>
          <textarea id={`${id}-note`} className={fieldClass} rows={3} value={body} onChange={(e) => setBody(e.target.value)} aria-describedby={`${id}-help`} />
          <p id={`${id}-help`} className="text-sm text-app-muted">{length} of {NOTE_MAX} characters, plain text. Only you and {name} see it until she approves it.</p>
          {write.isError && <p role="alert" className="text-sm text-danger">{errorMessage(write.error)}</p>}
          <div>
            <button type="submit" className={primaryButton} disabled={write.isPending || !body.trim() || length > NOTE_MAX}>Send note</button>
          </div>
        </form>
      )}
    </section>
  );
}

function Note({ note: n, onRemove }: { note: GuestbookNote; onRemove?: () => void }) {
  return (
    <li className="grid gap-1 border-t border-ink/15 pt-3">
      <p className="whitespace-pre-line">{n.body}</p>
      <p className="text-sm text-app-muted">
        {n.writer.slug ? <Link to="/members/$slug" params={{ slug: n.writer.slug }} className={cn(linkClass, "twc-hit")}>{n.writer.name}</Link> : n.writer.name}
        {" · "}{when(n.at)}
        {onRemove && <> {" · "}<button type="button" className={linkClass} onClick={onRemove}>Remove</button></>}
      </p>
    </li>
  );
}
