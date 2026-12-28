import { ConstellationLogo } from "@/index";
import { Portrait } from "@/ui";
import type { ConId } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";

/**
 * Her membership card on /account (owner's design, 2026-12-22 over 2026-12-18's vintage ID card: "too much going on,
 * has to be simpler"; the Lexicon card stays the one members see of each other). One calm card: the club's mark, her
 * portrait (or her initials), her name and where she stands. Welcomed in, that is her member number; while she waits,
 * the day she applied (applications have no number, so none is shown). Every fact is hers or an admin's: one she
 * hasn't set is dropped, never filled in.
 */
export type IdFacts = {
  name: string; avatar?: string; neighborhood: string;
  /** Her area until she picks a neighborhood: the one her application came through (the viewer's own). */ constellation?: ConId;
  status: "approved" | "pending"; applied: boolean;
  catalogueNumber: number | null; appliedAt?: string;
};

const SHORT = { nb: "NB", wq: "WQ", sb: "SB", uptown: "UP", downtown: "DT" } as const satisfies Record<ConId, string>;

const dateOf = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : null;

/** "NB-000012": her constellation's letters (when she has one) and her catalogue number. */
const memberNumber = (n: number, con?: ConId) => `${con ? `${SHORT[con]}-` : ""}${String(n).padStart(6, "0")}`;

export function MemberIdCard({ facts }: { facts: IdFacts }) {
  const hood = facts.neighborhood.trim();
  const con = hood ? conOf(hood) : facts.constellation;
  const member = facts.status === "approved";
  const name = facts.name.trim();
  const number = member && facts.catalogueNumber !== null ? memberNumber(facts.catalogueNumber, con) : null;
  const applied = member ? null : dateOf(facts.appliedAt);
  const status = member ? "Member" : facts.applied ? "Under review" : "Not yet applied";
  const line = number ? { label: "Member no.", value: number } : applied ? { label: "Application date", value: applied } : null;

  return (
    <article className="mid" aria-label={member ? "Your membership card" : "Your membership application"} data-status={member ? "member" : facts.applied ? "review" : "none"}>
      <div className="mid-brand">
        <ConstellationLogo variant="ink" size={null} alt="" sizes="32px" className="mid-mark" />
        <span>The Women’s Collective</span>
      </div>
      <div className="mid-photo"><Portrait name={name} src={facts.avatar} /></div>
      {name && <p className="mid-name">{name}</p>}
      <p className="mid-kind">{member ? "Membership card" : "Membership application"}</p>
      <p className="mid-status"><span>{status}</span></p>
      {line && <dl className="mid-line"><dt>{line.label}</dt><dd>{line.value}</dd></dl>}
    </article>
  );
}
