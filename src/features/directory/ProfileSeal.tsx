// Her seal (owner's design, 2026-12-19): her constellation and her number round her profile star (spec §6), an arm
// inked for each part of her page that is filled in and the heart gold when all five are.
import * as React from "react";
import { conName } from "./constellations";
import type { LexiconCard, ProfileStar, StarPoint } from "./lexicon-shape";

/** Clockwise from the top, as the spec lists them. */
const STAR_POINTS: readonly StarPoint[] = ["cover", "story", "business", "favorites", "looking"];

const C = 70, R = 24, r = 9.6;
const at = (deg: number, radius: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(C + radius * Math.cos(a)).toFixed(2)},${(C + radius * Math.sin(a)).toFixed(2)}`;
};
const arm = (i: number) => {
  const a = -90 + 72 * i;
  return `M${at(a - 36, r)} L${at(a, R)} L${at(a + 36, r)} Z`;
};
const heart = `M${[0, 1, 2, 3, 4].map((i) => at(-90 + 36 + 72 * i, r)).join(" L")} Z`;

export function ProfileSeal({ card, star }: { card: Pick<LexiconCard, "constellation" | "catalogueNumber">; star: ProfileStar }) {
  const ring = React.useId();
  const club = card.constellation ? `${conName(card.constellation)} Women’s Collective` : "The Women’s Collective";
  return (
    <svg viewBox="0 0 140 140" role="img" aria-label={`Profile star: ${star.lit} of 5 points lit`} className="book-seal" data-full={star.full || undefined}>
      <circle cx={C} cy={C} r="69" className="book-seal__disc" />
      <circle cx={C} cy={C} r="62" className="book-seal__line" /><circle cx={C} cy={C} r="41" className="book-seal__line" />
      <defs><path id={ring} d={`M${C},${C + 48.5} a48.5,48.5 0 1 1 0.01,0`} /></defs>
      <text className="book-seal__text"><textPath href={`#${ring}`} textLength="298" lengthAdjust="spacing">{club} • Member no. {card.catalogueNumber} •</textPath></text>
      {STAR_POINTS.map((p, i) => <path key={p} d={arm(i)} className="book-seal__arm" data-lit={star.points[p] || undefined} />)}
      <path d={heart} className="book-seal__heart" />
    </svg>
  );
}
