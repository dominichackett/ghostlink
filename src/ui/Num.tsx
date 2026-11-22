import { cx } from "./cx";
import styles from "./Num.module.css";

export interface NumProps {
  /** Already formatted value, for example from `formatQuantity`. Without `unit` it is shown as is. */
  value: string | number;
  /** Unit suffix such as `t`, `m³` or `km/h` (Req 48.4). */
  unit?: string;
  className?: string;
}

/** Number in tabular figures with an optional unit suffix (Req 43.4, 48.4). */
export function Num({ value, unit, className }: NumProps) {
  return (
    <span className={cx("num", styles.num, className)}>
      {value}
      {unit ? <span className={styles.unit}>{"\u00A0"}{unit}</span> : null}
    </span>
  );
}
