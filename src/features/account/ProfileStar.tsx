// Her profile star on "My profile" (owner's designs, 2026-12-19 and 2026-12-20): a paper star, one arm for each page of
// her Lexicon, with a light inside it that leans toward the point she is on (StarLight). An arm she has begun has a solid
// edge, a lit one carries an ink star at its tip, and the point open in the panel beside it is cobalt in a dashed ring
// that goes along to the next. The light is her constellation's colour (`data-con`), cobalt without one. The drawing is decoration: each point's name is a real button.
import * as React from "react";
import { cn } from "@/index";
import { Changing, Icon, IconButton } from "@/ui";
import type { ConId } from "@/features/directory/constellations";
import type { StarPoint } from "@/features/lexicon/prompts";
import { StarLight } from "./StarLight";
import { BODY, HOLLOWS, TIPS, xy, type Pt } from "./star-light";
import { POINT_LABEL, POINT_ORDER, countLine, pointNumber, type PointProgress } from "./star-points";

/** One arm, open at its foot: the two edges from the star's heart to its tip. */
const arm = (i: number) => `M${xy(HOLLOWS[(i + 4) % 5]!)}L${xy(TIPS[i]!)}L${xy(HOLLOWS[i]!)}`;
/** A small five-pointed star around a tip. */
const small = ([x, y]: Pt, r: number) => `M${Array.from({ length: 10 }, (_, i) => {
  const a = (Math.PI / 5) * i - Math.PI / 2, k = i % 2 ? r * 0.42 : r;
  return `${(x + k * Math.cos(a)).toFixed(1)} ${(y + k * Math.sin(a)).toFixed(1)}`;
}).join("L")}Z`;

export function ProfileStar({ points, lit, current, con, panelId, onPoint }: {
  points: Record<StarPoint, PointProgress>; lit: number; current: StarPoint;
  /** Her constellation, which colours the light. */
  con?: ConId;
  /** The panel a point opens in. */
  panelId: string; onPoint: (point: StarPoint) => void;
}) {
  const [paused, setPaused] = React.useState(false);
  return (
    <div className="me-star" data-con={con} data-paused={paused || undefined}>
      <svg viewBox="0 0 610 627" aria-hidden focusable="false" className="me-star__art"><path d={BODY} className="me-star__paper" /></svg>
      <StarLight key={con} points={points} lit={lit} current={current} paused={paused} />
      <svg viewBox="0 0 610 627" aria-hidden focusable="false" className="me-star__art">
        <path d={BODY} className="me-star__body" />
        {POINT_ORDER.map((p, i) => points[p].done > 0 && <path key={p} d={arm(i)} pathLength={1} className="me-star__arm" />)}
        <g className="me-star__ring" data-at={current}><circle r={17.5} /></g>
        {POINT_ORDER.map((p, i) => <path key={p} d={small(TIPS[i]!, 11)} className="me-star__tip" data-lit={points[p].lit || undefined} data-current={p === current || undefined} />)}
      </svg>
      <p className="me-star__score"><b><Changing>{`${lit}/5`}</Changing></b><span>points lit</span></p>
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
      <IconButton look="plain" label={paused ? "Play the star’s light" : "Pause the star’s light"} className="me-star__pause" onClick={() => setPaused(!paused)}>
        <Icon name={paused ? "play" : "pause"} />
      </IconButton>
    </div>
  );
}

/** The star small, one arm marked: at the head of its card. A begun arm is dotted with the light's colour, a lit one full of it. */
const mini = (r: number, step: number): Pt => {
  const a = (Math.PI / 5) * step - Math.PI / 2;
  return [15 + r * Math.cos(a), 16 + r * Math.sin(a)];
};
const MINI = `M${Array.from({ length: 10 }, (_, i) => xy(mini(i % 2 ? 5.8 : 14, i))).join("L")}Z`;
export function MiniStar({ point, started, lit, current }: { point: StarPoint; started: boolean; lit: boolean; current: boolean }) {
  const i = POINT_ORDER.indexOf(point) * 2, dots = React.useId();
  const path = `M${xy(mini(5.8, i + 9))}L${xy(mini(14, i))}L${xy(mini(5.8, i + 1))}Z`;
  return (
    <svg viewBox="0 0 30 30" aria-hidden focusable="false" className="me-mini">
      <defs><pattern id={dots} width="3" height="3" patternUnits="userSpaceOnUse"><path d="M0 0h1.5v1.5H0zM1.5 1.5H3V3H1.5z" className="me-mini__light" /></pattern></defs>
      <path d={MINI} className="me-mini__body" />
      {(started || lit) && <path d={path} {...(lit ? { className: "me-mini__light" } : { fill: `url(#${dots})` })} />}
      {(started || lit || current) && <path d={path} className="me-mini__arm" data-current={current || undefined} />}
    </svg>
  );
}
