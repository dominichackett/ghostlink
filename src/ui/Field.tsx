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
  /**
   * Whether the error is a live `role="alert"` message (default true). Pass false for the field the form focuses when the
   * error appears: the screen reader then reads the error once, as the description of the focused control. With both, NVDA
   * read it twice (UI-49.1, Req 49).
   */
  errorLive?: boolean;
  /** Receives the id and ARIA attributes the control must spread. */
  children: (control: FieldControlProps) => ReactNode;
}
/** Label above, control, then hint and error text under it (Req 49.2, 49.3). */
export function Field({ label, error, hint, errorLive = true, children }: FieldProps) {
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
        <p id={errorId} className={styles.error} role={errorLive ? "alert" : undefined} data-part="field-error">
          <Icon id="severity-critical" size="sm" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The first field, in form order, that has an error. Forms that move focus to the first invalid control pass
 * `errorLive={key !== firstInvalid(order, errors)}` so that error is read once, as the focused control's description,
 * while the errors of later fields stay live (UI-49.1, Req 49).
 */
export function firstInvalid<K extends string>(order: readonly K[], errors: Partial<Record<K, string | undefined>>): K | undefined {
  return order.find((k) => errors[k] !== undefined && errors[k] !== "");
}
