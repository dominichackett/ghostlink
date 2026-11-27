"use client";
// Password change form, screen `SettingsPassword` (ghostlink-admin-maps Req 25.11, 25.12). It serves two cases. While the
// account must change its password it is the only form, with Sign out beside it (`forced`). Otherwise an administrator
// opens it from the header (`Cancel` closes it). The 422 message of a refused new password shows on that field, and a wrong
// current password on the current password field. The policy hint states the rules that the server enforces (Req 8.6, 8.7).
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { passwordLabels as L } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { TextInput } from "../../ui/TextInput";
import type { AdminApi, AdminError } from "./admin-api";
import { passwordErrorFields, type PasswordField, type PasswordFieldErrors } from "./settings-model";
import styles from "./SettingsForm.module.css";

export interface PasswordValues {
  current: string;
  next: string;
  repeat: string;
}

/** Empty-field and mismatch messages. The server checks the policy and that the new password differs (Req 25.12). */
export function validatePasswordChange(v: PasswordValues): Partial<Record<PasswordField, string>> {
  const errors: Partial<Record<PasswordField, string>> = {};
  if (v.current === "") errors.current = L.currentEmpty;
  if (v.next === "") errors.next = L.nextEmpty;
  if (v.repeat === "") errors.repeat = L.repeatEmpty;
  else if (v.next !== "" && v.repeat !== v.next) errors.repeat = L.mismatch;
  return errors;
}

export interface ChangePasswordFormViewProps {
  /** The account must change its password: the form shows Sign out instead of Cancel. */
  forced?: boolean;
  /** False inside a dialog that already has the title. */
  showTitle?: boolean;
  values: PasswordValues;
  onChange: (field: PasswordField, value: string) => void;
  onSubmit: () => void;
  /** Cancel of the voluntary change. */
  onCancel?: () => void;
  /** Sign out beside a forced change. */
  onSignOut?: () => void;
  busy?: boolean;
  errors?: PasswordFieldErrors;
}

const ORDER = ["current", "next", "repeat"] as const;

export function ChangePasswordFormView({
  forced = false, showTitle = true, values, onChange, onSubmit, onCancel, onSignOut, busy = false, errors = { fields: {} },
}: ChangePasswordFormViewProps) {
  const titleId = useId();
  const focused = firstInvalid(ORDER, errors.fields);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };
  return (
    <section
      className={styles.card}
      aria-labelledby={showTitle ? titleId : undefined}
      aria-label={showTitle ? undefined : L.titleVoluntary}
      data-screen="SettingsPassword"
      data-embedded={showTitle ? undefined : "true"}
      data-mode={forced ? "forced" : "voluntary"}
    >
      {showTitle ? <h2 id={titleId} className={styles.title}>{forced ? L.titleForced : L.titleVoluntary}</h2> : null}
      {showTitle ? <p className={styles.intro}>{forced ? L.introForced : L.introVoluntary}</p> : null}
      <form className={styles.form} onSubmit={submit} noValidate data-part="password-form">
        <Field label={L.current} error={errors.fields.current} errorLive={focused !== "current"}>
          {(c) => (
            <TextInput
              {...c}
              type="password"
              name="currentPassword"
              value={values.current}
              onChange={(e) => onChange("current", e.target.value)}
              autoComplete="current-password"
            />
          )}
        </Field>
        <Field label={L.next} hint={L.policy} error={errors.fields.next} errorLive={focused !== "next"}>
          {(c) => (
            <TextInput
              {...c}
              type="password"
              name="newPassword"
              value={values.next}
              onChange={(e) => onChange("next", e.target.value)}
              autoComplete="new-password"
            />
          )}
        </Field>
        <Field label={L.repeat} error={errors.fields.repeat} errorLive={focused !== "repeat"}>
          {(c) => (
            <TextInput
              {...c}
              type="password"
              name="repeatPassword"
              value={values.repeat}
              onChange={(e) => onChange("repeat", e.target.value)}
              autoComplete="new-password"
            />
          )}
        </Field>
        {errors.form ? (
          <p className={styles.error} role="alert" data-part="form-error">
            <Icon id="severity-critical" size="md" />
            <span>{errors.form}</span>
          </p>
        ) : null}
        <div className={styles.actions}>
          {forced ? (
            onSignOut ? <Button onClick={onSignOut} data-part="sign-out">{L.signOut}</Button> : null
          ) : (
            onCancel ? <Button onClick={onCancel}>{L.cancel}</Button> : null
          )}
          <Button variant="primary" type="submit" aria-disabled={busy || undefined}>
            {busy ? L.submitting : L.submit}
          </Button>
        </div>
      </form>
    </section>
  );
}

export interface ChangePasswordFormProps {
  api: AdminApi;
  forced?: boolean;
  showTitle?: boolean;
  /** Called after the password changed. */
  onChanged: () => void;
  onCancel?: () => void;
  onSignOut?: () => void;
  /** Called when a request answers 401: the session is gone. */
  onSessionEnded?: () => void;
}

const EMPTY: PasswordValues = { current: "", next: "", repeat: "" };

export function ChangePasswordForm({ api, forced = false, showTitle = true, onChanged, onCancel, onSignOut, onSessionEnded }: ChangePasswordFormProps) {
  const [values, setValues] = useState<PasswordValues>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<PasswordFieldErrors>({ fields: {} });
  const rootRef = useRef<HTMLDivElement | null>(null);

  // The first field in error takes focus (Req 10.6, 49.2).
  useEffect(() => {
    if (Object.keys(errors.fields).length === 0) return;
    rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const submit = async () => {
    const local = validatePasswordChange(values);
    if (Object.keys(local).length > 0) {
      setErrors({ fields: local });
      return;
    }
    setErrors({ fields: {} });
    setBusy(true);
    const result = await api.changePassword(values.current, values.next);
    setBusy(false);
    // No password stays in the page after it was sent.
    setValues(EMPTY);
    if (result.ok) {
      onChanged();
      return;
    }
    if (result.error.kind === "session") {
      onSessionEnded?.();
      return;
    }
    setErrors(passwordErrorFields(result.error as AdminError));
  };

  return (
    <div ref={rootRef}>
      <ChangePasswordFormView
        forced={forced}
        showTitle={showTitle}
        values={values}
        onChange={(field, value) => setValues((v) => ({ ...v, [field]: value }))}
        onSubmit={() => void submit()}
        onCancel={onCancel}
        onSignOut={onSignOut}
        busy={busy}
        errors={errors}
      />
    </div>
  );
}
