"use client";
import { useEffect, useRef, useState } from "react";
import type { MapTheme } from "../../design/map-style";
import { MapControls } from "./MapControls";
import { MapController } from "./map-controller";
import type { SiteMarkerView, TruckMarkerView } from "./marker-model";
import styles from "./MapControls.module.css";

export interface MapViewProps {
  theme: MapTheme;
  trucks: readonly TruckMarkerView[];
  sites: readonly SiteMarkerView[];
  /** Accessible name. The fleet table is the text equivalent of the markers. */
  ariaLabel?: string;
  onError?: (error: unknown) => void;
}

/** Map with truck and site markers and the zoom and fit controls (Req 47.1-47.5). */
export function MapView({ theme, trucks, sites, ariaLabel = "Fleet map. The fleet table lists the same positions.", onError }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<MapController | null>(null);
  const [ready, setReady] = useState(false);
  const initialTheme = useRef(theme);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    if (!containerRef.current) return;
    const controller = new MapController({ container: containerRef.current, theme: initialTheme.current, ariaLabel });
    controllerRef.current = controller;
    controller.init().then(() => setReady(controller.ready), (e: unknown) => onErrorRef.current?.(e));
    return () => {
      controller.destroy();
      controllerRef.current = null;
      setReady(false);
    };
  }, [ariaLabel]);

  useEffect(() => { controllerRef.current?.setTheme(theme); }, [theme, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setTrucks(trucks); }, [trucks, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setSites(sites); }, [sites, ready]);

  return (
    <div className={styles.canvas} data-map-frame>
      <div ref={containerRef} className={styles.canvas} />
      <MapControls
        onZoomIn={() => controllerRef.current?.zoomIn()}
        onZoomOut={() => controllerRef.current?.zoomOut()}
        onFitFleet={() => controllerRef.current?.fitFleet()}
        canFit={trucks.length > 0}
      />
    </div>
  );
}
