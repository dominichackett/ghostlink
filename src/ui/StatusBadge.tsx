import {
  DELIVERY_VISUALS, LOAD_STATUS_VISUALS, NO_CONTACT_VISUAL,
  type DeliveryStateName, type LoadStatusName, type StatusVisual,
} from "../design/status";
import { Icon } from "./icons/Icon";
import type { IconId } from "./icons/registry";
import { cx } from "./cx";
import styles from "./StatusBadge.module.css";

export type StatusBadgeStatus = LoadStatusName | DeliveryStateName | "NO_CONTACT";
export type StatusBadgeSize = "sm" | "lg";

export interface StatusBadgeProps {
  status: StatusBadgeStatus;
  size?: StatusBadgeSize;
  /** Configured operational term (Req 48.3). Defaults to the table label. */
  label?: string;
  className?: string;
}

function visualOf(status: StatusBadgeStatus): StatusVisual {
  if (status === "NO_CONTACT") return NO_CONTACT_VISUAL;
  if (Object.prototype.hasOwnProperty.call(LOAD_STATUS_VISUALS, status)) return LOAD_STATUS_VISUALS[status as LoadStatusName];
  return DELIVERY_VISUALS[status as DeliveryStateName];
}

/** Icon, label in `--color-text` and a 4 px edge in the status colour (Req 6.3, 44.2, 44.3). */
export function StatusBadge({ status, size = "sm", label, className }: StatusBadgeProps) {
  const v = visualOf(status);
  return (
    <span className={cx(styles.badge, className)} data-size={size} data-tone={v.colorToken} data-pattern={status === "NO_CONTACT" ? "dashed" : "solid"}>
      <Icon id={v.iconId as IconId} size={size === "lg" ? "lg" : "sm"} className={styles.icon} />
      <span className={styles.label}>{label ?? v.label}</span>
    </span>
  );
}
