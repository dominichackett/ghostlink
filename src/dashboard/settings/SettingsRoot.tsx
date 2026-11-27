"use client";
// Entry of `/dashboard/settings` (ghostlink-admin-maps Req 8.17, 10.1, 10.10, 10.11, 25.11, design "SettingsRoot"). It reads
// `GET /api/admin/status` and shows one of: the database-unavailable message, the no-account notice, the sign-in form, the
// password change form (only that form and Sign out) or the Settings Area. A 401 from any request returns to the sign-in form.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { confirmCopy as C } from "../../copy/settings-forms";
import { adminMessages, settingsLabels as L } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { AdminApi, type AdminStatus, type ApiResult } from "./admin-api";
import { ChangePasswordForm } from "./ChangePasswordForm";
import { ConfirmDialog } from "./ConfirmDialog";
import { SettingsArea, type SettingsAreaProps } from "./SettingsArea";
import { rootView, type RootView } from "./settings-model";
import { SignInForm } from "./SignInForm";
import styles from "./SettingsRoot.module.css";

export interface SettingsRootProps {
  /** Client of the Admin API. A page gets its own. Tests and previews pass one with a fake `fetch`. */
  api?: AdminApi;
  /** Passed to the Settings Area. */
  renderEntry?: SettingsAreaProps["renderEntry"];
}

export function SettingsRoot({ api: injected, renderEntry }: SettingsRootProps) {
  const [api] = useState(() => injected ?? new AdminApi());
  const [status, setStatus] = useState<ApiResult<AdminStatus> | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Unsaved changes of a Settings form: leaving for the console asks first (Req 10.14).
  const [dirty, setDirty] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const linkRef = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    setStatus(null);
    setStatus(await api.status());
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const view = rootView(status);
  // A request answered 401: the page goes back to the sign-in form and says why (Req 9.13).
  const sessionEnded = useCallback(() => {
    setNotice(adminMessages.sessionEnded);
    void load();
  }, [load]);
  const signedOut = useCallback(() => {
    setNotice(null);
    void load();
  }, [load]);

  return (
    <div className={styles.shell} data-view={view.kind}>
      <header className={styles.header}>
        <h1 className={styles.title}>{L.title}</h1>
        {/* While the password must change, only that form and Sign out are shown (Req 25.11). */}
        {view.kind === "change-password" ? null : (
          <a
            className={styles.link}
            href="/dashboard"
            onClick={(e) => {
              if (!dirty) return;
              e.preventDefault();
              linkRef.current = e.currentTarget;
              setConfirmLeave(true);
            }}
          >
            <Icon id="arrow-right" size="sm" />
            {L.backToConsole}
          </a>
        )}
      </header>
      <main className={styles.main} aria-label={L.mainLabel}>
        <Body
          view={view}
          api={api}
          onLoad={() => void load()}
          notice={notice}
          onSessionEnded={sessionEnded}
          onSignedOut={signedOut}
          onDirtyChange={setDirty}
          renderEntry={renderEntry}
        />
      </main>
      <footer className={styles.footer}>{L.zoneNote}</footer>
      <ConfirmDialog
        open={confirmLeave}
        title={C.discardTitle}
        message={C.discardMessage(L.title)}
        confirmLabel={C.discardConfirm}
        cancelLabel={C.discardCancel}
        onConfirm={() => { setConfirmLeave(false); setDirty(false); window.location.assign("/dashboard"); }}
        onCancel={() => setConfirmLeave(false)}
        returnFocusTo={linkRef}
      />
    </div>
  );
}

interface BodyProps {
  view: RootView;
  api: AdminApi;
  onLoad: () => void;
  notice: string | null;
  onSessionEnded: () => void;
  onSignedOut: () => void;
  onDirtyChange: (dirty: boolean) => void;
  renderEntry: SettingsAreaProps["renderEntry"];
}

function Body({ view, api, onLoad, notice, onSessionEnded, onSignedOut, onDirtyChange, renderEntry }: BodyProps): ReactNode {
  switch (view.kind) {
    case "loading":
      return <Message kind="loading" text={L.checking} />;
    case "offline":
      return <Message kind="offline" text={view.message} onRetry={onLoad} />;
    case "unavailable":
      return <Message kind="unavailable" text={view.message} onRetry={onLoad} />;
    case "no-account":
      return <div className={styles.center}><SignInForm api={api} onSignedIn={onLoad} noAccount /></div>;
    case "sign-in":
      return <div className={styles.center}><SignInForm api={api} onSignedIn={onLoad} notice={notice} /></div>;
    case "change-password":
      return (
        <div className={styles.center}>
          <ChangePasswordForm
            api={api}
            forced
            onChanged={onLoad}
            onSignOut={() => { void api.signOut().then(onSignedOut); }}
            onSessionEnded={onSessionEnded}
          />
        </div>
      );
    case "area":
      return (
        <SettingsArea
          api={api}
          username={view.username}
          onSignedOut={onSignedOut}
          onSessionEnded={onSessionEnded}
          onDirtyChange={onDirtyChange}
          renderEntry={renderEntry}
        />
      );
  }
}

/** Designed loading, offline and database-unavailable states with a text message and the next action (Req 10.11, 10.13). */
function Message({ kind, text, onRetry }: { kind: "loading" | "offline" | "unavailable"; text: string; onRetry?: () => void }) {
  return (
    <div className={styles.center}>
      <section className={styles.message} data-state={kind} role={kind === "loading" ? "status" : "alert"}>
        <p className={styles["message-text"]}>
          <Icon id={kind === "loading" ? "clock" : kind === "offline" ? "signal-off" : "severity-critical"} size="md" />
          <span>{text}</span>
        </p>
        {onRetry ? <Button onClick={onRetry}>{L.retry}</Button> : null}
      </section>
    </div>
  );
}
