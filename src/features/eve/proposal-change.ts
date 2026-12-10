// What a confirm card changes, in words: the line that says it was done, and whether confirming it would do anything.
import type { Proposal } from "./ProposalCard";

const clip = (value: string) => (value.length > 60 ? `${value.slice(0, 59)}…` : value);
const changed = (row: Proposal["rows"][number]) => row.before === undefined || row.before !== row.after;

/** What a card acts on and the first of what it changes, for the line that says it was done (ADM-10). */
export function changeOf(proposal: Pick<Proposal, "target" | "rows">): string {
  const rows = proposal.rows.filter(changed).slice(0, 2)
    .map((row) => (row.before === undefined ? `${row.label}: ${clip(row.after)}` : `${row.label}: ${clip(row.before)} → ${clip(row.after)}`));
  return [proposal.target, ...rows].filter(Boolean).join("; ");
}

/**
 * A card the server marked as changing nothing (`nothing`: its rows are the whole write, and none moves): it says so
 * and offers only Dismiss (ADM-17). The rows alone never decide it, since some writes change more than their rows show.
 */
export const changesNothing = (proposal: Proposal): boolean => proposal.nothing === true && !proposal.problem;
