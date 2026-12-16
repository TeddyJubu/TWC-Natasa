// The directory's bar (DESIGN.md "Member directory"): the search, the constellation select and the neighborhoods, each
// with how many members it holds, then the count the page announces as a search or filter changes what it shows.
import * as React from "react";
import { Field, FilterPills, SearchField, Select, TextAnchor } from "@/ui";
import { CONSTELLATIONS, type ConId } from "./constellations";

export function DirectoryFilters({ query, onQuery, con, onCon, hood, onHood, hoods, inCon, shown, total }: {
  query: string; onQuery: (query: string) => void;
  con: ConId | "all"; onCon: (con: ConId | "all") => void;
  hood: string; onHood: (hood: string) => void;
  /** The neighborhoods of the chosen constellation, with how many members each holds. */
  hoods: { name: string; count: number }[];
  /** Members in the chosen constellation; `shown` match the search and neighborhood too; `total` in the directory. */
  inCon: number; shown: number; total: number;
}) {
  const conId = React.useId();
  return (
    <>
      <div className="dir-bar">
        <SearchField compact aria-label="Search the directory by name, business, or specialty" value={query} onValue={onQuery} placeholder="Search by name, business, or specialty" spellCheck={false} className="dir-search" />
        <Field id={conId} label="Constellation" className="dir-hood">
          <Select compact value={con} onValueChange={(next) => onCon(next as ConId | "all")}>
            <option value="all">All five constellations</option>
            {CONSTELLATIONS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <FilterPills label="Filter by neighborhood" size="xs" scrolls className="basis-full" value={hood} onChange={onHood}
          options={[{ value: "All", label: "All", count: inCon }, ...hoods.map((h) => ({ value: h.name, label: h.name, count: h.count }))]} />
      </div>
      {/* Announced, so a search or filter says what it found (the grid itself changes silently). */}
      <div className="dir-count">
        <p aria-live="polite">{shown < total ? `${shown} of ${total} match` : `${total} ${total === 1 ? "member" : "members"}`}</p>
        {/* Below 901px the map follows the people instead of standing beside them. */}
        <TextAnchor look="quiet" href="#directory-map" className="dir-tomap">Map <span aria-hidden>↓</span></TextAnchor>
      </div>
    </>
  );
}
