"use client";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { mapTypeAnnouncement, mapTypeLabels, mapTypeUnavailableDescription } from "../../copy/terms";
import { ToggleGroup, type ToggleGroupOption } from "../primitives/ToggleGroup";
import { VisuallyHidden } from "../primitives/VisuallyHidden";
import { MAP_TYPES, MAP_TYPE_LABELS, isMapType, type MapType, type MapTypeAvailability } from "./map-types";
import styles from "./MapTypeControl.module.css";

export interface MapTypeControlProps {
  /** Map Type that is drawn now. */
  value: MapType;
  availability: MapTypeAvailability;
  /** Reason the Satellite Tileset is unavailable, named in the description of the unavailable radios. */
  reason?: string;
  /** Called with a Map Type that is available. Never called for an unavailable one. */
  onChange: (type: MapType) => void;
}

/** Options of the group: `Satellite` and `Hybrid` carry the unavailable state when the tileset is missing (Req 18.8). */
export function mapTypeOptions(availability: MapTypeAvailability, reason?: string): ToggleGroupOption[] {
  return MAP_TYPES.map((t) => ({
    value: t,
    label: MAP_TYPE_LABELS[t],
    unavailable:
      t !== "STREET" && !availability[t]
        ? { description: mapTypeUnavailableDescription(reason), note: mapTypeLabels.notInstalled }
        : undefined,
  }));
}

/** Index of the radio a navigation key moves to, wrapping at both ends, or null for any other key (Req 18.3). */
export function nextRadioIndex(key: string, current: number, count: number): number | null {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (current + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (current - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/**
 * Street, Satellite and Hybrid as a single-choice group on the `ToggleGroup` primitive (Req 18.1, 18.2, 18.12). Radix
 * renders it as `role="radiogroup"` with `role="radio"` items. Radix moves focus with the arrow keys, Home and End but
 * selects only on Space or Enter, so the keys are handled here: they move focus and select an available Map Type in one
 * step (Req 18.3). An unavailable radio takes focus and so can be read, but is not selected. A polite live region
 * announces the Map Type that is drawn after it changes (Req 18.4).
 */
export function MapTypeControl({ value, availability, reason, onChange }: MapTypeControlProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const previous = useRef(value);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    setAnnouncement(mapTypeAnnouncement(MAP_TYPE_LABELS[value]));
  }, [value]);

  const onKeyDownCapture = (e: KeyboardEvent<HTMLDivElement>) => {
    const radios = Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
    const at = radios.indexOf(e.target as HTMLElement);
    if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
    const to = nextRadioIndex(e.key, at, radios.length);
    if (to === null) return;
    e.preventDefault();
    e.stopPropagation();
    radios[to]?.focus();
    const type = MAP_TYPES[to];
    if (type && isMapType(type) && (type === "STREET" || availability[type])) onChange(type);
  };

  return (
    <div ref={rootRef} className={styles.root} onKeyDownCapture={onKeyDownCapture}>
      <ToggleGroup
        className={styles.group}
        size="compact"
        label={mapTypeLabels.group}
        options={mapTypeOptions(availability, reason)}
        value={value}
        onValueChange={(v) => {
          if (isMapType(v)) onChange(v);
        }}
      />
      <VisuallyHidden role="status" aria-live="polite">{announcement}</VisuallyHidden>
    </div>
  );
}
