// One change Eve has prepared, for the admin to confirm or cancel. Everything on it was read by the server from the
// stored operation, the database and the calendar (cards.server.ts); nothing here is the model's own wording.
import type * as React from "react";
import { Img } from "../../ui";
import { safeImage } from "./genui/safe";
import { Button } from "./genui/ui/button";
import { changesNothing } from "./proposal-change";

/** `beforeImage` and `afterImage` are this site's own pictures for those words (/media/ only, `safeImage`). */
export type ProposalRow = { label: string; before?: string; after: string; beforeImage?: string; afterImage?: string };
/** One record of a batch card: its name and its own rows and notes, read by its operation's own card logic. */
export type ProposalBatchItem = { target: string; rows: ProposalRow[]; notes?: string[] };
export type Proposal = {
  id: string; label: string; area: string; notifies: boolean; destructive: boolean; expiresAt: string;
  target: string | null; rows: ProposalRow[]; emails: string | null; notes: string[];
  /** A batch card's records, each listed by name with its own before and after. */
  batch?: ProposalBatchItem[];
  /** Names what the card says: Confirm sends it back, and the server runs the change only if it would still say the same. */
  seen: string;
  problem?: string;
  /** Set by the server only when confirming would change nothing. */
  nothing?: true;
  /** A reply's text the admin may take over into the Mail page's own composer to edit there, instead of confirming. */
  composer?: { id: string; text: string };
  /** The admin page that edits the form or automation it changes. */
  page?: string;
  /** A picture to compare the rows with, drawn beside them: this site's own `/media/` path only (`safeImage`). */
  picture?: { src: string; alt: string };
};

/** Words too long for a value beside its label (an email's body, an event's description): read as text, in a box that scrolls. */
const isLong = (text: string | undefined) => !!text && (text.length > 160 || text.includes("\n"));
function LongText({ label, when, text }: { label: string; when?: string; text: string }) {
  return (
    <dd>
      {when && <p className="eve-when" aria-hidden="true">{when}</p>}
      <div role="group" aria-label={when ? `${label}, ${when.toLowerCase()}` : label} tabIndex={0} className="eve-text">{text}</div>
    </dd>
  );
}
function Thumb({ src, alt }: { src?: string; alt: string }) {
  const safe = safeImage(src);
  return safe ? <dd><Img src={safe} alt={alt} className="eve-thumb" fallback={<p className="eve-when">The picture couldn’t be loaded.</p>} /></dd> : null;
}
function Row({ row }: { row: ProposalRow }) {
  const same = row.before === row.after;
  const long = isLong(row.before) || isLong(row.after);
  const pictures = row.before !== undefined && same
    ? <Thumb src={row.beforeImage ?? row.afterImage} alt={row.label} />
    : <><Thumb src={row.beforeImage} alt={`${row.label}, now`} /><Thumb src={row.afterImage} alt={row.before === undefined ? row.label : `${row.label}, becomes`} /></>;
  return (
    <div className={long ? "eve-row-long" : undefined}>
      <dt>{row.label}{long && same && <span className="eve-same"> (no change)</span>}</dt>
      {long ? (row.before === undefined || same ? <LongText label={row.label} text={row.after} />
        : <><LongText label={row.label} when="Now" text={row.before} /><LongText label={row.label} when="Becomes" text={row.after} /></>)
        : row.before === undefined ? <dd>{row.after}</dd>
        : same ? <dd>{row.after} <span className="eve-same">(no change)</span></dd>
        : <dd><span className="eve-before"><span className="sr-only">Now: </span>{row.before}</span> <span aria-hidden="true">→</span> <span><span className="sr-only">Becomes: </span>{row.after}</span></dd>}
      {pictures}
    </div>
  );
}

/**
 * A picture to compare the rows with (an event flyer's address is read off it): whole, never cropped, and a link to its full size in a
 * new tab (admins alone can open it: /media/event-covers/ answers anyone else 404). Beside the rows where the card is wide
 * enough, above them otherwise (eve.css).
 */
function Compare({ picture, children }: { picture: { src: string; alt: string }; children: React.ReactNode }) {
  const src = safeImage(picture.src);
  if (!src) return <>{children}</>;
  return (
    <div className="eve-compare">
      <div className="eve-compare-grid">
        <a className="eve-flyer" href={src} target="_blank" rel="noopener noreferrer">
          <Img src={src} alt={picture.alt} fallback={<span className="eve-when">The picture couldn’t be loaded.</span>} />
          <span className="sr-only"> Opens full size in a new tab.</span>
        </a>
        {children}
      </div>
    </div>
  );
}

/** `unsaved`: the page open behind the chat edits this same record and has edits not saved yet. */
export function ProposalCard({ proposal, busy, unsaved = false, onDecide, onOpenInComposer }: {
  proposal: Proposal; busy: boolean; unsaved?: boolean; onDecide: (decision: "confirm" | "cancel") => void; onOpenInComposer?: () => void;
}) {
  const idle = changesNothing(proposal);
  return (
    <section aria-label={`Confirm: ${proposal.label}`} tabIndex={-1} data-focus={`card-${proposal.id}`} className="eve-card">
      <h3 className="text-sm font-semibold">{proposal.label}</h3>
      {proposal.target && <p className="text-sm">{proposal.target}</p>}
      {proposal.problem && <p role="alert" className="eve-warn">This change can’t be shown, so it can only be cancelled: {proposal.problem}</p>}
      {(proposal.picture || proposal.rows.length > 0) && (() => {
        const rows = proposal.rows.length > 0 && (
          <dl className="eve-fields">
            {proposal.rows.map((row, index) => <Row key={`${index}:${row.label}`} row={row} />)}
          </dl>
        );
        return proposal.picture ? <Compare picture={proposal.picture}>{rows}</Compare> : rows;
      })()}
      {proposal.batch && proposal.batch.length > 0 && (
        <ol role="group" aria-label="Records in this batch" tabIndex={0} className="eve-batch">
          {proposal.batch.map((item, index) => (
            <li key={`${index}:${item.target}`} className="eve-batch-item">
              <p className="eve-batch-name">{item.target}</p>
              {item.rows.length > 0 && (
                <dl className="eve-fields">
                  {item.rows.map((row, rowIndex) => <Row key={`${rowIndex}:${row.label}`} row={row} />)}
                </dl>
              )}
              {item.notes && item.notes.length > 0 && <ul className="eve-notes">{item.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
            </li>
          ))}
        </ol>
      )}
      {proposal.notes.length > 0 && <ul className="eve-notes">{proposal.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      {proposal.emails ? <p className="eve-warn">Emails {proposal.emails}.</p>
        : proposal.emails === null && proposal.notifies && <p className="eve-warn">This may email or notify people.</p>}
      {proposal.destructive && <p className="eve-warn">This can’t be undone from here.</p>}
      {unsaved && <p role="status" className="eve-warn">You have unsaved edits to this {proposal.area === "automations" ? "automation" : "form"} on this page. This works on the saved one, without them, and you may not be able to save them afterwards. Save or discard them first.</p>}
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
