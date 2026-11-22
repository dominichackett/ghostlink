/**
 * MapLibre controller for the Dashboard map (Req 47.1-47.5, 49.4, 49.5).
 * The tileset, style and glyphs are same-origin files served by the GhostLink server, so the map works
 * with no internet. `maplibre-gl` and `pmtiles` are imported on first use, which keeps this module
 * loadable in Node for tests of the pure helpers.
 */
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { Map as MapLibreMap, Marker as MapLibreMarker, RequestParameters, StyleSpecification } from "maplibre-gl";
import { MAP_STYLE_FILES, type MapTheme } from "../../design/map-style";
import { MARKER_VIEWBOX, type SiteMarkerView, type TruckMarkerView } from "./marker-model";
import { SiteMarker } from "./SiteMarker";
import { TruckMarker } from "./TruckMarker";

export const PMTILES_PROTOCOL = "pmtiles";
export const ATTRIBUTION = "\u00A9 OpenStreetMap contributors";
/** Initial view of Trinidad before the first fit. */
export const DEFAULT_CENTER: [number, number] = [-61.3, 10.55];
export const DEFAULT_ZOOM = 9;
export const FIT_PADDING = 48;
export const FIT_MAX_ZOOM = 14;
/** Request used for a blocked cross-origin URL. It never leaves the browser. */
export const BLOCKED_URL = "data:,";

export function styleUrl(theme: MapTheme, origin: string): string {
  return new URL(`/map/${MAP_STYLE_FILES[theme]}`, origin).href;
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
    protocolRegistered = true;
  }
  return gl;
}

export interface MapControllerOptions {
  container: HTMLElement;
  theme: MapTheme;
  /** Accessible name of the map (Req 49.4). */
  ariaLabel: string;
}

interface Rendered {
  marker: MapLibreMarker;
  root: Root;
}

/** Owns the MapLibre map, its markers and the camera actions used by the map controls. */
export class MapController {
  private map: MapLibreMap | null = null;
  private theme: MapTheme;
  private readonly trucks = new Map<string, Rendered>();
  private readonly sites = new Map<string, Rendered>();
  private truckPoints: Array<[number, number]> = [];
  private reducedMotion = false;
  private motionQuery: MediaQueryList | null = null;
  private readonly onMotionChange = (e: MediaQueryListEvent) => { this.reducedMotion = e.matches; };
  private gl: Awaited<ReturnType<typeof loadMapLibre>> | null = null;
  private destroyed = false;

  constructor(private readonly options: MapControllerOptions) {
    this.theme = options.theme;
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

    this.map = new gl.Map({
      container,
      style: styleUrl(this.theme, origin),
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
      maxZoom: FIT_MAX_ZOOM + 1,
      keyboard: true,
      attributionControl: { compact: false, customAttribution: ATTRIBUTION },
      transformRequest: (url: string) => transformRequest(url, origin),
    });
  }

  get ready(): boolean {
    return this.map !== null;
  }

  /** Switches the basemap to the style of the new Dashboard theme (Req 44.4). Markers stay in place. */
  setTheme(theme: MapTheme): void {
    if (theme === this.theme) return;
    this.theme = theme;
    this.map?.setStyle(styleUrl(theme, window.location.origin) as unknown as StyleSpecification | string);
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
    this.sync(this.trucks, views.map((v) => ({ key: v.callSign, lngLat: v.lngLat, node: createElement(TruckMarker, { view: v }) })));
  }

  setSites(views: readonly SiteMarkerView[]): void {
    this.sync(this.sites, views.map((v) => ({ key: v.key, lngLat: v.lngLat, node: createElement(SiteMarker, { view: v }) })));
  }

  /** Adds, moves and removes DOM markers so that exactly the given keys remain. */
  private sync(
    store: Map<string, Rendered>,
    items: ReadonlyArray<{ key: string; lngLat: [number, number]; node: ReturnType<typeof createElement> }>,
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
        r = { marker, root: createRoot(element) };
        store.set(item.key, r);
      } else {
        r.marker.setLngLat(item.lngLat);
      }
      r.root.render(item.node);
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.motionQuery?.removeEventListener("change", this.onMotionChange);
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
