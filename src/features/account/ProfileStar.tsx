// Her profile star on "My profile" (owner's design, 2026-12-19): a paper star on a field of dots, one arm for each page
// of her Lexicon. An arm she has begun is lime with a solid edge, a lit one carries an ink star at its tip, and the point
// open in the panel beside it is cobalt in a dashed ring. The drawing is decoration: each point's name is a real button.
import * as React from "react";
import { cn } from "@/index";
import type { StarPoint } from "@/features/lexicon/prompts";
import { POINT_LABEL, POINT_ORDER, countLine, pointNumber, type PointProgress } from "./star-points";

type Pt = readonly [number, number];
/** The star's corners on a 610 × 627 field: tip, then the hollow after it, clockwise from the top. */
const CX = 305, CY = 322.35, OUT = 200, IN = 80;
const at = (r: number, step: number): Pt => {
  const a = (Math.PI / 5) * step - Math.PI / 2;
  return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
};
const TIPS = POINT_ORDER.map((_, i) => at(OUT, i * 2));
const HOLLOWS = POINT_ORDER.map((_, i) => at(IN, i * 2 + 1));
const xy = (p: Pt) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
const BODY = `M${TIPS.flatMap((t, i) => [xy(t), xy(HOLLOWS[i]!)]).join("L")}Z`;
/** One arm, open at its foot: the two edges from the star's heart to its tip. */
const arm = (i: number) => `M${xy(HOLLOWS[(i + 4) % 5]!)}L${xy(TIPS[i]!)}L${xy(HOLLOWS[i]!)}`;
/** A small five-pointed star around a tip. */
const small = ([x, y]: Pt, r: number) => `M${Array.from({ length: 10 }, (_, i) => {
  const a = (Math.PI / 5) * i - Math.PI / 2, k = i % 2 ? r * 0.42 : r;
  return `${(x + k * Math.cos(a)).toFixed(1)} ${(y + k * Math.sin(a)).toFixed(1)}`;
}).join("L")}Z`;

export function ProfileStar({ points, lit, current, panelId, onPoint }: {
  points: Record<StarPoint, PointProgress>; lit: number; current: StarPoint;
  /** The panel a point opens in. */
  panelId: string; onPoint: (point: StarPoint) => void;
}) {
  return (
    <div className="me-star">
      <svg viewBox="0 0 610 627" aria-hidden focusable="false" className="me-star__art">
        <path d={BODY} className="me-star__body" />
        {POINT_ORDER.map((p, i) => points[p].done > 0 && <path key={p} d={arm(i)} className="me-star__arm" />)}
        {POINT_ORDER.map((p, i) => (
          <React.Fragment key={p}>
            {p === current && <circle cx={TIPS[i]![0]} cy={TIPS[i]![1]} r={17.5} className="me-star__ring" />}
            <path d={small(TIPS[i]!, 11)} className="me-star__tip" data-lit={points[p].lit || undefined} data-current={p === current || undefined} />
          </React.Fragment>
        ))}
      </svg>
      <p className="me-star__score"><b>{lit}/5</b><span>points lit</span></p>
      <ol aria-label="The five points of your star" className="contents">
        {POINT_ORDER.map((p) => (
          <li key={p} className={cn("me-star__pt", `me-star__pt--${p}`)}>
            {/* eslint-disable-next-line no-restricted-syntax -- the three lines at a star's tip are its button; no library control is drawn like one */}
            <button type="button" aria-pressed={p === current} aria-controls={panelId} onClick={() => onPoint(p)}>
              <span className="me-mono">{pointNumber(p)}</span>
              <b>{POINT_LABEL[p]}</b>
              <small>{countLine(p, points[p])}{points[p].lit && <span className="sr-only">, lit</span>}</small>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The star small, one arm marked: at the head of its card. */
const mini = (r: number, step: number): Pt => {
  const a = (Math.PI / 5) * step - Math.PI / 2;
  return [15 + r * Math.cos(a), 16 + r * Math.sin(a)];
};
const MINI = `M${Array.from({ length: 10 }, (_, i) => xy(mini(i % 2 ? 5.8 : 14, i))).join("L")}Z`;
export function MiniStar({ point, started, current }: { point: StarPoint; started: boolean; current: boolean }) {
  const i = POINT_ORDER.indexOf(point) * 2;
  return (
    <svg viewBox="0 0 30 30" aria-hidden focusable="false" className="me-mini">
      <path d={MINI} className="me-mini__body" />
      <path d={`M${xy(mini(5.8, i + 9))}L${xy(mini(14, i))}L${xy(mini(5.8, i + 1))}Z`} className="me-mini__arm" data-started={started || undefined} data-current={current || undefined} />
    </svg>
  );
}
