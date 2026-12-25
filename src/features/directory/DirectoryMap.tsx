// The directory's map (owner's request, 2026-12-23: a dark survey map in place of the canvas's planning map, built on
// mapcn): New York's ground in greys under a survey grid, the five constellations lit on it, a line from each name to its
// hub, a star for every member it can place and a pin for a Business member. Geography only: no address, and nobody's
// position is more precise than her neighborhood. Choosing a constellation zooms to it (eased, at once under reduced
// motion) and dims the other four; a mark opens her profile. A finger gets help: on the whole map it picks a constellation,
// zoomed in it opens the mark nearest to where it landed.
// The map is a picture for the pointer: nothing in it is a tab stop or a control a screen reader is offered. The keyboard
// path is the page's constellation select and the grid of cards, which open the same dialog (owner's answer to question
// 26, audit A-49), and it is also the way when a browser can't draw the map.
import * as React from "react";
import { cn } from "@/index";
import { useFocusLanding } from "@/app/layout/focus-landing";
import { Button, Icon } from "@/ui";
import type { ConId } from "./constellations";
import { boundsFor, degrees, geo, type XY } from "./geo";
import { Pin, Star } from "./marks";

/** A member the map may show: placed at one of her neighborhood's spots, never at an address. */
export type MapPin = { key: string; name: string; hood: string; con: ConId; caption: string; /** Business or Nonprofit: a pin in place of the star. */ business?: boolean };

const ConstellationMap = React.lazy(() => import("./ConstellationMap"));

/** Each neighborhood's spots are handed out in order, so two members never share one until the list runs out. */
function place(pins: MapPin[]) {
  const used: Record<string, number> = {};
  return pins.flatMap((pin) => {
    const spots = geo.spots[pin.hood];
    if (!spots) return [];
    const slot = (used[pin.hood] = (used[pin.hood] ?? 0) + 1) - 1;
    return [{ pin, at: spots[slot % spots.length]! }];
  });
}
const START = boundsFor("all"), MIDDLE: XY = [(START[0][0] + START[1][0]) / 2, (START[0][1] + START[1][1]) / 2];

/** MapLibre can't draw everywhere (no WebGL, or its file never came): the page says so and goes on. */
class IfDrawn extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <p className="dmap-none">The map can’t be drawn in this browser. The constellation menu and the cards show the same members.</p>
      : this.props.children;
  }
}

export function DirectoryMap({ pins, con, onCon, onPin }: {
  pins: MapPin[]; con: ConId | "all"; onCon: (con: ConId | "all") => void;
  /** Opens her profile. */
  onPin: (key: string) => void;
}) {
  const zoomed = con !== "all";
  // "All five constellations" goes once the map shows them: focus stays with the map (MEM-1).
  const land = useFocusLanding();
  const figure = React.useRef<HTMLElement>(null);
  const placed = React.useMemo(() => place(pins), [pins]);
  const [centre, setCentre] = React.useState<XY>(MIDDLE);
  // Drawn in the browser only.
  const [here, setHere] = React.useState(false);
  React.useEffect(() => setHere(true), []);

  // A finger covers several marks on the whole map, so there a tap on one zooms to her constellation; zoomed in, it opens
  // the nearest within reach. A mouse keeps the mark under its pointer.
  const finger = React.useRef(false);
  const find = React.useRef<((x: number, y: number) => string | undefined) | null>(null);
  const tap = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!finger.current) return;
    if (!zoomed) {
      const key = (e.target as Element).closest(".mk")?.querySelector("[data-pin]")?.getAttribute("data-pin");
      const on = placed.find(({ pin }) => pin.key === key);
      if (on) { e.stopPropagation(); onCon(on.pin.con); }
      return;
    }
    const r = e.currentTarget.getBoundingClientRect(), key = find.current?.(e.clientX - r.left, e.clientY - r.top);
    if (key) { e.stopPropagation(); onPin(key); }
  };

  return (
    <figure ref={figure} tabIndex={-1} className="dmap-wrap outline-none" id="directory-map">
      <IfDrawn>
        <div className="dmap-box">
          <div
            role="img" aria-label="Map of New York with the five constellations and a mark for each member" className="dmap"
            onPointerDown={(e) => { finger.current = e.pointerType === "touch"; }} onClickCapture={tap}
          >
            {here && <React.Suspense fallback={null}><ConstellationMap placed={placed} con={con} onCon={onCon} onPin={onPin} onCentre={setCentre} find={find} /></React.Suspense>}
            <p className={cn("dmap-at", zoomed && "is-low")}>{degrees(centre[1], ["N", "S"])}<br />{degrees(centre[0], ["E", "W"])}</p>
          </div>
          {zoomed && <Button variant="outline" size="compact" className="dmap-all" onClick={() => { onCon("all"); land(() => figure.current); }}><Icon name="arrow-left" />All five constellations</Button>}
        </div>
      </IfDrawn>
      <figcaption>
        <div className="dmap-lgd">
          <b>Legend</b>
          <span><Pin />Business member</span>
          <span><Star />Member</span>
          <span><i className="dmap-hub" />Constellation hub</span>
        </div>
        <p>Tap a constellation to filter the directory, or a star or a pin to open her profile; the menu and the cards do the same from the keyboard. Members show at their neighborhood only, never an address.</p>
        <p className="dmap-src">Streets: <a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> · © <a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">OpenMapTiles</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> · Relief: USGS</p>
      </figcaption>
    </figure>
  );
}
