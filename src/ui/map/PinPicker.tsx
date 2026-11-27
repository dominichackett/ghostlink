"use client";
import "maplibre-gl/dist/maplibre-gl.css";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type { MapBounds } from "../../../config/map-bounds";
import { mapTypeFailure, pinPickerLabels } from "../../copy/terms";
import type { MapTheme } from "../../design/map-style";
import { Button } from "../Button";
import { Icon } from "../icons/Icon";
import { VisuallyHidden } from "../primitives/VisuallyHidden";
import { MapControls } from "./MapControls";
import { MapController, type BasemapState, type MapTypeFailure, type PickerView } from "./map-controller";
import { useMapType } from "./map-type-store";
import { MAP_TYPE_LABELS, attributionFor, styleKindFor, type MapType } from "./map-types";
import { MapTypeControl } from "./MapTypeControl";
import { coordLabel, clampToBounds, attemptPlacePin, formatCoord, type PinPoint } from "./pin-model";
import { createFieldSync, fieldSyncAction, pickerSiteViews, pinFromFields, type PickerSite } from "./pin-picker-model";
import { SitePin } from "./SitePin";
import controls from "./MapControls.module.css";
import styles from "./PinPicker.module.css";

export interface PinPickerProps {
  /** Text of the latitude and longitude fields. The picker only reads them and reports changes (Req 22.9). */
  lat: string;
  lon: string;
  bounds: MapBounds;
  /** Protocol Sites and Saved Pour Sites, drawn as labelled reference markers (Req 21.15). */
  sites: readonly PickerSite[];
  theme: MapTheme;
  /** First camera: the ticket's coordinates at zoom 14 for an edit, otherwise the Map Bounds (Req 22.1). Read once. */
  view: PickerView;
  /** The pin was placed, moved or dragged. Both texts are formatted to 6 decimals (Req 21.2, 21.3). */
  onChange: (lat: string, lon: string) => void;
  /** `Clear pin`: the owner empties both fields (Req 21.16). */
  onClear: () => void;
  /** `Escape` on the Site Pin: the owner focuses the latitude field (Req 21.6). */
  onEscape: () => void;
}

/** Error strip of a basemap that could not be read: names the tileset and says the fields still work (Req 22.5). */
export function BasemapErrorStrip() {
  return (
    <p className={styles.error} role="alert" data-part="basemap-error">
      <Icon id="severity-critical" size="md" />
      <span>{pinPickerLabels.basemapError}</span>
    </p>
  );
}

/** Text under the map: the coordinates of the pin, or how to place one. */
export function PinReadout({ pin }: { pin: PinPoint | null }) {
  return (
    <p className={styles.readout} data-part="pin-readout" data-empty={pin === null}>
      {pin ? coordLabel(pin.lat, pin.lon) : pinPickerLabels.noPin}
    </p>
  );
}

const isCanvas = (t: EventTarget | null): boolean => t instanceof HTMLElement && t.classList.contains("maplibregl-canvas");

/**
 * The Pin Picker of the ticket form (Req 21, 22): the offline basemap in picker mode with the Map Type Control, the
 * labelled site markers and one Site Pin that a click, a drag or the arrow keys place. It only fills the form fields. The
 * fields move the pin 300 ms after the last edit. `data-basemap` on the map container is `loading`, `ready` or `error`.
 * With `error` the map is inert and covered by the error strip, and nothing else in the form is disabled.
 */
export function PinPicker({ lat, lon, bounds, sites, theme, view, onChange, onClear, onEscape }: PinPickerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<MapController | null>(null);
  const [ready, setReady] = useState(false);
  const [basemap, setBasemap] = useState<BasemapState>("loading");
  const [applied, setApplied] = useState<MapType>("STREET");
  const [typeError, setTypeError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  const [pinElement, setPinElement] = useState<HTMLElement | null>(null);
  const [notice, setNotice] = useState("");
  const [announcement, setAnnouncement] = useState("");
  // The first pin comes from the fields the form opened with: the ticket's coordinates on an edit (Req 22.1).
  const [pin, setPin] = useState<PinPoint | null>(() => pinFromFields(lat, lon));
  const pinRef = useRef(pin);
  pinRef.current = pin;
  const mapType = useMapType();
  const select = mapType.select;
  const focusPinNext = useRef(false);
  const initial = useRef({ theme, view });
  const siteViews = useMemo(() => pickerSiteViews(sites), [sites]);

  // Latest props for the controller callbacks and the field sync, which are created once.
  const latest = useRef({ bounds, onChange, onClear, onEscape });
  latest.current = { bounds, onChange, onClear, onEscape };

  /** Sets the pin and, unless `fields` is false, the fields. `announce` is the live region text. */
  const place = useCallback((p: PinPoint, announce: string | null, fields = true) => {
    setPin(p);
    setNotice("");
    if (fields) latest.current.onChange(formatCoord(p.lat), formatCoord(p.lon));
    if (announce !== null) setAnnouncement(announce);
  }, []);

  const tryPlace = useCallback((point: PinPoint) => {
    const r = attemptPlacePin(point, latest.current.bounds, pinRef.current);
    if (r.kind === "placed") place(r.pin, coordLabel(r.pin.lat, r.pin.lon));
    else setNotice(r.announcement);
    return r.kind === "placed";
  }, [place]);

  useEffect(() => {
    if (!containerRef.current) return;
    const controller = new MapController({
      container: containerRef.current,
      theme: initial.current.theme,
      ariaLabel: pinPickerLabels.map,
      mode: "picker",
      view: initial.current.view,
      onBasemap: (state) => setBasemap(state),
      onMapType: setApplied,
      onMapTypeError: (failure: MapTypeFailure) => {
        setTypeError(mapTypeFailure(MAP_TYPE_LABELS[failure.type], MAP_TYPE_LABELS[failure.previous]));
        select(failure.previous);
      },
      onMapClick: (point) => { tryPlace(point); },
      onPinDrag: (point, final) => {
        const r = attemptPlacePin(point, latest.current.bounds, pinRef.current);
        if (r.kind === "placed") {
          place(r.pin, final ? coordLabel(r.pin.lat, r.pin.lon) : null);
        } else if (final) {
          // Released outside the bounds: the pin goes back to where it was (Req 21.9).
          setNotice(r.announcement);
          controllerRef.current?.setPin(pinRef.current);
        }
      },
      onPinElement: setPinElement,
      onZoom: setZoom,
    });
    controllerRef.current = controller;
    controller.init().then(
      () => {
        setZoom(controller.getZoom());
        setReady(controller.ready);
      },
      () => setBasemap("error"),
    );
    return () => {
      // Releases the map and its WebGL context when the dialog closes (Req 22.7).
      controller.destroy();
      controllerRef.current = null;
      setReady(false);
      setBasemap("loading");
      setPinElement(null);
    };
    // The controller is created once per mount. Everything it reads later comes from refs.
  }, []);

  // A Map Type that did not load: back to the previous type, with a message (Req 18.9).
  useEffect(() => {
    if (ready) void controllerRef.current?.setMapType(mapType.type, theme);
  }, [mapType.type, theme, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setSites(siteViews); }, [siteViews, ready]);
  useEffect(() => { if (ready) controllerRef.current?.setPin(pin); }, [pin, ready]);
  // Keyboard placement hands focus to the pin once its element is drawn (Req 21.4).
  useEffect(() => {
    if (pinElement && focusPinNext.current) {
      focusPinNext.current = false;
      controllerRef.current?.focusPin();
    }
  }, [pinElement]);
  // A failed basemap takes the map out of interaction. The fields and the Site select stay enabled (Req 22.5).
  useEffect(() => {
    if (containerRef.current) containerRef.current.inert = basemap === "error";
  }, [basemap]);

  // Field to pin: 300 ms after the last edit. Valid values inside the bounds move the pin and bring it into view, empty
  // fields remove it, anything else leaves the last valid position (Req 21.10, 21.11).
  const sync = useMemo(
    () =>
      createFieldSync((la, lo) => {
        const action = fieldSyncAction(la, lo, latest.current.bounds);
        if (action.kind === "remove") setPin(null);
        else if (action.kind === "move") {
          setPin(action.pin);
          setNotice("");
          controllerRef.current?.panTo(action.pin);
        }
      }),
    [],
  );
  useEffect(() => { sync.push(lat, lon); }, [lat, lon, sync]);
  useEffect(() => () => sync.cancel(), [sync]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // `Enter` and `Space` on the map place the pin at the centre, or move focus to the pin that exists (Req 21.4).
    if ((e.key !== "Enter" && e.key !== " ") || !isCanvas(e.target) || basemap === "error") return;
    e.preventDefault();
    if (pinRef.current) {
      controllerRef.current?.focusPin();
      return;
    }
    const centre = controllerRef.current?.getCenter();
    if (!centre) return;
    focusPinNext.current = true;
    if (!tryPlace(clampToBounds(centre, latest.current.bounds))) focusPinNext.current = false;
  };

  const clear = () => {
    sync.cancel();
    setPin(null);
    setNotice("");
    setAnnouncement(pinPickerLabels.cleared);
    latest.current.onClear();
  };

  const onUserType = useCallback(
    (type: MapType) => {
      setTypeError(null);
      select(type);
    },
    [select],
  );

  return (
    <div className={styles.picker} data-pin-picker onKeyDown={onKeyDown}>
      <div className={styles["type-row"]}>
        <MapTypeControl value={mapType.type} availability={mapType.availability} reason={mapType.reason} onChange={onUserType} />
      </div>
      <div
        className={styles.frame}
        data-map-frame
        data-map-type={styleKindFor(applied)}
        data-pin={pin ? `${formatCoord(pin.lat)},${formatCoord(pin.lon)}` : ""}
      >
        <div ref={containerRef} className={styles.map} data-basemap={basemap} />
        {basemap === "error" ? null : (
          <MapControls
            showFit={false}
            onFitFleet={() => undefined}
            onZoomIn={() => controllerRef.current?.zoomIn()}
            onZoomOut={() => controllerRef.current?.zoomOut()}
          />
        )}
        {typeError ? <p className={controls["map-type-error"]} role="alert">{typeError}</p> : null}
        <p className={styles.notice} role="status" data-part="pin-notice">{notice}</p>
        <p className={controls.attribution}>{attributionFor(applied, mapType.info)}</p>
        {basemap === "error" ? <BasemapErrorStrip /> : null}
      </div>
      {pin && pinElement
        ? createPortal(
            <SitePin
              lat={pin.lat}
              lon={pin.lon}
              zoom={zoom}
              bounds={bounds}
              onMove={(p) => place(p, null)}
              onEscape={() => latest.current.onEscape()}
              onAnnounce={setAnnouncement}
            />,
            pinElement,
          )
        : null}
      <VisuallyHidden role="status" aria-live="polite" data-part="pin-live">{announcement}</VisuallyHidden>
      <div className={styles.footer}>
        <PinReadout pin={pin} />
        <Button onClick={clear}>{pinPickerLabels.clear}</Button>
      </div>
    </div>
  );
}
