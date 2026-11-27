import type { ReactNode } from "react";
import { Icon } from "../icons/Icon";
import styles from "./MapControls.module.css";

export interface MapControlsProps {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFitFleet: () => void;
  /** Disables "Fit fleet" while no truck has a position. */
  canFit?: boolean;
  /** Shows "Fit fleet". The Pin Picker has no fleet to fit and sets this to false. */
  showFit?: boolean;
  /** Further controls of the cluster, such as the Map Type Control (ghostlink-admin-maps Req 18.1). */
  children?: ReactNode;
}

/** Zoom in, zoom out and "Fit fleet", each at least 32 px (Req 47.3, 49.4). */
export function MapControls({ onZoomIn, onZoomOut, onFitFleet, canFit = true, showFit = true, children }: MapControlsProps) {
  return (
    <div className={styles.controls} role="group" aria-label="Map controls">
      <div className={styles.stack}>
        <button type="button" className={styles.control} aria-label="Zoom in" onClick={onZoomIn}>
          <Icon id="plus" size="sm" />
        </button>
        <button type="button" className={styles.control} aria-label="Zoom out" onClick={onZoomOut}>
          <Icon id="minus" size="sm" />
        </button>
        {showFit ? (
          <button type="button" className={styles.control} onClick={onFitFleet} disabled={!canFit}>
            <Icon id="crosshair" size="sm" />
            <span>Fit fleet</span>
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}
