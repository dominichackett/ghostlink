import { useId, type ReactNode } from "react";
import { Icon } from "./icons/Icon";
import styles from "./Field.module.css";

export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

export interface FieldProps {
  label: string;
  /** Message in the form object, condition, action. Shown under the control. */
  error?: string;
  hint?: string;
  /** Receives the id and ARIA attributes the control must spread. */
  children: (control: FieldControlProps) => ReactNode;
}

/** Label above, control, then hint and error text under it (Req 49.2, 49.3). */
export function Field({ label, error, hint, children }: FieldProps) {
  const uid = useId();
  const id = `${uid}-control`;
  const hintId = hint ? `${uid}-hint` : undefined;
  const errorId = error ? `${uid}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint ? <p id={hintId} className={styles.hint}>{hint}</p> : null}
      {error ? (
        <p id={errorId} className={styles.error} role="alert">
          <Icon id="severity-critical" size="sm" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}
