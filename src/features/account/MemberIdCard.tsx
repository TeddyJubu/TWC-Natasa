import { ConstellationLogo } from "@/index";
import { Portrait } from "@/ui";
import { CONSTELLATIONS as CANVAS } from "@/app/canvas/constellations";
import type { ConId } from "@/features/directory/constellations";
import { conOf } from "@/features/directory/people";
import GEO from "@/features/directory/map-geo.json";

/**
 * Her membership card (owner's design, 2026-12-18: the vintage ID card, on /account only; the Lexicon card stays the
 * card members see of each other). While she waits it is her membership application, stamped Under review; once she
 * is welcomed in, her membership card with her member number and the day she joined. Every fact is hers or an admin's:
 * one she hasn't set is dropped, never filled in (no application number: applications have none), and the map draws
 * only her constellation's neighborhoods, no other stars.
 */
export type IdFacts = {
  name: string; avatar?: string; profession: string; neighborhood: string;
  status: "approved" | "pending"; applied: boolean;
  catalogueNumber: number | null; memberSince: string | null; appliedAt?: string;
};

const SHORT = { nb: "NB", wq: "WQ", sb: "SB", uptown: "UP", downtown: "DT" } as const satisfies Record<ConId, string>;
type Hood = { d: string; c: [number, number] };
const MAP = GEO as unknown as { con: Record<ConId, { bb: [number, number, number, number]; hoods: Record<string, Hood> }> };

/** Imported records may say "Greenpoint, Brooklyn" (as `conOf` reads them). */
const hoodName = (hood: string) => hood.split(",")[0]!.trim();

const dateOf = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" }) : null;

/** "NB-000012": her constellation's letters (when she has one) and her catalogue number. */
const memberNumber = (n: number, con?: ConId) => `${con ? `${SHORT[con]}-` : "No. "}${String(n).padStart(6, "0")}`;

export function MemberIdCard({ facts }: { facts: IdFacts }) {
  const hood = facts.neighborhood.trim();
  const con = hood ? conOf(hood) : undefined;
  const group = con ? CANVAS.find((c) => c.short === SHORT[con]) : undefined;
  // A neighborhood the map has no shape for (Elmhurst, Forest Hills…) gets no map: one without her star isn't her place.
  const mapped = con && Object.hasOwn(MAP.con[con].hoods, hoodName(hood)) ? con : undefined;
  const member = facts.status === "approved";
  const name = facts.name.trim();
  const number = member && facts.catalogueNumber !== null ? memberNumber(facts.catalogueNumber, con) : null;
  const date = member ? dateOf(facts.memberSince) : dateOf(facts.appliedAt);
  const stamp = member ? "Member" : facts.applied ? "Under review" : "Not yet applied";
  const rows = [
    name && { label: "Name", value: name },
    facts.profession.trim() && { label: "Profession", value: facts.profession.trim(), narrow: true },
    hood && { label: "Neighborhood", value: hood },
    group && { label: "Constellation", value: group.name },
  ].filter(Boolean) as { label: string; value: string; narrow?: boolean }[];
  const hoods = group?.hoods.split(" — ") ?? [];

  return (
    <article className="mid" aria-label={member ? "Your membership card" : "Your membership application"} data-status={member ? "member" : facts.applied ? "review" : "none"}>
      <div className="mid-frame"><div className="mid-gap"><div className="mid-line"><div className="mid-body">
        <div className="mid-brand">
          <ConstellationLogo variant="ink" size={null} alt="" sizes="36px" className="mid-mark" />
          <span>The Women’s<br />Collective</span>
        </div>
        <h3 className="mid-title">{group ? `${group.name} Women’s Collective` : "The Women’s Collective"}</h3>
        <p className="mid-kind">{member ? "Membership card" : "Membership application"}</p>

        <div className="mid-who">
          <div className="mid-photo"><Portrait name={name} src={facts.avatar} /></div>
          {rows.length > 0 && (
            <dl className="mid-facts">
              {rows.map((r) => (
                <div key={r.label} className={r.narrow ? "mid-narrow" : undefined}><dt>{r.label}</dt><dd>{r.value}</dd></div>
              ))}
            </dl>
          )}
        </div>

        {(number || date) && (
          <dl className="mid-nos">
            {number && <div><dt>Member no.</dt><dd>{number}</dd></div>}
            {date && <div><dt>{member ? "Member since" : "Application date"}</dt><dd>{date}</dd></div>}
          </dl>
        )}

        <div className={mapped ? "mid-place" : "mid-place mid-place--alone"}>
          {mapped && <ConstellationMap con={mapped} mine={hoodName(hood)} />}
          <div className="mid-status">
            <p>{member ? "Status" : "Application status"}</p>
            <p className="mid-stamp"><span>{stamp}</span></p>
          </div>
        </div>

        {hoods.length > 0 && (
          <div className="mid-foot">
            <p className="mid-foot-head">Your place in the constellation</p>
            <p className="mid-foot-hoods">{hoods.map((h, i) => <span key={h}>{h}{i < hoods.length - 1 && <>{"\u00a0"}<span aria-hidden>•</span> </>}</span>)}</p>
          </div>
        )}
      </div></div></div></div>
    </article>
  );
}

/**
 * Her constellation as the card draws it: a star at the heart of each of its neighborhoods, joined by the shortest
 * lines that link them all (a spanning tree, so it reads as a constellation), her own star larger and named in cobalt.
 * Faint dotted outlines of the neighborhoods behind. Real geography only, no stars that stand for nobody.
 */
function ConstellationMap({ con, mine }: { con: ConId; mine: string }) {
  const { bb, hoods } = MAP.con[con];
  const stars = Object.entries(hoods).map(([name, h]) => ({ name, x: h.c[0], y: h.c[1], d: h.d }));
  const named = stars.length <= 4 ? stars : stars.filter((s) => s.name === mine);
  const pad = Math.max(bb[2], bb[3]) * 0.07;
  const box = [bb[0] - pad, bb[1] - pad, bb[2] + pad * 2, bb[3] + pad * 2];
  // One card unit in map units: the map is about 270 × 190 card units, and whichever side the shape fills sets the scale.
  const u = Math.max(box[2] / 270, box[3] / 190);
  return (
    <svg className="mid-map" viewBox={box.join(" ")} aria-hidden focusable="false" preserveAspectRatio="xMidYMid meet">
      {stars.map((s) => <path key={`o-${s.name}`} d={s.d} className="mid-map-hood" />)}
      {tree(stars).map(([a, b]) => <line key={`${a.name}-${b.name}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="mid-map-link" />)}
      {stars.map((s) => <path key={s.name} d={star(s.x, s.y, (s.name === mine ? 9 : 6) * u)} className={s.name === mine ? "mid-map-star mid-map-star--mine" : "mid-map-star"} />)}
      {named.map((s) => (
        <text key={`t-${s.name}`} x={s.x} y={s.y - 12 * u} fontSize={11 * u} textAnchor="middle" className={s.name === mine ? "mid-map-name mid-map-name--mine" : "mid-map-name"}>{s.name}</text>
      ))}
    </svg>
  );
}

type Pt = { name: string; x: number; y: number };
/** The shortest set of lines that joins every star (Prim's): a handful of points, so the plain way. */
function tree(pts: Pt[]): [Pt, Pt][] {
  if (pts.length < 2) return [];
  const inTree = [pts[0]!];
  const rest = pts.slice(1);
  const out: [Pt, Pt][] = [];
  while (rest.length) {
    let best: [number, Pt, number] = [Infinity, inTree[0]!, 0];
    for (const a of inTree) rest.forEach((b, i) => { const d = Math.hypot(a.x - b.x, a.y - b.y); if (d < best[0]) best = [d, a, i]; });
    const [b] = rest.splice(best[2], 1);
    out.push([best[1], b!]);
    inTree.push(b!);
  }
  return out;
}

/** A five-pointed star centred on (x, y). */
function star(x: number, y: number, r: number) {
  const p = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const k = i % 2 ? r * 0.42 : r;
    return `${(x + k * Math.cos(a)).toFixed(2)} ${(y + k * Math.sin(a)).toFixed(2)}`;
  });
  return `M${p.join("L")}Z`;
}
