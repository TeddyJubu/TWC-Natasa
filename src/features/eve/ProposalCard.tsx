// One change Eve has prepared, for the admin to confirm or cancel. Everything on it was read by the server from the
// stored operation, the database and the calendar (cards.server.ts); nothing here is the model's own wording.
import { Button } from "./genui/ui/button";
import { changesNothing } from "./proposal-change";

export type Proposal = {
  id: string; label: string; area: string; notifies: boolean; destructive: boolean; expiresAt: string;
  target: string | null; rows: { label: string; before?: string; after: string }[]; emails: string | null; notes: string[];
  /** Names what the card says: Confirm sends it back, and the server runs the change only if it would still say the same. */
  seen: string;
  problem?: string;
  /** Set by the server only when confirming would change nothing. */
  nothing?: true;
  /** A reply's text the admin may take over into the Mail page's own composer to edit there, instead of confirming. */
  composer?: { id: string; text: string };
};

export function ProposalCard({ proposal, busy, onDecide, onOpenInComposer }: {
  proposal: Proposal; busy: boolean; onDecide: (decision: "confirm" | "cancel") => void; onOpenInComposer?: () => void;
}) {
  const idle = changesNothing(proposal);
  return (
    <section aria-label={`Confirm: ${proposal.label}`} tabIndex={-1} data-focus={`card-${proposal.id}`} className="eve-card">
      <h3 className="text-sm font-semibold">{proposal.label}</h3>
      {proposal.target && <p className="text-sm">{proposal.target}</p>}
      {proposal.problem && <p role="alert" className="eve-warn">This change can’t be shown, so it can only be cancelled: {proposal.problem}</p>}
      {proposal.rows.length > 0 && (
        <dl className="eve-fields">
          {proposal.rows.map((row, index) => (
            <div key={`${index}:${row.label}`}>
              <dt>{row.label}</dt>
              {row.before === undefined ? <dd>{row.after}</dd>
                : row.before === row.after ? <dd>{row.after} <span className="eve-same">(no change)</span></dd>
                : <dd><span className="eve-before"><span className="sr-only">Now: </span>{row.before}</span> <span aria-hidden="true">→</span> <span><span className="sr-only">Becomes: </span>{row.after}</span></dd>}
            </div>
          ))}
        </dl>
      )}
      {proposal.notes.length > 0 && <ul className="eve-notes">{proposal.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {proposal.emails ? <p className="eve-warn">Emails {proposal.emails}.</p>
        : proposal.emails === null && proposal.notifies && <p className="eve-warn">This may email or notify people.</p>}
      {proposal.destructive && <p className="eve-warn">This can’t be undone from here.</p>}
      {idle && <p className="text-sm font-semibold">Nothing would change: it is already this way.</p>}
      <div className="flex justify-end gap-2">
        {idle ? <Button variant="outline" size="sm" disabled={busy} onClick={() => onDecide("cancel")}>Dismiss</Button> : (
          <>
            {proposal.composer && onOpenInComposer && (
              <Button variant="outline" size="sm" disabled={busy || !!proposal.problem} onClick={onOpenInComposer}>Open in composer</Button>
            )}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => onDecide("cancel")}>Cancel</Button>
            <Button variant={proposal.destructive ? "destructive" : "default"} size="sm" disabled={busy || !!proposal.problem} onClick={() => onDecide("confirm")}>Confirm</Button>
          </>
        )}
      </div>
    </section>
  );
}
