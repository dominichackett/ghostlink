import * as RadixToggleGroup from "@radix-ui/react-toggle-group";
import { Icon } from "../icons/Icon";
import { cx } from "../cx";
import styles from "./Toggle.module.css";

export interface ToggleGroupOption {
  value: string;
  label: string;
}

export interface ToggleGroupProps {
  options: readonly ToggleGroupOption[];
  /** Selected value, or undefined when none is selected. */
  value: string | undefined;
  /** Called with the new value. A tap on the selected option does not deselect it. */
  onValueChange: (value: string) => void;
  /** Accessible name of the group. */
  label: string;
  invalid?: boolean;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Single-choice button group on Radix ToggleGroup (Req 41.4). Each button is at least 48 px high. The checked button has
 * an accent fill and border and a check icon, so it differs from the others by shape as well as colour (Req 49.3).
 */
export function ToggleGroup({ options, value, onValueChange, label, invalid, describedBy, disabled, className }: ToggleGroupProps) {
  return (
    <RadixToggleGroup.Root
      type="single"
      value={value ?? ""}
      onValueChange={(v) => {
        if (v) onValueChange(v);
      }}
      className={cx(styles.group, className)}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      data-invalid={invalid ? "true" : undefined}
      data-severity={invalid ? "critical" : undefined}
      disabled={disabled}
    >
      {options.map((o) => (
        <RadixToggleGroup.Item key={o.value} value={o.value} className={cx(styles.toggle, styles.choice, styles.item)}>
          <span className={styles.mark} aria-hidden="true">
            <Icon id="check" size="sm" />
          </span>
          <span>{o.label}</span>
        </RadixToggleGroup.Item>
      ))}
    </RadixToggleGroup.Root>
  );
}
