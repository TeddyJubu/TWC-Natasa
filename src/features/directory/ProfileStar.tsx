// The profile star (spec §6): five points, each lit when one part of her page is filled in. The server computes it.
import type { ProfileStar as Star, StarPoint } from "./lexicon-shape";

/** Clockwise from the top, as the spec lists them. */
export const STAR_POINTS: { id: StarPoint; label: string }[] = [
  { id: "cover", label: "Cover" },
  { id: "story", label: "My story" },
  { id: "business", label: "My business" },
  { id: "favorites", label: "Favorites" },
  { id: "looking", label: "Looking for" },
];

const C = 50, R = 47, r = 19;
const at = (deg: number, radius: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(C + radius * Math.cos(a)).toFixed(2)},${(C + radius * Math.sin(a)).toFixed(2)}`;
};
const pointPath = (i: number) => {
  const a = -90 + 72 * i;
  return `M${at(a - 36, r)} L${at(a, R)} L${at(a + 36, r)} Z`;
};
const core = `M${[0, 1, 2, 3, 4].map((i) => at(-90 + 36 + 72 * i, r)).join(" L")} Z`;

export function ProfileStar({ star, own = false }: { star: Star; own?: boolean }) {
  return (
    <div className="lex-star" data-full={star.full || undefined}>
      <svg viewBox="0 0 100 100" role="img" aria-label={`Profile star: ${star.lit} of 5 points lit`}>
        {STAR_POINTS.map((p, i) => <path key={p.id} className="pt" d={pointPath(i)} data-lit={star.points[p.id] || undefined} />)}
        <path className="core" d={core} />
      </svg>
      <div className="lex-star-txt">
        <strong>{star.full ? "A full star" : `${star.lit} of 5 points`}</strong>
        <ul className="lex-star-list" aria-label={own ? "Your star’s points" : "Her star’s points"}>
          {STAR_POINTS.map((p) => (
            <li key={p.id} data-lit={star.points[p.id] || undefined}>
              {p.label}<span className="sr-only">{star.points[p.id] ? ": lit" : ": not yet"}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
