import { Button } from "./Button";
import { Icon } from "./icons/Icon";
import { StatusLamp, type LampTone } from "./StatusLamp";
import { Num } from "./Num";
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
  className?: string;
}

const BEACON_TONE: Record<BeaconingValue, LampTone> = { ACTIVE: "ok", PAUSED: "warn", SUSPENDED: "warn", STOPPED: "off" };

/** Transport Indicator, GPS state and Beaconing State with one pause/resume control (Req 45.14). */
export function IndicatorStrip({ transport, gpsFixAgeS, beaconing, onTogglePause, className }: IndicatorStripProps) {
  const hasFix = gpsFixAgeS !== null;
  const paused = beaconing === "PAUSED";
  const canToggle = onTogglePause !== undefined && (beaconing === "ACTIVE" || paused);
  return (
    <div className={cx(styles.strip, className)} role="group" aria-label="Link status">
      <div className={styles.item}>
        <span className={styles.name}>TX</span>
        <StatusLamp tone={transport === "INTERNET" ? "ok" : "info"} label={transport} />
      </div>
      <div className={styles.item}>
        <span className={styles.name}>GPS</span>
        {hasFix ? (
          <StatusLamp tone="ok" label="FIX" />
        ) : (
          <StatusLamp tone="bad" label="NO FIX" />
        )}
        {hasFix ? <Num value={gpsFixAgeS} unit="s" /> : null}
      </div>
      <div className={styles.item}>
        <span className={styles.name}>BEACON</span>
        <StatusLamp tone={BEACON_TONE[beaconing]} label={beaconing} />
      </div>
      {canToggle ? (
        <Button className={styles.toggle} onClick={onTogglePause}>
          <Icon id={paused ? "play" : "pause"} size="md" />
          <span>{paused ? "RESUME" : "PAUSE"}</span>
        </Button>
      ) : null}
    </div>
  );
}
