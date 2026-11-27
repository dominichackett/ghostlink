/**
 * MapLibre controller for the Dashboard map (Req 47.1-47.5, 49.4, 49.5).
 * The tileset, style and glyphs are same-origin files served by the GhostLink server, so the map works
 * with no internet. `maplibre-gl` and `pmtiles` are imported on first use, which keeps this module
 * loadable in Node for tests of the pure helpers.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Map as MapLibreMap, Marker as MapLibreMarker, RequestParameters, StyleSpecification } from "maplibre-gl";
import { mapAttribution } from "../../copy/terms";
import type { MapTheme } from "../../design/map-style";
import { scale } from "../../design/tokens";
import { DEFAULT_LABEL_LAYOUT, layoutLabels, plateSize, type LabelItem, type LabelSide, type Rect } from "./label-layout";
import { loadMapTypes } from "./map-type-store";
import { imageryAttributionFor, isImagery, styleFileFor, styleKindFor, type MapType } from "./map-types";
import { MARKER_VIEWBOX, type SiteMarkerView, type TruckMarkerView } from "./marker-model";
import { SiteMarker } from "./SiteMarker";
import { TruckMarker } from "./TruckMarker";

export const PMTILES_PROTOCOL = "pmtiles";
/**
 * MapLibre starts its worker from a file next to its bundle, which a bundled app cannot find ("Worker failed to
 * load"). The server serves it from node_modules (src/server/static-worklets.ts) and the controller points MapLibre at it.
 */
export const WORKER_URL = "/worklets/maplibre-gl-worker.mjs";
/** Attribution shown on the map (Req 47.1). The text lives in `src/copy/terms.ts`. */
export const ATTRIBUTION = mapAttribution;
/** Load state of the basemap: the style and every tile of the view (`data-basemap` on the map container). */
export type BasemapState = "loading" | "ready" | "error";
/** Label font is IBM Plex Mono at the `xs` size, 0.6 em per character, plus the 1 px halo on both sides. */
const LABEL_CHAR_PX = scale.type.xs[0] * 0.6;
const LABEL_LINE_PX = scale.type.xs[1];
const LABEL_STROKE_PX = 2;
/** `onImagery` adds the plate padding of the satellite and hybrid Map Types to the size (Req 19.5). */
export function labelSize(lines: readonly string[], onImagery = false): { width: number; height: number } {
  const chars = Math.max(0, ...lines.map((l) => l.length));
  return plateSize({ width: chars * LABEL_CHAR_PX + LABEL_STROKE_PX, height: lines.length * LABEL_LINE_PX }, onImagery);
}
/** Label priority: a truck with no contact first, then trucks, pour sites, plants and quarries. */
export const LABEL_PRIORITY = { noContact: 0, truck: 1, pour: 2, plant: 3, quarry: 4 } as const;
/** Initial view of Trinidad before the first fit. */
export const DEFAULT_CENTER: [number, number] = [-61.3, 10.55];
export const DEFAULT_ZOOM = 9;
// Keys (task 20.13): MapLibre's keyboard handler pans on the arrow keys and zooms on `+` and `-` while the canvas has focus.
export const FIT_PADDING = 48;
export const FIT_MAX_ZOOM = 14;
/** Request used for a blocked cross-origin URL. It never leaves the browser. */
export const BLOCKED_URL = "data:,";

/** Address of the style file of a Map Type (Req 17.2-17.4). The street style follows the Dashboard theme. */
export function styleUrl(type: MapType, theme: MapTheme, origin: string): string {
  return new URL(`/map/${styleFileFor(type, theme)}`, origin).href;
}

/** Camera options for `easeTo` and `fitBounds`: no animation when reduced motion is requested (Req 49.5). */
export function cameraOptions(reducedMotion: boolean): { duration?: number } {
  return reducedMotion ? { duration: 0 } : {};
}

/** True for a URL on the page origin, a relative URL, or the `pmtiles://` or `data:` schemes the map uses locally. */
export function isLocalRequest(url: string, origin: string): boolean {
  if (url.startsWith("data:") || url.startsWith("blob:")) return true;
  if (url.startsWith(`${PMTILES_PROTOCOL}://`)) return isLocalRequest(url.slice(PMTILES_PROTOCOL.length + 3) || "/", origin);
  try {
    return new URL(url, origin).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

/** MapLibre `transformRequest`: same-origin requests pass, anything else becomes an inert `data:` URL (Req 47.1). */
export function transformRequest(url: string, origin: string): RequestParameters {
  return { url: isLocalRequest(url, origin) ? url : BLOCKED_URL };
}

/** Leaves the bounding box of positions as `[west, south, east, north]`, or null when there are none. */
export function boundsOf(points: ReadonlyArray<[number, number]>): [number, number, number, number] | null {
  if (points.length === 0) return null;
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [lng, lat] of points) {
    w = Math.min(w, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return [w, s, e, n];
}

let protocolRegistered = false;

async function loadMapLibre() {
  const [maplibre, pmtiles] = await Promise.all([import("maplibre-gl"), import("pmtiles")]);
  const gl = maplibre;
  if (!protocolRegistered) {
    const protocol = new pmtiles.Protocol();
    gl.addProtocol(PMTILES_PROTOCOL, protocol.tile);
    gl.setWorkerUrl(WORKER_URL);
    protocolRegistered = true;
  }
  return gl;
}

export interface MapControllerOptions {
  container: HTMLElement;
  theme: MapTheme;
  /** Accessible name of the map (Req 49.4). */
  ariaLabel: string;
  /** Called when the basemap starts loading, finishes loading, or fails before it first finished. */
  onBasemap?: (state: BasemapState, error?: unknown) => void;
  /** Called after a Map Type has loaded and is drawn, and for the first style. */
  onMapType?: (type: MapType) => void;
  /**
   * Called when a Map Type could not be loaded, or when its imagery became unreadable. `previous` is the Map Type that
   * is still drawn (Req 18.9, 18.10). The owner returns to it by selecting it again.
   */
  onMapTypeError?: (failure: MapTypeFailure) => void;
}

export interface MapTypeFailure {
  type: MapType;
  previous: MapType;
  error: unknown;
}

interface Rendered {
  marker: MapLibreMarker;
  root: Root;
  lngLat: [number, number];
  lines: string[];
  label: { width: number; height: number };
  priority: number;
}

interface SyncItem {
  key: string;
  lngLat: [number, number];
  node: ReturnType<typeof createElement>;
  lines: string[];
  priority: number;
}

/** Owns the MapLibre map, its markers and the camera actions used by the map controls. */
export class MapController {
  private map: MapLibreMap | null = null;
  private theme: MapTheme;
  private readonly trucks = new Map<string, Rendered>();
  private readonly sites = new Map<string, Rendered>();
  private truckPoints: Array<[number, number]> = [];
  private sitePoints: Array<[number, number]> = [];
  private fitted = false;
  private basemap: BasemapState = "loading";
  private everReady = false;
  private resizeObserver: ResizeObserver | null = null;
  private layoutQueued = false;
  private reducedMotion = false;
  private motionQuery: MediaQueryList | null = null;
  private readonly onMotionChange = (e: MediaQueryListEvent) => { this.reducedMotion = e.matches; };
  private gl: Awaited<ReturnType<typeof loadMapLibre>> | null = null;
  private destroyed = false;
  /** Map Type that is drawn. A type being loaded replaces it only when its style has loaded. */
  private mapType: MapType;
  /** Counts style switches, so the result of a switch that a later one replaced is ignored. */
  private switchId = 0;
  private switching = false;
  /** True from `setStyle` until that style has loaded: the drawn style is not the one of `mapType`. */
  private dirty = false;

  constructor(private readonly options: MapControllerOptions) {
    this.theme = options.theme;
    this.mapType = "STREET";
  }

  async init(): Promise<void> {
    const gl = await loadMapLibre();
    if (this.destroyed) return;
    this.gl = gl;
    const { container, ariaLabel } = this.options;
    const origin = window.location.origin;

    this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.reducedMotion = this.motionQuery.matches;
    this.motionQuery.addEventListener("change", this.onMotionChange);

    container.setAttribute("role", "application");
    container.setAttribute("aria-label", ariaLabel);
    container.tabIndex = 0;
    container.dataset.mapType = styleKindFor(this.mapType);

    this.map = new gl.Map({
      container,
      style: styleUrl("STREET", this.theme, origin),
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      maxZoom: FIT_MAX_ZOOM + 1,
      keyboard: true,
      attributionControl: false,
      transformRequest: (url: string) => transformRequest(url, origin),
    });
    const map = this.map;
    this.setBasemap("loading");
    // Any error before the first complete load means the style, glyphs or tiles are missing (Req 46.9, 47.1).
    map.on("error", (e) => {
      if (this.destroyed) return;
      // The tileset became unreadable while imagery is drawn: report it once, the owner returns to the previous type (Req 18.9).
      if (this.everReady && !this.switching && isImagery(this.mapType) && (e as { sourceId?: string }).sourceId === "imagery") {
        this.reportMapTypeError({ type: this.mapType, previous: "STREET", error: e.error });
        return;
      }
      if (this.everReady) return;
      this.setBasemap("error", e.error);
    });
    map.on("idle", () => {
      if (this.destroyed || this.basemap === "error") return;
      if (map.isStyleLoaded() && map.areTilesLoaded()) {
        this.everReady = true;
        this.setBasemap("ready");
      }
    });
    // The view is published on the container, so tests and assistive tooling can read what the keys changed.
    const publishView = () => {
      const c = map.getCenter();
      container.dataset.zoom = map.getZoom().toFixed(2);
      container.dataset.center = `${c.lng.toFixed(4)},${c.lat.toFixed(4)}`;
    };
    map.on("moveend", publishView);
    publishView();
    map.on("move", () => this.queueLayout());
    map.on("resize", () => this.queueLayout());
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => map.resize());
      this.resizeObserver.observe(container);
    }
  }

  private setBasemap(state: BasemapState, error?: unknown): void {
    if (this.basemap === state) return;
    this.basemap = state;
    this.options.onBasemap?.(state, error);
  }

  get ready(): boolean {
    return this.map !== null;
  }

  /** Map Type that is drawn now. */
  get currentMapType(): MapType {
    return this.mapType;
  }

  /** True while the Map Type draws imagery, so labels sit on plates (Req 19.3, 19.5). */
  private get onImagery(): boolean {
    return isImagery(this.mapType);
  }

  /**
   * Switches the basemap to the style of the new Dashboard theme (Req 44.4, 17.8). The imagery styles do not depend on
   * the theme, so the new theme is only remembered while the Map Type is not `STREET`. Markers stay in place.
   */
  setTheme(theme: MapTheme): void {
    void this.setMapType(this.mapType, theme);
  }

  /**
   * Draws the style of `type` for `theme` without a page reload, keeping the camera, the markers and the selection
   * (Req 17.7). The style JSON is loaded here so that `sources.imagery.attribution` can be set from
   * `GET /api/map/types`, because the year differs between builds and the committed style has none (Req 16.3). The map
   * shows its loading state until the style has loaded (Req 18.10). When the style does not load, the Map Type that was
   * drawn stays and `onMapTypeError` is called. A new call replaces a switch that is still loading.
   */
  async setMapType(type: MapType, theme: MapTheme = this.theme): Promise<void> {
    const map = this.map;
    if (!map || this.destroyed) return;
    const themeMatters = type === "STREET";
    if (type === this.mapType && (theme === this.theme || !themeMatters) && !this.switching && !this.dirty) {
      this.theme = theme;
      return;
    }
    const previous = this.mapType;
    const id = ++this.switchId;
    this.switching = true;
    if (this.basemap === "ready") this.setBasemap("loading");
    try {
      const style = await this.loadStyle(type, theme);
      if (id !== this.switchId || this.destroyed) return;
      const loaded = this.waitForStyle(map);
      // Not a diff: the new style replaces the sources and layers as a whole, as a switch of theme always did.
      this.dirty = true;
      map.setStyle(style as unknown as StyleSpecification, { diff: false });
      await loaded;
      if (id !== this.switchId || this.destroyed) return;
      this.dirty = false;
      this.theme = theme;
      this.mapType = type;
      this.options.container.dataset.mapType = styleKindFor(type);
      this.switching = false;
      this.relayoutForType();
      this.options.onMapType?.(type);
    } catch (error) {
      if (id !== this.switchId || this.destroyed) return;
      this.switching = false;
      // A failed first load keeps the existing basemap error. Later the map stays usable on the Map Type that was drawn.
      if (this.everReady) this.setBasemap("ready");
      this.reportMapTypeError({ type, previous, error });
    }
  }

  private reportMapTypeError(failure: MapTypeFailure): void {
    this.options.onMapTypeError?.(failure);
  }

  /** Style JSON of a Map Type. The imagery source gets the Imagery Attribution of the tileset metadata (Req 16.3). */
  private async loadStyle(type: MapType, theme: MapTheme): Promise<Record<string, unknown>> {
    const res = await fetch(styleUrl(type, theme, window.location.origin));
    if (!res.ok) throw new Error(`Style ${styleFileFor(type, theme)} answered HTTP ${res.status}`);
    const style = (await res.json()) as { sources?: Record<string, Record<string, unknown>> };
    const imagery = style.sources?.imagery;
    if (isImagery(type) && imagery) imagery.attribution = imageryAttributionFor((await loadMapTypes()));
    return style as Record<string, unknown>;
  }

  /** Resolves when the style and its tiles have loaded, and rejects with the first error of the load. */
  private waitForStyle(map: MapLibreMap): Promise<void> {
    return new Promise((resolve, reject) => {
      const done = () => { map.off("idle", onIdle); map.off("error", onError); };
      const onIdle = () => {
        if (!map.isStyleLoaded()) return;
        done();
        resolve();
      };
      const onError = (e: { error?: unknown }) => {
        done();
        reject(e.error ?? new Error("The style could not be loaded."));
      };
      map.on("idle", onIdle);
      map.on("error", onError);
    });
  }

  /** Label sizes include the plate on imagery, and the layout runs again for the new sizes (Req 19.5). */
  private relayoutForType(): void {
    for (const store of [this.trucks, this.sites]) {
      for (const r of store.values()) r.label = labelSize(r.lines, this.onImagery);
    }
    this.layoutLabels();
  }

  zoomIn(): void {
    this.map?.zoomIn(cameraOptions(this.reducedMotion));
  }

  zoomOut(): void {
    this.map?.zoomOut(cameraOptions(this.reducedMotion));
  }

  /** Frames every truck marker. Does nothing while no truck has reported a position. */
  fitFleet(): void {
    const b = boundsOf(this.truckPoints);
    if (!this.map || !b) return;
    this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, ...cameraOptions(this.reducedMotion) });
  }

  setTrucks(views: readonly TruckMarkerView[]): void {
    this.truckPoints = views.map((v) => v.lngLat);
    this.sync(this.trucks, views.map((v) => ({
      key: v.callSign, lngLat: v.lngLat, node: createElement(TruckMarker, { view: v }),
      lines: v.secondLine ? [v.label, v.secondLine] : [v.label],
      priority: v.secondLine ? LABEL_PRIORITY.noContact : LABEL_PRIORITY.truck,
    })));
    this.fitOnce();
  }

  setSites(views: readonly SiteMarkerView[]): void {
    this.sitePoints = views.map((v) => v.lngLat);
    this.sync(this.sites, views.map((v) => ({
      key: v.key, lngLat: v.lngLat, node: createElement(SiteMarker, { view: v }),
      lines: v.secondLine ? [v.label, v.secondLine] : [v.label],
      priority: LABEL_PRIORITY[v.kind],
    })));
    this.fitOnce();
  }

  /** Frames the trucks and the sites the first time a truck has a position, so the default view shows the fleet. */
  private fitOnce(): void {
    if (this.fitted || !this.map || this.truckPoints.length === 0) return;
    const b = boundsOf([...this.truckPoints, ...this.sitePoints]);
    if (!b) return;
    this.fitted = true;
    this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: FIT_PADDING, maxZoom: FIT_MAX_ZOOM, duration: 0 });
  }

  /** Runs the label layout once per animation frame while the map moves. */
  private queueLayout(): void {
    if (this.layoutQueued || this.destroyed) return;
    this.layoutQueued = true;
    requestAnimationFrame(() => {
      this.layoutQueued = false;
      this.layoutLabels();
    });
  }

  /** Map area, and the areas of the controls and attribution on it, in the pixel space of map.project. */
  private screenAreas(): { bounds: Rect; blocked: Rect[] } {
    const container = this.options.container;
    const c = container.getBoundingClientRect();
    const rel = (r: DOMRect): Rect => ({ left: r.left - c.left, top: r.top - c.top, right: r.right - c.left, bottom: r.bottom - c.top });
    const blocked = Array.from(container.parentElement?.querySelectorAll<HTMLElement>('[role="group"], p') ?? []).map((el) => rel(el.getBoundingClientRect()));
    return { bounds: { left: 0, top: 0, right: c.width, bottom: c.height }, blocked };
  }

  /** Hides or moves the labels that would overlap another label or a marker shape (label-layout.ts). */
  layoutLabels(): void {
    const map = this.map;
    if (!map || this.destroyed) return;
    const items: LabelItem[] = [];
    const rendered = new Map<string, Rendered>();
    for (const [prefix, store] of [["truck:", this.trucks], ["site:", this.sites]] as const) {
      for (const [key, r] of store) {
        const p = map.project(r.lngLat);
        const k = prefix + key;
        rendered.set(k, r);
        items.push({ key: k, x: p.x, y: p.y, half: MARKER_VIEWBOX / 2, width: r.label.width, height: r.label.height, priority: r.priority, essential: r.priority === LABEL_PRIORITY.noContact });
      }
    }
    const sides = layoutLabels(items, { ...DEFAULT_LABEL_LAYOUT, ...this.screenAreas() });
    for (const [k, r] of rendered) {
      const side: LabelSide | null | undefined = sides.get(k);
      r.marker.getElement().dataset.labelSide = side ?? "hidden";
    }
  }

  /** Adds, moves and removes DOM markers so that exactly the given keys remain. */
  private sync(
    store: Map<string, Rendered>,
    items: readonly SyncItem[],
  ): void {
    const map = this.map;
    const gl = this.gl;
    if (!map || !gl) return;
    const keep = new Set(items.map((i) => i.key));
    for (const [key, r] of store) {
      if (keep.has(key)) continue;
      r.marker.remove();
      r.root.unmount();
      store.delete(key);
    }
    for (const item of items) {
      let r = store.get(item.key);
      if (!r) {
        const element = document.createElement("div");
        const marker = new gl.Marker({ element, anchor: "top", offset: [0, -MARKER_VIEWBOX / 2] }).setLngLat(item.lngLat).addTo(map);
        r = { marker, root: createRoot(element), lngLat: item.lngLat, lines: item.lines, label: labelSize(item.lines, this.onImagery), priority: item.priority };
        store.set(item.key, r);
      } else {
        r.marker.setLngLat(item.lngLat);
        r.lngLat = item.lngLat;
        r.lines = item.lines;
        r.label = labelSize(item.lines, this.onImagery);
        r.priority = item.priority;
      }
      r.root.render(item.node);
    }
    this.layoutLabels();
  }

  destroy(): void {
    this.destroyed = true;
    this.motionQuery?.removeEventListener("change", this.onMotionChange);
    this.resizeObserver?.disconnect();
    for (const store of [this.trucks, this.sites]) {
      for (const r of store.values()) {
        r.marker.remove();
        queueMicrotask(() => r.root.unmount());
      }
      store.clear();
    }
    this.map?.remove();
    this.map = null;
  }
}
