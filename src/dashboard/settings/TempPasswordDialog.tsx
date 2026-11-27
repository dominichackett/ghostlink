"use client";
// Shows a Temporary Password once (ghostlink-admin-maps Req 25.3, 25.4, 25.6). The dialog names the account, shows the 16
// characters in the monospace face, offers a copy action and says that the password cannot be shown again. The password
// comes in as a prop for as long as the dialog is open. The dialog keeps no copy of it: not in its own state, not in
// storage, not in the URL and not in a log. When the dialog closes, the caller drops its reference and nothing of the
// password remains in the page.
import { useState } from "react";
import { tempPasswordCopy as T } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import styles from "./TempPasswordDialog.module.css";

export type CopyState = "idle" | "copied" | "failed";

export interface TempPasswordBodyProps {
  username: string;
  password: string;
  copy: CopyState;
  onCopy: () => void;
  onClose: () => void;
}

/** Markup of the dialog body, driven by props. */
export function TempPasswordBody({ username, password, copy, onCopy, onClose }: TempPasswordBodyProps) {
  return (
    <div className={styles.body} data-part="temp-password-dialog" data-account={username}>
      <p className={styles.once} data-part="once">
        <Icon id="severity-warning" size="md" />
        <span>{T.once}</span>
      </p>
      <div className={styles.secret}>
        <span className={styles.label}>{T.label}</span>
        <code className={styles.password} data-part="temp-password">{password}</code>
      </div>
      <p className={styles.copied} role="status" data-part="copy-status">
        {copy === "copied" ? T.copied : copy === "failed" ? T.copyFailed : ""}
      </p>
      <div className={styles.actions}>
        <Button onClick={onCopy} data-part="copy">
          <Icon id="copy" size="sm" />
          {T.copy}
        </Button>
        <Button variant="primary" onClick={onClose} data-part="close">{T.close}</Button>
      </div>
    </div>
  );
}

export interface TempPasswordDialogProps {
  /** The account and its Temporary Password, or null while closed. The caller sets null on close. */
  secret: { username: string; kind: "created" | "reset"; password: string } | null;
  onClose: () => void;
  returnFocusTo?: { current: HTMLElement | null };
}

export function TempPasswordDialog({ secret, onClose, returnFocusTo }: TempPasswordDialogProps) {
  const [copy, setCopy] = useState<CopyState>("idle");
  const close = (): void => {
    setCopy("idle");
    onClose();
  };
  const doCopy = async (): Promise<void> => {
    if (!secret) return;
    try {
      await navigator.clipboard.writeText(secret.password);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };
  return (
    <Dialog
      open={secret !== null}
      onOpenChange={(o) => { if (!o) close(); }}
      title={secret ? (secret.kind === "created" ? T.titleCreated(secret.username) : T.titleReset(secret.username)) : ""}
      description={secret ? T.description(secret.username) : undefined}
      returnFocusTo={returnFocusTo}
    >
      {secret ? (
        <TempPasswordBody username={secret.username} password={secret.password} copy={copy} onCopy={() => void doCopy()} onClose={close} />
      ) : null}
    </Dialog>
  );
}
