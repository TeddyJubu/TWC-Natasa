// The directory's bar (DESIGN.md "Member directory"): the search, the constellation select (the club's five
// areas and no neighborhoods: owner's request, 2026-12-24) and the canvas's industry pills. The count is announced as a search or filter changes what it shows.
import { FilterPills, SearchField, Select } from "@/ui";
import { CONSTELLATIONS, type ConId } from "./constellations";

export function DirectoryFilters({ query, onQuery, con, onCon, industry, onIndustry, industries, shown, total, loading = false }: {
  query: string; onQuery: (query: string) => void;
  con: ConId | "all"; onCon: (con: ConId | "all") => void;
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
        <SearchField id="directory-search" compact aria-label="Search the directory by name, business, or specialty" value={query} onValue={onQuery} placeholder="Search by name, business, or specialty" spellCheck={false} className="dir-search" />
        <Select compact aria-label="Constellation" className="dir-con" value={con} onValueChange={(next) => onCon(next as ConId | "all")}>
          <option value="all">All five constellations</option>
          {CONSTELLATIONS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
        {loading ? <div className="dir-pills-wait" aria-hidden /> : industries.length > 0 && (
          <FilterPills label="Industry" size="xs" scrolls className="basis-full" value={industry} onChange={onIndustry} options={["All", ...industries].map((name) => ({ value: name, label: name }))} />
        )}
      </div>
      <p aria-live="polite" className="sr-only">{loading ? "" : shown < total ? `${shown} of ${total} members match` : `${total} ${total === 1 ? "member" : "members"}`}</p>
    </>
  );
}
