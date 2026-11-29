import { useId, type InputHTMLAttributes } from "react";
import { unitDescription } from "../copy/terms";
import { VisuallyHidden } from "./primitives/VisuallyHidden";
import styles from "./TextInput.module.css";

export interface NumberInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type" | "inputMode" | "min" | "max" | "step"> {
  /** Unit shown as a suffix inside the field, for example `t` or `m³` (Req 49.3). A screen reader reads it as the field's description. */
  unit?: string;
  /** Digits after the decimal point allowed on the keyboard hint. 0 selects the integer keypad. */
  decimals?: number;
  min?: number;
  max?: number;
}

/**
 * Numeric input with tabular figures and a unit suffix. It uses `type="text"` with `inputMode`
 * so the browser does not reformat the value. Range checks belong to the caller.
 * The visible suffix is hidden from the accessibility tree and replaced by a hidden description (`Unit: cubic yards`), which
 * the input points to with `aria-describedby`, so the unit is spoken after the name (Req 49.1).
 */
export function NumberInput({
  unit, decimals = 1, min, max, className, disabled, "aria-invalid": ariaInvalid, "aria-describedby": describedBy, ...rest
}: NumberInputProps) {
  const unitId = useId();
  const invalid = ariaInvalid === true || ariaInvalid === "true";
  const described = [unit ? unitId : undefined, describedBy].filter(Boolean).join(" ") || undefined;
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
        aria-describedby={described}
        className={`${styles.input} ${styles.numeric}`}
      />
      {unit ? (
        <>
          <span className={styles.unit} aria-hidden="true">{unit}</span>
          <VisuallyHidden id={unitId}>{unitDescription(unit)}</VisuallyHidden>
        </>
      ) : null}
    </span>
  );
}
