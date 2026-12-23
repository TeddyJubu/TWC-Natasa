// MapLibre for jsdom, which has no WebGL: a map that loads at once, puts its markers in the page and knows where a place
// lands in a 326 × 400 frame, but paints nothing. Use: vi.mock("maplibre-gl", () => import("@/test/fake-maplibre")).
type LngLat = [number, number];
type Handler = (e: unknown) => void;
const FRAME = { width: 326, height: 400 };
const mercator = (lat: number) => (Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) * 180) / Math.PI;

/** The maps on the page, newest last. */
export const maps: Map[] = [];
/** Set false for a browser without WebGL2. */
export const webgl = { on: true };

export const setWorkerUrl = () => {};
export class Map {
  painter: object | undefined = webgl.on ? {} : undefined;
  bounds: [LngLat, LngLat];
  /** Every fitBounds' duration. */
  moves: number[] = [];
  layers: Record<string, { paint: Record<string, unknown> }> = {};
  sources: Record<string, unknown> = {};
  handlers: Record<string, Handler[]> = {};
  container: HTMLElement;
  constructor(options: { container: HTMLElement; bounds: [LngLat, LngLat] }) {
    this.container = options.container;
    this.bounds = options.bounds;
    if (this.painter) maps.push(this);
  }
  on(type: string, ...rest: [Handler] | [string, Handler]) {
    const [layer, handler] = rest.length === 2 ? rest : ["", rest[0]];
    (this.handlers[type + layer] ??= []).push(handler);
    if (type === "load") queueMicrotask(() => handler({}));
  }
  off(type: string, ...rest: [Handler] | [string, Handler]) {
    const [layer, handler] = rest.length === 2 ? rest : ["", rest[0]];
    this.handlers[type + layer] = (this.handlers[type + layer] ?? []).filter((h) => h !== handler);
  }
  fire(name: string, e: unknown = {}) { for (const h of this.handlers[name] ?? []) h(e); }
  addSource(id: string, source: unknown) { this.sources[id] = source; }
  getSource(id: string) { return this.sources[id]; }
  removeSource(id: string) { delete this.sources[id]; }
  addLayer(layer: { id: string; paint: Record<string, unknown> }) { this.layers[layer.id] = { paint: { ...layer.paint } }; }
  getLayer(id: string) { return this.layers[id]; }
  removeLayer(id: string) { delete this.layers[id]; }
  setPaintProperty(id: string, key: string, value: unknown) { this.layers[id]!.paint[key] = value; }
  setFeatureState() {}
  getCanvas() { return document.createElement("canvas"); }
  getContainer() { return { clientWidth: FRAME.width, clientHeight: FRAME.height }; }
  getCenter() { const [[w, s], [e, n]] = this.bounds; return { lng: (w + e) / 2, lat: (s + n) / 2 }; }
  fitBounds(bounds: [LngLat, LngLat], { duration }: { duration: number }) { this.bounds = bounds; this.moves.push(duration); this.fire("move"); }
  project([lng, lat]: LngLat) {
    const [[w, s], [e, n]] = this.bounds;
    const scale = Math.min(FRAME.width / (e - w), FRAME.height / (mercator(n) - mercator(s)));
    return { x: FRAME.width / 2 + (lng - (w + e) / 2) * scale, y: FRAME.height / 2 - (mercator(lat) - (mercator(s) + mercator(n)) / 2) * scale };
  }
  remove() { const i = maps.indexOf(this); if (i >= 0) maps.splice(i, 1); }
}
export class Marker {
  element: HTMLElement;
  at: LngLat = [0, 0];
  constructor({ element }: { element: HTMLElement }) { this.element = element; }
  setLngLat(at: LngLat) { this.at = at; return this; }
  getLngLat() { return { lng: this.at[0], lat: this.at[1] }; }
  getElement() { return this.element; }
  addTo(map: Map) { map.container.append(this.element); return this; }
  remove() { this.element.remove(); return this; }
}
export class Popup {
  content: HTMLElement | null = null;
  setMaxWidth() { return this; }
  setDOMContent(content: HTMLElement) { this.content = content; return this; }
  setLngLat() { return this; }
  addTo(map: Map) { map.container.append(this.content!); return this; }
  remove() { this.content?.remove(); return this; }
}
