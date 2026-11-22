import { cx } from "./cx";
import styles from "./StatusLamp.module.css";

export type LampTone = "ok" | "warn" | "bad" | "info" | "off";

export interface StatusLampProps {
  tone: LampTone;
  /** Visible text that carries the state, for example `ONLINE`. A lamp never stands alone (Req 44.2). */
  label: string;
  className?: string;
}

/** Round lamp for connection and transport state, always paired with text. */
export function StatusLamp({ tone, label, className }: StatusLampProps) {
  return (
    <span className={cx(styles.root, className)} data-tone={tone}>
      <span className={styles.lamp} aria-hidden="true" />
      <span className={styles.label}>{label}</span>
    </span>
  );
}
