// Her Guestbook on /account: who may read it, the notes waiting on her decision, and those she approved or declined.
import { useQuery } from "@tanstack/react-query";
import { SelectControl } from "@/index";
import { EmptySlot, InlineError, Letter } from "@/app/layout/app-ui";
import { fieldClass, primaryButton, secondaryButton } from "@/app/layout/app-classes";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { errorMessage } from "@/features/account/helpers";
import { Locked } from "@/features/account/shared";
import { lockedWording } from "@/features/membership/plans";
import { LockedWording } from "@/features/membership/LockedWording";
import { VISIBILITIES, VISIBILITY_LABELS, type Visibility } from "@/features/lexicon/prompts";
import { ownGuestbookQuery, useDecideGuestbookNote, useSetGuestbookVisibility, type GuestbookDecision, type GuestbookNote } from "./queries";

const when = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export function GuestbookSection({ userId, approved, applied, no }: { userId: string; approved: boolean; applied: boolean; no: number }) {
  const state = useQuery({ ...ownGuestbookQuery(userId), enabled: approved });
  const decide = useDecideGuestbookNote(userId);
  const visibility = useSetGuestbookVisibility(userId);
  const own = approved ? state.data : undefined;
  // A decided note moves to its new list: focus follows it there, to its first button (MEM-1).
  const land = useFocusLanding();
  const landing = (id: number) => document.querySelector<HTMLElement>(`#guestbook li[data-note="${id}"] button`) ?? document.getElementById("guestbook-visibility");

  const list = (title: string, notes: GuestbookNote[], actions: { label: string; decision: GuestbookDecision; main?: boolean }[]) => notes.length > 0 && (
    <div className="grid gap-3">
      <h3 className="air-lbl">{title}</h3>
      <ul className="grid gap-3">
        {notes.map((n) => (
          <li key={n.id} data-note={n.id} className="grid gap-2 border-t border-ink/15 pt-3">
            <p className="whitespace-pre-line">{n.body}</p>
            <p className="text-sm text-app-muted">{n.writer.name} · {when(n.at)}</p>
            <div className="flex flex-wrap gap-2">
              {actions.map((a) => (
                <button key={a.label} type="button" className={a.main ? primaryButton : secondaryButton} disabled={decide.isPending}
                  aria-label={`${a.label}: the note from ${n.writer.name}`} onClick={() => decide.mutate({ id: n.id, decision: a.decision }, { onSuccess: () => land(() => landing(n.id)) })}>
                  {a.label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );

  return (
    <Letter id="guestbook" no={no} title="Guestbook" subtitle="Notes other members leave on your page show only after you approve them.">
      {!approved && <Locked applied={applied} declined={false} />}
      {approved && state.isPending && <p className="text-sm text-app-muted">Loading your Guestbook…</p>}
      {approved && state.isError && <InlineError message="We couldn’t load your Guestbook." onRetry={() => void state.refetch()} />}
      {own && !own.open && <p className="text-sm text-app-muted"><LockedWording text={lockedWording("member", "guestbook")} /></p>}
      {own && own.open && (
        <div className="grid gap-5">
          <div className="air-ask grid max-w-xs gap-1">
            <label htmlFor="guestbook-visibility" className="air-lbl">Who sees your Guestbook</label>
            <SelectControl id="guestbook-visibility" value={own.visibility} className={fieldClass} disabled={visibility.isPending}
              onValueChange={(v) => visibility.mutate(v as Visibility)}>
              {VISIBILITIES.map((v) => <option key={v} value={v}>{v === "everyone" ? "Everyone (members, for now)" : VISIBILITY_LABELS[v]}</option>)}
            </SelectControl>
          </div>
          {visibility.isError && <p role="alert" className="text-sm text-danger">{errorMessage(visibility.error)}</p>}
          {own.pending.length + own.approved.length + own.declined.length === 0 && (
            <EmptySlot icon="users"><p>No notes yet. When a member leaves you one, it waits here for you.</p></EmptySlot>
          )}
          {list("Waiting for you", own.pending, [{ label: "Approve", decision: "approve", main: true }, { label: "Decline", decision: "decline" }])}
          {list("On your page", own.approved, [{ label: "Remove", decision: "decline" }])}
          {list("Declined", own.declined, [{ label: "Show it after all", decision: "approve" }])}
          {decide.isError && <p role="alert" className="text-sm text-danger">{errorMessage(decide.error)}</p>}
        </div>
      )}
    </Letter>
  );
}
