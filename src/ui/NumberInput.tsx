import type { InputHTMLAttributes } from "react";
import styles from "./TextInput.module.css";

export interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type" | "inputMode" | "min" | "max" | "step"> {
  /** Unit shown as a suffix inside the field, for example `t` or `m³` (Req 49.3). */
  unit?: string;
  /** Digits after the decimal point allowed on the keyboard hint. 0 selects the integer keypad. */
  decimals?: number;
  min?: number;
  max?: number;
}

/**
 * Numeric input with tabular figures and a unit suffix. It uses `type="text"` with `inputMode`
 * so the browser does not reformat the value. Range checks belong to the caller.
 */
export function NumberInput({
  unit, decimals = 1, min, max, className, disabled, "aria-invalid": ariaInvalid, ...rest
}: NumberInputProps) {
  const invalid = ariaInvalid === true || ariaInvalid === "true";
  return (
    <span className={[styles.wrap, className].filter(Boolean).join(" ")} data-invalid={invalid} data-disabled={!!disabled}>
      <input
        {...rest}
        type="text"
        inputMode={decimals > 0 ? "decimal" : "numeric"}
        autoComplete="off"
        data-min={min}
        data-max={max}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        className={`${styles.input} ${styles.numeric}`}
      />
      {unit ? <span className={styles.unit}>{unit}</span> : null}
    </span>
  );
}
