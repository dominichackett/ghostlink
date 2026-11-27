"use client";
// Sign-in form of the Settings Area, screen `SettingsSignIn` (ghostlink-admin-maps Req 8.17, 9.2, 9.22, 10.10).
// `SignInFormView` is the markup, driven by props, so every state renders without a server. `SignInForm` holds the
// field values and calls the Admin API. Every 401 shows the one generic message of `adminMessages.signInFailed`, whether
// the name is unknown, the account is disabled or the password is wrong (Req 9.2). A 429 shows the time at which signing
// in is possible again, in 24-hour America/Port_of_Spain time (Req 9.22). With no account, only the instruction to run
// `npm run admin:create` shows, and no form (Req 8.17).
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { signInLabels as L } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Field, firstInvalid } from "../../ui/Field";
import { Icon } from "../../ui/icons/Icon";
import { TextInput } from "../../ui/TextInput";
import type { AdminApi, AdminError, SignInResult } from "./admin-api";
import { MonoTimes } from "./MonoTimes";
import styles from "./SettingsForm.module.css";

export interface SignInFieldErrors {
  username?: string;
  password?: string;
}

/** Empty-field messages. The server checks the rest, and answers the same for every wrong name or password. */
export function validateSignIn(username: string, password: string): SignInFieldErrors {
  const errors: SignInFieldErrors = {};
  if (username.trim() === "") errors.username = L.usernameEmpty;
  if (password === "") errors.password = L.passwordEmpty;
  return errors;
}

export interface SignInFormViewProps {
  username: string;
  password: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: () => void;
  busy?: boolean;
  fieldErrors?: SignInFieldErrors;
  /** A failed request: the generic 401, a lockout, a lost connection or an outage. */
  error?: AdminError | null;
  /** Message above the form, for example that the session ended. */
  notice?: string | null;
  /** No Admin Account exists: show the instruction and no form. */
  noAccount?: boolean;
}

const FIELD_ORDER = ["username", "password"] as const;

export function SignInFormView({
  username, password, onUsernameChange, onPasswordChange, onSubmit, busy = false, fieldErrors = {}, error = null, notice = null,
  noAccount = false,
}: SignInFormViewProps) {
  const titleId = useId();
  const focused = firstInvalid(FIELD_ORDER, fieldErrors);

  if (noAccount) {
    return (
      <section className={styles.card} aria-labelledby={titleId} data-screen="SettingsSignIn" data-state="no-account">
        <h2 id={titleId} className={styles.title}>{L.noAccountTitle}</h2>
        <p className={styles.notice} data-part="no-account">
          <Icon id="severity-info" size="md" />
          <span>
            {L.noAccount.before}
            <code className={styles.command}>{L.noAccount.command}</code>
            {L.noAccount.after}
          </span>
        </p>
      </section>
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!busy) onSubmit();
  };

  return (
    <section className={styles.card} aria-labelledby={titleId} data-screen="SettingsSignIn" data-state={error ? error.kind : busy ? "busy" : "idle"}>
      <h2 id={titleId} className={styles.title}>{L.title}</h2>
      <p className={styles.intro}>{L.intro}</p>
      {notice ? (
        <p className={styles.notice} role="status" data-part="notice">
          <Icon id="severity-info" size="md" />
          <span>{notice}</span>
        </p>
      ) : null}
      <form className={styles.form} onSubmit={submit} noValidate data-part="sign-in-form">
        <Field label={L.username} error={fieldErrors.username} errorLive={focused !== "username"}>
          {(c) => (
            <TextInput
              {...c}
              name="username"
              value={username}
              onChange={(e) => onUsernameChange(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
            />
          )}
        </Field>
        <Field label={L.password} error={fieldErrors.password} errorLive={focused !== "password"}>
          {(c) => (
            <TextInput
              {...c}
              type="password"
              name="password"
              value={password}
              onChange={(e) => onPasswordChange(e.target.value)}
              autoComplete="current-password"
            />
          )}
        </Field>
        {error ? (
          <p className={styles.error} role="alert" data-part="form-error" data-kind={error.kind}>
            <Icon id="severity-critical" size="md" />
            {/* The end of the Lockout is a time, so it is set in the monospace face (UI-43.4). */}
            <span><MonoTimes text={error.message} /></span>
          </p>
        ) : null}
        {/* aria-disabled, not disabled, while signing in: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <div className={styles.actions}>
          <Button variant="primary" type="submit" aria-disabled={busy || undefined}>
            {busy ? L.submitting : L.submit}
          </Button>
        </div>
      </form>
    </section>
  );
}

export interface SignInFormProps {
  api: AdminApi;
  /** Called after a successful sign-in. The caller reads the status again. */
  onSignedIn: (result: SignInResult) => void;
  /** Whether no Admin Account exists. */
  noAccount?: boolean;
  /** Message above the form, for example `The administrator session ended. Sign in again.` */
  notice?: string | null;
}

export function SignInForm({ api, onSignedIn, noAccount = false, notice = null }: SignInFormProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<SignInFieldErrors>({});
  const [error, setError] = useState<AdminError | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  // Bumped after a failed request so focus returns to the password field, which the administrator retypes.
  const [retype, setRetype] = useState(0);

  // The first field in error takes focus, so a keyboard user lands on the message (Req 10.6, 49.2).
  useEffect(() => {
    if (Object.keys(fieldErrors).length === 0) return;
    rootRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors]);
  useEffect(() => {
    if (retype > 0) rootRef.current?.querySelector<HTMLElement>('input[name="password"]')?.focus();
  }, [retype]);

  const submit = async () => {
    const errors = validateSignIn(username, password);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setError(null);
    setBusy(true);
    const result = await api.signIn(username.trim(), password);
    setBusy(false);
    // The password is not kept in the page once it was sent.
    setPassword("");
    if (result.ok) {
      onSignedIn(result.data);
      return;
    }
    setError(result.error);
    setRetype((n) => n + 1);
  };

  return (
    <div ref={rootRef}>
      <SignInFormView
        username={username}
        password={password}
        onUsernameChange={setUsername}
        onPasswordChange={setPassword}
        onSubmit={() => void submit()}
        busy={busy}
        fieldErrors={fieldErrors}
        error={error}
        notice={notice}
        noAccount={noAccount}
      />
    </div>
  );
}
