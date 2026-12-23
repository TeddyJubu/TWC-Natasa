// mapcn's map components (https://www.mapcn.dev, `@mapcn/map`), the parts the directory's map uses, copied in as shadcn
// components are. Changed from the original: one `mapStyle` in place of its light and dark CARTO basemaps (and so no theme
// detection and no style swap), and MapLibre's worker is this site's own file, never unpkg's (the CSP's `worker-src 'self'`).
// It loads MapLibre and its stylesheet, so only a lazily loaded module may import it.
//
// MIT License. Copyright (c) 2025 Anmoldeep Singh.
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation
// files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy,
// modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
// Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice
// shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY
// OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
// PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR
// THE USE OR OTHER DEALINGS IN THE SOFTWARE.
import type * as GeoJSON from "geojson";
import type * as MapLibreGL from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import * as React from "react";
import { createPortal } from "react-dom";
import { cn } from "@/index";

type MapLibreModule = typeof MapLibreGL;
let maplibrePromise: Promise<MapLibreModule> | null = null;
function loadMapLibre() {
  maplibrePromise ??= import("maplibre-gl").then((lib) => {
    lib.setWorkerUrl(workerUrl);
    return lib;
  }).catch((error) => {
    maplibrePromise = null;
    throw error;
  });
  return maplibrePromise;
}

function mergeHoverPaint<T extends object>(paint: T, hoverPaint: T | undefined): T {
  if (!hoverPaint) return paint;
  const merged = { ...paint } as Record<string, unknown>;
  for (const [key, hoverValue] of Object.entries(hoverPaint)) {
    const baseValue = merged[key];
    merged[key] = baseValue === undefined ? hoverValue : ["case", ["boolean", ["feature-state", "hover"], false], hoverValue, baseValue];
  }
  return merged as T;
}

type MapContextValue = { map: MapLibreGL.Map; mapLib: MapLibreModule; isLoaded: boolean };
const MapContext = React.createContext<MapContextValue | null>(null);
// eslint-disable-next-line react-refresh/only-export-components -- mapcn keeps its hook beside its components
export function useMap() {
  const context = React.useContext(MapContext);
  if (!context) throw new Error("useMap must be used within a Map component");
  return context;
}

type MapProps = { children?: React.ReactNode; className?: string; mapStyle: MapLibreGL.StyleSpecification } & Omit<MapLibreGL.MapOptions, "container" | "style">;
/** The map itself. Its options and style are read once, as it is made; a browser that can't draw it throws while rendering, for an error boundary. */
export function Map({ children, className, mapStyle, ...options }: MapProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const [instance, setInstance] = React.useState<{ map: MapLibreGL.Map; mapLib: MapLibreModule } | null>(null);
  const [isLoaded, setIsLoaded] = React.useState(false);
  const initial = React.useRef({ options, mapStyle });
  React.useEffect(() => {
    let cancelled = false;
    let map: MapLibreGL.Map | undefined;
    loadMapLibre().then((mapLib) => {
      if (cancelled || !containerRef.current) return;
      const made = new mapLib.Map({ container: containerRef.current, style: initial.current.mapStyle, renderWorldCopies: false, ...initial.current.options });
      // No painter means WebGL2 is unavailable.
      if (!made.painter) throw new Error("WebGL2 is unavailable");
      map = made;
      made.on("load", () => setIsLoaded(true));
      setInstance({ map: made, mapLib });
    }).catch((error) => {
      if (!cancelled) setInstance(() => { throw error; });
    });
    return () => {
      cancelled = true;
      map?.remove();
      setIsLoaded(false);
      setInstance(null);
    };
  }, []);
  const value = React.useMemo(() => instance && { ...instance, isLoaded }, [instance, isLoaded]);
  return (
    <MapContext.Provider value={value}>
      <div ref={containerRef} className={cn("relative h-full w-full", className)}>{value && children}</div>
    </MapContext.Provider>
  );
}

const MarkerContext = React.createContext<MapLibreGL.Marker | null>(null);
function useMarker() {
  const marker = React.useContext(MarkerContext);
  if (!marker) throw new Error("Marker components must be used within MapMarker");
  return marker;
}

type MapMarkerProps = { longitude: number; latitude: number; children: React.ReactNode; onClick?: (e: MouseEvent) => void } & Omit<MapLibreGL.MarkerOptions, "element">;
export function MapMarker({ longitude, latitude, children, onClick, ...markerOptions }: MapMarkerProps) {
  const { map, mapLib } = useMap();
  const latest = React.useRef(onClick);
  latest.current = onClick;
  const [marker] = React.useState(() => {
    const made = new mapLib.Marker({ ...markerOptions, element: document.createElement("div") }).setLngLat([longitude, latitude]);
    made.getElement().addEventListener("click", (e) => latest.current?.(e));
    return made;
  });
  React.useEffect(() => {
    marker.addTo(map);
    return () => { marker.remove(); };
  }, [map, marker]);
  React.useEffect(() => {
    const at = marker.getLngLat();
    if (at.lng !== longitude || at.lat !== latitude) marker.setLngLat([longitude, latitude]);
  }, [marker, longitude, latitude]);
  return <MarkerContext.Provider value={marker}>{children}</MarkerContext.Provider>;
}

export function MarkerContent({ children, className }: { children: React.ReactNode; className?: string }) {
  return createPortal(<div className={cn("relative cursor-pointer", className)}>{children}</div>, useMarker().getElement());
}

/** Shown while the pointer is on its marker. */
export function MarkerTooltip({ children, className, offset = 16 }: { children: React.ReactNode; className?: string; offset?: number }) {
  const marker = useMarker();
  const { map, mapLib } = useMap();
  const [container] = React.useState(() => document.createElement("div"));
  React.useEffect(() => {
    const tooltip = new mapLib.Popup({ offset, closeOnClick: true, closeButton: false }).setMaxWidth("none").setDOMContent(container);
    const show = () => { tooltip.setLngLat(marker.getLngLat()).addTo(map); };
    const hide = () => { tooltip.remove(); };
    const el = marker.getElement();
    el.addEventListener("mouseenter", show);
    el.addEventListener("mouseleave", hide);
    return () => {
      el.removeEventListener("mouseenter", show);
      el.removeEventListener("mouseleave", hide);
      tooltip.remove();
    };
  }, [map, mapLib, marker, container, offset]);
  return createPortal(<div className={cn("pointer-events-none", className)}>{children}</div>, container);
}

type MapFillPaint = NonNullable<MapLibreGL.FillLayerSpecification["paint"]>;
type MapLinePaint = NonNullable<MapLibreGL.LineLayerSpecification["paint"]>;
type MapGeoJSONProps<P> = {
  data: GeoJSON.FeatureCollection<GeoJSON.Geometry, P>;
  /** Names its layers `geojson-fill-<id>` and `geojson-line-<id>`. */
  id: string;
  /** Feature property to promote to the feature id; `fillHoverPaint` needs it. */
  promoteId?: string;
  /** Left out, the shapes have no fill (or no outline). */
  fillPaint?: MapFillPaint;
  linePaint?: MapLinePaint;
  fillHoverPaint?: MapFillPaint;
  /** Listens on the fill. */
  onClick?: (properties: P) => void;
};
/** GeoJSON as a fill and an outline. */
export function MapGeoJSON<P extends GeoJSON.GeoJsonProperties>({ data, id, promoteId, fillPaint, linePaint, fillHoverPaint, onClick }: MapGeoJSONProps<P>) {
  const { map, isLoaded } = useMap();
  const sourceId = `geojson-source-${id}`, fillLayerId = `geojson-fill-${id}`, lineLayerId = `geojson-line-${id}`;
  const fill = React.useMemo(() => fillPaint && mergeHoverPaint(fillPaint, fillHoverPaint), [fillPaint, fillHoverPaint]);
  const interactive = !!onClick && !!fillPaint;
  const latest = React.useRef(onClick);
  latest.current = onClick;

  React.useEffect(() => {
    if (!isLoaded) return;
    map.addSource(sourceId, { type: "geojson", data, ...(promoteId ? { promoteId } : {}) });
    return () => {
      try {
        for (const layer of [lineLayerId, fillLayerId]) if (map.getLayer(layer)) map.removeLayer(layer);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch { /* the map is already gone */ }
    };
  }, [isLoaded, map, data, promoteId, sourceId, fillLayerId, lineLayerId]);

  React.useEffect(() => {
    if (!isLoaded || !map.getSource(sourceId)) return;
    if (fill) {
      if (!map.getLayer(fillLayerId)) map.addLayer({ id: fillLayerId, type: "fill", source: sourceId, paint: fill });
      else for (const [key, value] of Object.entries(fill)) map.setPaintProperty(fillLayerId, key as keyof MapFillPaint, value as never);
    }
    if (linePaint) {
      if (!map.getLayer(lineLayerId)) map.addLayer({ id: lineLayerId, type: "line", source: sourceId, paint: linePaint });
      else for (const [key, value] of Object.entries(linePaint)) map.setPaintProperty(lineLayerId, key as keyof MapLinePaint, value as never);
    }
  }, [isLoaded, map, data, promoteId, sourceId, fillLayerId, lineLayerId, fill, linePaint]);

  React.useEffect(() => {
    if (!isLoaded || !interactive) return;
    let hovered: string | number | undefined;
    const setHover = (next: string | number | undefined) => {
      if (next === hovered) return;
      if (map.getSource(sourceId)) {
        if (hovered !== undefined) map.setFeatureState({ source: sourceId, id: hovered }, { hover: false });
        if (next !== undefined) map.setFeatureState({ source: sourceId, id: next }, { hover: true });
      }
      hovered = next;
      map.getCanvas().style.cursor = next === undefined ? "" : "pointer";
    };
    const move = (e: MapLibreGL.MapLayerMouseEvent) => setHover(e.features?.[0]?.id);
    const leave = () => setHover(undefined);
    const click = (e: MapLibreGL.MapLayerMouseEvent) => {
      const feature = e.features?.[0];
      if (feature) latest.current?.(feature.properties as P);
    };
    map.on("mousemove", fillLayerId, move);
    map.on("mouseleave", fillLayerId, leave);
    map.on("click", fillLayerId, click);
    return () => {
      map.off("mousemove", fillLayerId, move);
      map.off("mouseleave", fillLayerId, leave);
      map.off("click", fillLayerId, click);
    };
  }, [isLoaded, map, sourceId, fillLayerId, interactive]);
  return null;
}
