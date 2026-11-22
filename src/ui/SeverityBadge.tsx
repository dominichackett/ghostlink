import { SEVERITY_VISUALS, type SeverityName } from "../design/status";
import { Icon } from "./icons/Icon";
import type { IconId } from "./icons/registry";
import { cx } from "./cx";
import styles from "./SeverityBadge.module.css";

export interface SeverityBadgeProps {
  severity: SeverityName;
  className?: string;
}

/** `INFO` circle, `WARNING` triangle, `CRITICAL` octagon, with the label in text colour (Req 44.3). */
export function SeverityBadge({ severity, className }: SeverityBadgeProps) {
  const v = SEVERITY_VISUALS[severity];
  return (
    <span className={cx(styles.badge, className)} data-severity={severity}>
      <Icon id={v.iconId as IconId} size="sm" className={styles.icon} />
      <span className={styles.label}>{v.label}</span>
    </span>
  );
}
