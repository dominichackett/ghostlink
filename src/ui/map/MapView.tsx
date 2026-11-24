"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { mapAttribution, mapLabels } from "../../copy/terms";
import type { MapTheme } from "../../design/map-style";
import { MapControls } from "./MapControls";
import { MapController, type BasemapState } from "./map-controller";
import type { SiteMarkerView, TruckMarkerView } from "./marker-model";
import styles from "./MapControls.module.css";

export interface MapViewProps {
  theme: MapTheme;
  trucks: readonly TruckMarkerView[];
  sites: readonly SiteMarkerView[];
  /** Accessible name. The fleet table is the text equivalent of the markers. */
  ariaLabel?: string;
  /** Called once when the style or the tiles could not be loaded. */
  onError?: (error: unknown) => void;
}

/**
 * Map with truck and site markers, the zoom and fit controls and the data attribution (Req 47.1-47.5).
 * `data-basemap` on the map container is `loading` until the style and every tile of the view have loaded, then
 * `ready`, or `error` when they could not be loaded. Tests wait for `ready`.
 */
export function MapView({ theme, trucks, sites, ariaLabel = mapLabels.region, onError }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<MapController | null>(null);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapState>("loading");
  const initialTheme = useRef(theme);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!containerRef.current) return;
    const controller = new MapController({
      container: containerRef.current,
      theme: initialTheme.current,
      ariaLabel,
      onBasemap: (state, error) => {
        setBasemap(state);
        if (state === "error") onErrorRef.current?.(error);
      },
    });
    controllerRef.current = controller;
    controller.init().then(() => setReady(controller.ready), (e: unknown) => {
      setBasemap("error");
      onErrorRef.current?.(e);
    });
    return () => {
      controller.destroy();
      controllerRef.current = null;
      setReady(false);
      setBasemap("loading");
    };
  }, [ariaLabel]);

  useEffect(() => { controllerRef.current?.setTheme(theme); }, [theme, ready]);
  // Sites first, so the first fit of the camera includes them.
  useEffect(() => { if (ready) controllerRef.current?.setSites(sites); }, [sites, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setTrucks(trucks); }, [trucks, ready]);

  return (
    <div className={styles.canvas} data-map-frame>
      <div ref={containerRef} className={styles.canvas} data-basemap={basemap} />
      <MapControls
        onZoomIn={() => controllerRef.current?.zoomIn()}
        onZoomOut={() => controllerRef.current?.zoomOut()}
        onFitFleet={() => controllerRef.current?.fitFleet()}
        canFit={trucks.length > 0}
      />
      <p className={styles.attribution}>{mapAttribution}</p>
    </div>
  );
}
