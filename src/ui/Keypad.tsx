"use client";

import { Icon } from "./icons/Icon";
import { applyKeypadKey, KEYPAD_LAYOUT, type KeypadKey } from "./keypad-input";
import { cx } from "./cx";
import styles from "./Keypad.module.css";

export interface KeypadProps {
  /** Current entry string, for example `18.5`. */
  value: string;
  onChange: (next: string) => void;
  /** Accessible name of the keypad region. */
  label?: string;
  className?: string;
}

/** Numeric keypad with 56 px keys, 12 px gaps, a decimal point, backspace and tenths-only entry (Req 45.14). */
export function Keypad({ value, onChange, label = "Number keypad", className }: KeypadProps) {
  const press = (key: KeypadKey) => onChange(applyKeypadKey(value, key));
  return (
    <div className={cx(styles.pad, className)} role="group" aria-label={label}>
      {KEYPAD_LAYOUT.map((key) => (
        <button
          key={key}
          type="button"
          className={styles.key}
          data-key={key}
          aria-label={key === "backspace" ? "Delete last digit" : key === "." ? "Decimal point" : undefined}
          onClick={() => press(key)}
        >
          {key === "backspace" ? <Icon id="x" size="lg" /> : key}
        </button>
      ))}
    </div>
  );
}
