import type { InputHTMLAttributes } from "react";
import styles from "./TextInput.module.css";

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "size" | "type"> {
  type?: "text" | "search" | "tel" | "email" | "password";
  /** Unit shown as a suffix inside the field, for example `t` or `m³` (Req 49.3). */
  unit?: string;
}

/** Single-line text input. Pair with `Field` for the label and error text. */
export function TextInput({ unit, className, disabled, "aria-invalid": ariaInvalid, type = "text", ...rest }: TextInputProps) {
  const invalid = ariaInvalid === true || ariaInvalid === "true";
  return (
    <span className={[styles.wrap, className].filter(Boolean).join(" ")} data-invalid={invalid} data-disabled={!!disabled}>
      <input {...rest} type={type} disabled={disabled} aria-invalid={ariaInvalid} className={styles.input} />
      {unit ? <span className={styles.unit}>{unit}</span> : null}
    </span>
  );
}
