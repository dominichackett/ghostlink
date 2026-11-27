"use client";
import { useEffect, useRef, type KeyboardEvent } from "react";
import type { MapBounds } from "../../../config/map-bounds";
import { sitePinLabels } from "../../copy/terms";
import { CUSTOM_ICONS, ICON_GRID, ICON_LINECAP, ICON_LINEJOIN, ICON_STROKE_WIDTH } from "../icons/registry";
import { MARKER_VIEWBOX } from "./marker-model";
import { createPinAnnouncer, PIN_ANNOUNCE_DELAY_MS, type PinAnnouncer } from "./pin-announcer";
import { coordLabel, pinAccessibleName, pinKeyAction, type PinPoint } from "./pin-model";
import styles from "./Markers.module.css";

const GLYPH_SCALE = 0.6;
const GLYPH_OFFSET = (MARKER_VIEWBOX - ICON_GRID * GLYPH_SCALE) / 2;
/** Crosshair ring with four ticks: a shape no truck or site marker uses. Drawn twice, like the other markers (Req 19.7). */
const RING = "M14 4a10 10 0 1 0 0 20a10 10 0 1 0 0-20M14 0v5M14 23v5M0 14h5M23 14h5";

export interface SitePinProps {
  lat: number;
  lon: number;
  /** Current map zoom, which sets the length of an arrow key step on screen. */
  zoom: number;
  bounds: MapBounds;
  /** Called with the new position after an arrow key press. */
  onMove: (pin: PinPoint) => void;
  /** Called on `Escape`. The owner moves focus to the latitude field (Req 21.6). */
  onEscape: () => void;
  /** Called with the live region text, 500 ms after the last key-driven move (Req 21.8). */
  onAnnounce: (text: string) => void;
  announceDelayMs?: number;
}

export interface PinKeyEvent {
  key: string;
  shiftKey: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  preventDefault(): void;
}

/**
 * Key handler of the Site Pin, without React so tests can call it. Arrows move by the model's step, `Escape` calls
 * `onEscape`. Returns true when the key was handled.
 */
export function handleSitePinKey(e: PinKeyEvent, p: Omit<SitePinProps, "announceDelayMs">, announcer: PinAnnouncer): boolean {
  if (e.ctrlKey || e.altKey || e.metaKey) return false;
  const result = pinKeyAction(e.key, e.shiftKey, { lat: p.lat, lon: p.lon }, p.zoom, p.bounds);
  if (!result) return false;
  e.preventDefault();
  if (result.action === "escape") {
    p.onEscape();
    return true;
  }
  p.onMove(result.pin);
  announcer.push(coordLabel(result.pin.lat, result.pin.lon));
  return true;
}

/**
 * The Site Pin of the Pin Picker: a focusable button-like marker with the crosshair-and-pin icon, the visible text
 * `Site` and, on imagery, the two-ring outline of the other markers (Req 21.4-21.8, 19.7).
 */
export function SitePin(props: SitePinProps) {
  const { lat, lon, announceDelayMs = PIN_ANNOUNCE_DELAY_MS } = props;
  const latest = useRef(props);
  latest.current = props;
  const announcer = useRef<PinAnnouncer | null>(null);
  if (announcer.current === null) {
    announcer.current = createPinAnnouncer((t) => latest.current.onAnnounce(t), announceDelayMs);
  }
  useEffect(() => () => announcer.current?.cancel(), []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    handleSitePinKey(e, latest.current, announcer.current as PinAnnouncer);
  };

  return (
    <div
      className={`${styles.marker} ${styles["site-pin"]}`}
      role="button"
      tabIndex={0}
      aria-label={pinAccessibleName(lat, lon)}
      data-site-pin=""
      data-owns-escape=""
      onKeyDown={onKeyDown}
    >
      <svg
        className={styles.shape}
        viewBox={`0 0 ${MARKER_VIEWBOX} ${MARKER_VIEWBOX}`}
        aria-hidden="true"
        focusable="false"
        data-outline="accent"
        data-site-shape="crosshair"
      >
        <path className={styles.casing} d={RING} data-ring="outer" />
        <path className={styles.outline} d={RING} data-ring="inner" />
        <g
          className={styles["site-glyph"]}
          transform={`translate(${GLYPH_OFFSET} ${GLYPH_OFFSET}) scale(${GLYPH_SCALE})`}
          strokeWidth={ICON_STROKE_WIDTH}
          strokeLinecap={ICON_LINECAP}
          strokeLinejoin={ICON_LINEJOIN}
          data-glyph="pin-crosshair"
        >
          {CUSTOM_ICONS["pin-crosshair"].map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
      </svg>
      <span className={styles.labels}>
        <span className={styles.label}>{sitePinLabels.text}</span>
      </span>
    </div>
  );
}
