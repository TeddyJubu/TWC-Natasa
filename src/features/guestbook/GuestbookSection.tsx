// Her Guestbook on /account, for an approved member: who may read it, the notes waiting on her decision, and those she approved or declined.
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Field, FormAlert, QueryGate, Section, Select } from "@/ui";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage } from "@/features/account/helpers";
import { lockedWording } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { VISIBILITIES, VISIBILITY_LABELS, type Visibility } from "@/features/lexicon/prompts";
import { ownGuestbookQuery, useDecideGuestbookNote, useSetGuestbookVisibility, type GuestbookDecision, type GuestbookNote } from "./queries";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export function GuestbookSection({ userId }: { userId: string }) {
  const state = useQuery(ownGuestbookQuery(userId));
  const visId = React.useId();
  const decide = useDecideGuestbookNote(userId);
  const visibility = useSetGuestbookVisibility(userId);
  // A decided note moves to its new list: focus follows it there, to its first button (MEM-1).
  const land = useFocusLanding();
  const landing = (id: number) => document.querySelector<HTMLElement>(`#guestbook li[data-note="${id}"] button`) ?? document.getElementById(visId);

  const list = (title: string, notes: GuestbookNote[], actions: { label: string; decision: GuestbookDecision; main?: boolean }[]) => notes.length > 0 && (
    <div className="grid gap-3">
      <h4 className="air-lbl">{title}</h4>
      <ul className="grid gap-3">
        {notes.map((n) => (
          <li key={n.id} data-note={n.id} className="grid gap-2 border-t border-ink/15 pt-3">
            <p className="whitespace-pre-line">{n.body}</p>
            <p className="text-sm text-app-muted">{n.writer.name} · {when(n.at)}</p>
            <div className="flex flex-wrap gap-2">
              {actions.map((a) => {
                const working = decide.isPending && decide.variables?.id === n.id && decide.variables.decision === a.decision;
                return (
                  <Button key={a.label} size="compact" variant={a.main ? "primary" : "outline"} busy={working} disabled={decide.isPending && !working}
                    aria-label={`${a.label}: the note from ${n.writer.name}`} onClick={() => decide.mutate({ id: n.id, decision: a.decision }, { onSuccess: () => land(() => landing(n.id)) })}>
                    {a.label}
                  </Button>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );

  const book = state.data;
  const eyebrow = !book?.open ? "Notes from members" : book.pending.length ? `${book.pending.length} to approve` : `${book.approved.length} ${book.approved.length === 1 ? "note" : "notes"}`;
  return (
    <Section id="guestbook" look="card" icon="message-circle" eyebrow={eyebrow} title="Guestbook" subtitle="Notes other members leave on your page show only after you approve them.">
        <QueryGate query={state} what="your Guestbook">
          {(book) => !book.open ? <p className="text-sm text-app-muted"><LockedWording text={lockedWording("member", "guestbook")} /></p> : (
            <div className="me-fill flex flex-col gap-5">
              <Field id={visId} label="Who sees your Guestbook" className="max-w-xs">
                <Select compact value={book.visibility} disabled={visibility.isPending} onValueChange={(v) => visibility.mutate(v as Visibility)}>
                  {VISIBILITIES.map((v) => <option key={v} value={v}>{v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]}</option>)}
                </Select>
              </Field>
              {visibility.isError && <FormAlert>{errorMessage(visibility.error)}</FormAlert>}
              {book.pending.length + book.approved.length + book.declined.length === 0 && (
                <p className="me-end">No notes yet. When a member leaves you one, it waits here for you.</p>
              )}
              {list("Waiting for you", book.pending, [{ label: "Approve", decision: "approve", main: true }, { label: "Decline", decision: "decline" }])}
              {list("On your page", book.approved, [{ label: "Remove", decision: "decline" }])}
              {list("Declined", book.declined, [{ label: "Show it after all", decision: "approve" }])}
              {decide.isError && <FormAlert>{errorMessage(decide.error)}</FormAlert>}
            </div>
          )}
        </QueryGate>
    </Section>
  );
}
