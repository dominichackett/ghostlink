import { useId } from "react";
import * as RadixToggleGroup from "@radix-ui/react-toggle-group";
import { Icon } from "../icons/Icon";
import { cx } from "../cx";
import { VisuallyHidden } from "./VisuallyHidden";
import styles from "./Toggle.module.css";

export interface ToggleGroupOption {
  value: string;
  label: string;
  /**
   * Marks the option as not available now, for example a map type whose tileset is not installed. The button is not
   * `disabled`: it stays in the roving focus order with `aria-disabled="true"` and the description as its accessible
   * description, so a keyboard or screen reader user can read why it is off. Choosing it does nothing.
   */
  unavailable?: {
    description: string;
    /** Short visible text after the label, for example `not installed`, so the state is not shown by style alone. */
    note?: string;
  };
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
  /** `compact` items are 32 px high (`--size-row-max`), for a control cluster on a map. Default items are 48 px. */
  size?: "default" | "compact";
}

function Item({ option, size }: { option: ToggleGroupOption; size: "default" | "compact" }) {
  const descriptionId = useId();
  const off = option.unavailable;
  // The description sits beside the button, not inside it, so it is the description and not part of the accessible name.
  return (
    <>
      <RadixToggleGroup.Item
        value={option.value}
        className={cx(styles.toggle, styles.choice, styles.item)}
        data-size={size === "compact" ? "compact" : undefined}
        data-unavailable={off ? "true" : undefined}
        aria-disabled={off ? "true" : undefined}
        aria-describedby={off ? descriptionId : undefined}
      >
        <span className={styles.mark} aria-hidden="true">
          <Icon id="check" size="sm" />
        </span>
        <span>{option.label}</span>
        {off?.note ? <span className={styles.note}>{off.note}</span> : null}
      </RadixToggleGroup.Item>
      {off ? <VisuallyHidden id={descriptionId}>{off.description}</VisuallyHidden> : null}
    </>
  );
}

/**
 * Single-choice button group on Radix ToggleGroup (Req 41.4). Each button is at least 48 px high, or 32 px with
 * `size="compact"`. The checked button has an accent fill and border and a check icon, so it differs from the others by
 * shape as well as colour (Req 49.3). Radix renders it as `role="radiogroup"` with `role="radio"` items.
 */
export function ToggleGroup({
  options, value, onValueChange, label, invalid, describedBy, disabled, className, size = "default",
}: ToggleGroupProps) {
  const unavailable = new Set(options.filter((o) => o.unavailable).map((o) => o.value));
  return (
    <RadixToggleGroup.Root
      type="single"
      value={value ?? ""}
      onValueChange={(v) => {
        if (v && !unavailable.has(v)) onValueChange(v);
      }}
      className={cx(styles.group, className)}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      data-invalid={invalid ? "true" : undefined}
      data-severity={invalid ? "critical" : undefined}
      data-size={size === "compact" ? "compact" : undefined}
      disabled={disabled}
    >
      {options.map((o) => (
        <Item key={o.value} option={o} size={size} />
      ))}
    </RadixToggleGroup.Root>
  );
}
