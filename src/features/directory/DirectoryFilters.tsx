// The directory's bar (DESIGN.md "Member directory"): the search, the constellation select, for members a quiet
// neighborhood select beside it, and the canvas's industry pills. The count is announced as a search or filter changes what it shows.
import { FilterPills, SearchField, Select } from "@/ui";
import { CONSTELLATIONS, type ConId } from "./constellations";

export function DirectoryFilters({ query, onQuery, con, onCon, hood = "", onHood, hoods = [], industry, onIndustry, industries, shown, total, loading = false }: {
  query: string; onQuery: (query: string) => void;
  con: ConId | "all"; onCon: (con: ConId | "all") => void;
  /** "" is every neighborhood. */
  hood?: string;
  /** Left out on the visitor's page: no neighborhood select, and the constellation select says "Neighborhood" beside it, as the Claude export draws it. */
  onHood?: (hood: string) => void;
  /** The neighborhoods of the chosen constellation, with how many members each holds. */
  hoods?: { name: string; count: number }[];
  /** "All", or one of `industries`: those a listed member has. With none known there are no pills. */
  industry: string; onIndustry: (industry: string) => void;
  industries: readonly string[];
  /** Members who match everything chosen, of `total` in the directory. */
  shown: number; total: number;
  /** Her members are on their way: the pills' row is kept for them, and no count is said. */
  loading?: boolean;
}) {
  return (
    <>
      <div className="dir-bar">
        <SearchField compact aria-label="Search the directory by name, business, or specialty" value={query} onValue={onQuery} placeholder="Search by name, business, or specialty" spellCheck={false} className="dir-search" />
        {!onHood && <span className="dir-con-l" aria-hidden>Neighborhood</span>}
        <Select compact aria-label={onHood ? "Constellation" : "Neighborhood"} className="dir-con" value={con} onValueChange={(next) => onCon(next as ConId | "all")}>
          <option value="all">All five constellations</option>
          {CONSTELLATIONS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        {onHood && <Select compact aria-label="Neighborhood" className="dir-hood" value={hood || "all"} onValueChange={(next) => onHood(next === "all" ? "" : next)}>
          <option value="all">All neighborhoods</option>
          {hoods.map((h) => <option key={h.name} value={h.name}>{`${h.name} (${h.count})`}</option>)}
        </Select>}
        {loading ? <div className="dir-pills-wait" aria-hidden /> : industries.length > 0 && (
          <FilterPills label="Industry" size="xs" scrolls className="basis-full" value={industry} onChange={onIndustry} options={["All", ...industries].map((name) => ({ value: name, label: name }))} />
        )}
      </div>
      <p aria-live="polite" className="sr-only">{loading ? "" : shown < total ? `${shown} of ${total} members match` : `${total} ${total === 1 ? "member" : "members"}`}</p>
    </>
  );
}
