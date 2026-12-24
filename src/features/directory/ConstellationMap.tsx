// The drawing inside the directory's map, on mapcn's components (mapcn.tsx): New York's real ground in greys, cut into
// survey sheets, the five constellations lit on it, and a mark for every member. DirectoryMap loads this file, and MapLibre
// with it, only once it is on the page.
import * as React from "react";
import type { LayerSpecification, StyleSpecification } from "maplibre-gl";
import relief from "@/assets/map/nyc-relief.webp?url";
import { cn } from "@/index";
import { CONSTELLATIONS, conName, type ConId } from "./constellations";
import type { MapPin } from "./DirectoryMap";
import { CON_IDS, CROSSES, HUB, LABEL, boundsFor, constellationShapes, geo, hoodShapes, leaders, lngLat, sheets, type XY } from "./geo";
import { Map, MapGeoJSON, MapMarker, MarkerContent, MarkerTooltip, useMap } from "./mapcn";
import { Pin, Star } from "./marks";

/** The ground, this site's own picture (scripts/directory-relief.py): the city's hills and shore, lit from the north-west. */
const RELIEF: [XY, XY, XY, XY] = [[-74.1357421875, 40.913512575], [-73.740234375, 40.913512575], [-73.740234375, 40.547200234], [-74.1357421875, 40.547200234]];
const STYLE: StyleSpecification = {
  version: 8,
  sources: { relief: { type: "image", url: relief, coordinates: RELIEF } },
  layers: [
    { id: "ground", type: "background", paint: { "background-color": "#0d0d0e" } },
    { id: "relief", type: "raster", source: "relief", paint: { "raster-fade-duration": 0, "raster-contrast": 0.12 } },
  ],
};

/** OpenFreeMap's streets and shore (OpenStreetMap data, no key), the origin the CSP already allows for the /account map. */
const TILES = "https://tiles.openfreemap.org/planet";
const road = (id: string, classes: string[], color: string, width: [number, number]): LayerSpecification => ({
  id: `street-${id}`, type: "line", source: "streets", "source-layer": "transportation", filter: ["in", ["get", "class"], ["literal", classes]],
  layout: { "line-cap": "round", "line-join": "round" },
  paint: { "line-color": color, "line-width": ["interpolate", ["linear"], ["zoom"], 10, width[0], 14, width[1]] },
});
const STREETS: LayerSpecification[] = [
  { id: "street-water", type: "fill", source: "streets", "source-layer": "water", paint: { "fill-color": "#0d0d0e", "fill-opacity": 0.7 } },
  road("minor", ["minor", "tertiary", "service"], "rgba(255, 255, 255, 0.1)", [0.3, 0.8]),
  road("major", ["secondary", "primary"], "rgba(255, 255, 255, 0.24)", [0.4, 1.1]),
  road("highway", ["trunk", "motorway"], "rgba(255, 255, 255, 0.55)", [0.7, 1.8]),
];
/** Comes after the rest and under it, so a slow or missing tile server costs the streets and nothing else. */
function Streets() {
  const { map, isLoaded } = useMap();
  React.useEffect(() => {
    if (!isLoaded || map.getSource("streets")) return;
    map.addSource("streets", { type: "vector", url: TILES });
    for (const layer of STREETS) map.addLayer(layer, "geojson-fill-sheets");
  }, [map, isLoaded]);
  return null;
}

/** Keeps the chosen part of the city in the frame, at any size of frame. */
function View({ con, onCentre }: { con: ConId | "all"; onCentre: (centre: XY) => void }) {
  const { map } = useMap();
  const chosen = React.useRef(con);
  React.useEffect(() => {
    const fit = (duration: number) => map.fitBounds(boundsFor(chosen.current), { duration });
    const resized = () => fit(0);
    const moved = () => { const c = map.getCenter(); onCentre([c.lng, c.lat]); };
    map.on("resize", resized);
    map.on("move", moved);
    if (chosen.current !== con) {
      chosen.current = con;
      fit(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : 900);
    }
    return () => { map.off("resize", resized); map.off("move", moved); };
  }, [map, con, onCentre]);
  return null;
}

const at = (xy: XY) => { const [longitude, latitude] = lngLat(xy); return { longitude, latitude }; };

/** How far from a mark, in screen pixels, a finger may land and still open it. */
const REACH = 24;
export type Placed = { pin: MapPin; at: XY };
/** The mark a finger meant: the nearest within reach of those in the frame. */
function Touch({ placed, find }: { placed: Placed[]; find: React.RefObject<((x: number, y: number) => string | undefined) | null> }) {
  const { map } = useMap();
  React.useEffect(() => {
    find.current = (x, y) => {
      const { clientWidth: w, clientHeight: h } = map.getContainer();
      let near: string | undefined, best = REACH;
      for (const s of placed) {
        const p = map.project(lngLat(s.at)), d = Math.hypot(p.x - x, p.y - (s.pin.business ? 12 : 0) - y);
        if (d < best && p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h) { best = d; near = s.pin.key; }
      }
      return near;
    };
    return () => { find.current = null; };
  }, [map, placed, find]);
  return null;
}

export default function ConstellationMap({ placed, con, onCon, onPin, onCentre, find }: {
  placed: Placed[]; con: ConId | "all"; onCon: (con: ConId | "all") => void; onPin: (key: string) => void;
  onCentre: (centre: XY) => void; find: React.RefObject<((x: number, y: number) => string | undefined) | null>;
}) {
  const zoomed = con !== "all";
  const paint = React.useMemo(() => {
    const chosen = ["==", ["get", "con"], con] as ["==", ["get", string], string];
    return {
      shape: { "fill-color": "#ffffff", "fill-opacity": zoomed ? ["case", chosen, 0.34, 0.06] : 0.34 },
      edge: { "line-color": "#ffffff", "line-width": zoomed ? ["case", chosen, 1.8, 0.6] : 1.2, "line-opacity": zoomed ? ["case", chosen, 1, 0.35] : 0.95 },
      hood: { "line-color": "#ffffff", "line-width": 0.6, "line-opacity": zoomed ? ["case", chosen, 0.6, 0.12] : 0.4 },
    } satisfies Record<string, NonNullable<LayerSpecification["paint"]>>;
  }, [con, zoomed]);
  return (
    <Map mapStyle={STYLE} bounds={boundsFor(con)} interactive={false} attributionControl={false} fadeDuration={0} className="dmap-canvas">
      <View con={con} onCentre={onCentre} />
      <Touch placed={placed} find={find} />
      <MapGeoJSON id="sheets" data={sheets} fillPaint={SHEET} linePaint={RULE} />
      <Streets />
      <MapGeoJSON id="constellations" data={constellationShapes} promoteId="con" fillPaint={paint.shape} fillHoverPaint={LIT} linePaint={paint.edge} onClick={({ con: c }) => onCon(c === con ? "all" : c)} />
      <MapGeoJSON id="hoods" data={hoodShapes} linePaint={paint.hood} />
      {!zoomed && <MapGeoJSON id="leaders" data={leaders} linePaint={LEADER} />}
      {CROSSES.map((xy) => <MapMarker key={xy.join()} {...at(xy)}><MarkerContent className="dmap-cross">{null}</MarkerContent></MapMarker>)}
      {!zoomed && CON_IDS.map((id) => <MapMarker key={id} {...at(HUB[id])}><MarkerContent className="dmap-hub">{null}</MarkerContent></MapMarker>)}
      {placed.map(({ pin, at: xy }) => (
        <MapMarker key={pin.key} {...at(xy)} anchor={pin.business ? "bottom" : "center"} className="dmap-mark" onClick={(e) => { e.stopPropagation(); onPin(pin.key); }}>
          <MarkerContent className={cn("mk", `mk--${pin.con}`, zoomed && (pin.con === con ? "is-on" : "is-off"))}>
            <span data-pin={pin.key}>{pin.business ? <Pin /> : <Star />}</span>
          </MarkerContent>
          <MarkerTooltip className="dmap-tip" offset={pin.business ? 30 : 14}><b>{pin.name}</b>{pin.caption && <span>{pin.caption}</span>}<span>{conName(pin.con)}</span></MarkerTooltip>
        </MapMarker>
      ))}
      {zoomed && Object.entries(geo.con[con].hoods).filter(([, h]) => !h.fill).map(([name, h]) => (
        <MapMarker key={`${con}-${name}`} {...at(h.c)} className="dmap-pass"><MarkerContent className="dmap-hood">{name.replace("Central Park West / West 80s–90s", "CPW · West 80s–90s")}</MarkerContent></MapMarker>
      ))}
      {!zoomed && CONSTELLATIONS.map((c) => (
        <MapMarker key={c.id} {...at(LABEL[c.id].at)} onClick={(e) => { e.stopPropagation(); onCon(c.id); }}>
          <MarkerContent className={cn("dmap-name", `dmap-name--${LABEL[c.id].side}`)}>
            <span data-callout={c.id}><b>{c.name}</b><i className={`mdot--${c.id}`} /><small>{c.status}</small></span>
          </MarkerContent>
        </MapMarker>
      ))}
    </Map>
  );
}

const SHEET = {
  "fill-color": ["case", ["==", ["get", "light"], 1], "#ffffff", "#000000"], "fill-opacity": ["get", "strength"], "fill-antialias": false,
} satisfies NonNullable<LayerSpecification["paint"]>;
const RULE = { "line-color": "#ffffff", "line-width": 0.7, "line-opacity": 0.3 };
const LIT = { "fill-opacity": 0.5 };
const LEADER = { "line-color": "#ffffff", "line-width": 1.1, "line-opacity": 0.9 };
