import { Icon } from "../icons/Icon";
import styles from "./MapControls.module.css";

export interface MapControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitFleet: () => void;
  /** Disables "Fit fleet" while no truck has a position. */
  canFit?: boolean;
}

/** Zoom in, zoom out and "Fit fleet", each at least 32 px (Req 47.3, 49.4). */
export function MapControls({ onZoomIn, onZoomOut, onFitFleet, canFit = true }: MapControlsProps) {
  return (
    <div className={styles.controls} role="group" aria-label="Map controls">
      <button type="button" className={styles.control} aria-label="Zoom in" onClick={onZoomIn}>
        <Icon id="plus" size="sm" />
      </button>
      <button type="button" className={styles.control} aria-label="Zoom out" onClick={onZoomOut}>
        <Icon id="minus" size="sm" />
      </button>
      <button type="button" className={styles.control} onClick={onFitFleet} disabled={!canFit}>
        <Icon id="crosshair" size="sm" />
        <span>Fit fleet</span>
      </button>
    </div>
  );
}
