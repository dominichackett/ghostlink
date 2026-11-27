"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { mapLabels, mapTypeFailure } from "../../copy/terms";
import type { MapTheme } from "../../design/map-style";
import { MapControls } from "./MapControls";
import { MapController, type BasemapState, type MapTypeFailure } from "./map-controller";
import { useMapType } from "./map-type-store";
import { MAP_TYPE_LABELS, attributionFor, styleKindFor, type MapType } from "./map-types";
import { MapTypeControl } from "./MapTypeControl";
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
 * Map with truck and site markers, the zoom and fit controls, the Map Type Control and the data attribution
 * (Req 47.1-47.5, ghostlink-admin-maps Req 16-19). `data-basemap` on the map container is `loading` until the style and
 * every tile of the view have loaded, then `ready`, or `error` when they could not be loaded. Tests wait for `ready`.
 * `data-map-type` on the container and on the frame is `street`, `satellite` or `hybrid`.
 */
export function MapView({ theme, trucks, sites, ariaLabel = mapLabels.region, onError }: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<MapController | null>(null);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapState>("loading");
  const [applied, setApplied] = useState<MapType>("STREET");
  const [typeError, setTypeError] = useState<string | null>(null);
  const initialTheme = useRef(theme);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const mapType = useMapType();
  const select = mapType.select;

  // A Map Type that did not load: the map stays on the previous one, the control returns to it and the panel says why
  // (Req 18.9, 18.10). The message names the type that failed.
  const onMapTypeError = useCallback(
    (failure: MapTypeFailure) => {
      setTypeError(mapTypeFailure(MAP_TYPE_LABELS[failure.type], MAP_TYPE_LABELS[failure.previous]));
      select(failure.previous);
    },
    [select],
  );
  const onUserChange = useCallback(
    (type: MapType) => {
      setTypeError(null);
      select(type);
    },
    [select],
  );
  const onMapTypeErrorRef = useRef(onMapTypeError);
  onMapTypeErrorRef.current = onMapTypeError;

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
      onMapType: setApplied,
      onMapTypeError: (failure) => onMapTypeErrorRef.current(failure),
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

  useEffect(() => {
    if (ready) void controllerRef.current?.setMapType(mapType.type, theme);
  }, [mapType.type, theme, ready]);
  // Sites first, so the first fit of the camera includes them.
  useEffect(() => { if (ready) controllerRef.current?.setSites(sites); }, [sites, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setTrucks(trucks); }, [trucks, ready]);

  return (
    <div className={styles.canvas} data-map-frame data-map-type={styleKindFor(applied)}>
      <div ref={containerRef} className={styles.canvas} data-basemap={basemap} />
      <MapControls
        onZoomIn={() => controllerRef.current?.zoomIn()}
        onZoomOut={() => controllerRef.current?.zoomOut()}
        onFitFleet={() => controllerRef.current?.fitFleet()}
        canFit={trucks.length > 0}
      >
        <MapTypeControl value={mapType.type} availability={mapType.availability} reason={mapType.reason} onChange={onUserChange} />
      </MapControls>
      {typeError ? <p className={styles["map-type-error"]} role="alert">{typeError}</p> : null}
      <p className={styles.attribution}>{attributionFor(applied, mapType.info)}</p>
    </div>
  );
}
