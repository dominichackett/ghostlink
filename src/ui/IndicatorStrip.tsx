import { Button } from "./Button";
import { IconButton } from "./icons/IconButton";
import { Icon } from "./icons/Icon";
import { StatusLamp, type LampTone } from "./StatusLamp";
import { Num } from "./Num";
import { VisuallyHidden } from "./primitives/VisuallyHidden";
import { cx } from "./cx";
import styles from "./IndicatorStrip.module.css";

export type TransportValue = "INTERNET" | "VHF";
export type BeaconingValue = "ACTIVE" | "PAUSED" | "SUSPENDED" | "STOPPED";

export interface IndicatorStripProps {
  transport: TransportValue;
  /** Age of the last GPS fix in whole seconds, or null when there is no fix. */
  gpsFixAgeS: number | null;
  beaconing: BeaconingValue;
  /** Called by the 48 px pause/resume button. Shown only while the state is ACTIVE or PAUSED. */
  onTogglePause?: () => void;
  /**
   * `compact` stacks each caption over its value and shows an icon-only pause/resume button, so the strip stays
   * one 48 px row at 336 px wide (Driver Main screen, design.md wireframe). Default: captions beside values.
   */
  variant?: "default" | "compact";
  /** Warning state of the GPS cell: icon plus this short label (Req 5.4). The fix age is kept when there is a fix. */
  gpsWarning?: string;
  /** Warning state of the Beaconing cell: icon plus this short label beside the state value. The BEACON caption and the control stay (Req 24.6, 49.1). */
  beaconingWarning?: string;
  className?: string;
}

const BEACON_TONE: Record<BeaconingValue, LampTone> = { ACTIVE: "ok", PAUSED: "warn", SUSPENDED: "warn", STOPPED: "off" };

/** Transport Indicator, GPS state and Beaconing State with one pause/resume control (Req 45.14). */
export function IndicatorStrip({ transport, gpsFixAgeS, beaconing, onTogglePause, variant = "default", gpsWarning, beaconingWarning, className }: IndicatorStripProps) {
  const hasFix = gpsFixAgeS !== null;
  const paused = beaconing === "PAUSED";
  const canToggle = onTogglePause !== undefined && (beaconing === "ACTIVE" || paused);
  return (
    <div className={cx(styles.strip, className)} role="group" aria-label="Link status" data-variant={variant}>
      <div className={styles.item}>
        <span className={styles.name}>TX</span>
        <span className={styles.value}>
          <StatusLamp tone={transport === "INTERNET" ? "ok" : "info"} label={transport} />
        </span>
      </div>
      <div className={styles.item} data-warning={gpsWarning ? "true" : undefined} data-part="gps">
        <span className={styles.name}>GPS</span>
        <span className={styles.value}>
          {gpsWarning ? (
            <span className={styles.warn}>
              <Icon id="severity-warning" size="sm" />
              <span>{gpsWarning}</span>
            </span>
          ) : hasFix ? (
            <StatusLamp tone="ok" label="FIX" />
          ) : (
            <StatusLamp tone="bad" label="NO FIX" />
          )}
          {hasFix ? <Num value={gpsFixAgeS} unit="s" /> : null}
        </span>
      </div>
      <div className={styles.item} data-warning={beaconingWarning ? "true" : undefined} data-part="beaconing">
        {/* The caption stays BEACON, so the cell always reads as the beacon cell. The warning is part of the value. */}
        <span className={styles.name}>BEACON</span>
        <span className={styles.value}>
          {beaconingWarning && variant === "compact" ? (
            // No room for both in the 336 px strip: the warning is shown, and the state is spoken (the pause or play
            // button beside the cell shows it too). Screen readers read "BEACON, ACTIVE, MAY LOCK".
            <VisuallyHidden>{beaconing}</VisuallyHidden>
          ) : (
            <StatusLamp tone={BEACON_TONE[beaconing]} label={beaconing} />
          )}
          {beaconingWarning ? (
            <span className={styles.warn}>
              <Icon id="severity-warning" size="sm" />
              <span>{beaconingWarning}</span>
            </span>
          ) : null}
        </span>
      </div>
      {canToggle && variant === "compact" ? (
        <IconButton
          className={styles.toggle}
          icon={paused ? "play" : "pause"}
          label={paused ? "RESUME" : "PAUSE"}
          onClick={onTogglePause}
        />
      ) : canToggle ? (
        <Button className={styles.toggle} onClick={onTogglePause}>
          <Icon id={paused ? "play" : "pause"} size="md" />
          <span>{paused ? "RESUME" : "PAUSE"}</span>
        </Button>
      ) : null}
    </div>
  );
}
