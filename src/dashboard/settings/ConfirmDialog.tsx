"use client";
// Confirmation dialog of the Settings Area, screen `SettingsConfirm` (ghostlink-admin-maps Req 5.10, 7.5, 10.8, 10.14,
// 25.10, design "ConfirmDialog"). It serves five cases with one layout: Remove and Retire with the reference counts the
// server read (and, for a call sign, the open tickets and timers), a change the server asked to confirm
// (`CONFIRM_REQUIRED`), discarding unsaved changes, and the Accounts actions whose consequence is named. The body states
// the object, the condition and the action, then lists the counts, then the buttons.
import { useId, type ReactNode } from "react";
import { confirmCopy as C, conflictCopy } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { Dialog } from "../../ui/primitives/Dialog";
import type { CountLine } from "./entity-model";
import { MonoTimes } from "./MonoTimes";
import styles from "./ConfirmDialog.module.css";

export interface ConfirmBodyProps {
  /** Sentence under the title: what happens when the administrator confirms. */
  message: string;
  /** Second sentence, for example that the server asks for the confirmation. */
  note?: string;
  /** Rows that refer to the entry, as counted by the server (Req 10.8). `null` leaves the section out. */
  references?: readonly CountLine[] | null;
  referencesHeading?: string;
  /** Open tickets, active hydration timers and open loads of a call sign (Req 5.10). */
  openWork?: readonly CountLine[] | null;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "primary" | "danger";
  busy?: boolean;
  /** Message of a refused or failed confirmation. */
  error?: string | null;
  /** The configuration changed after the page loaded: shows who and when, and offers the reload (Req 10.7). */
  conflict?: { message: string; onReload: () => void } | null;
  onConfirm: () => void;
  onCancel: () => void;
}

function CountList({ heading, lines, empty }: { heading: string; lines: readonly CountLine[]; empty?: string }) {
  const id = useId();
  return (
    <section className={styles.counts} aria-labelledby={id}>
      <h3 id={id} className={styles["counts-heading"]}>{heading}</h3>
      {lines.length === 0 ? (
        <p className={styles.none}>{empty ?? C.noReferences}</p>
      ) : (
        <ul className={styles.list}>
          {lines.map((l) => (
            <li key={l.key} className={styles.item} data-count={l.key}>
              <span>{l.label}</span>
              <span className={styles.number}>{l.count}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Markup of the dialog body, driven by props so every state renders without a browser. */
export function ConfirmBody({
  message, note, references = null, referencesHeading = C.referencesHeading, openWork = null, confirmLabel, cancelLabel = C.cancel,
  variant = "danger", busy = false, error = null, conflict = null, onConfirm, onCancel,
}: ConfirmBodyProps): ReactNode {
  return (
    <div className={styles.body} data-screen="SettingsConfirm" data-state={conflict ? "conflict" : error ? "error" : busy ? "busy" : "idle"}>
      <p className={styles.message} data-part="message">{message}</p>
      {note ? <p className={styles.note} data-part="note">{note}</p> : null}
      {openWork && openWork.length > 0 ? <CountList heading={C.openWorkHeading} lines={openWork} /> : null}
      {references ? <CountList heading={referencesHeading} lines={references} /> : null}
      {conflict ? (
        <div className={styles.conflict} role="alert" data-part="conflict">
          <p className={styles["conflict-text"]}>
            <Icon id="severity-warning" size="md" />
            <span><MonoTimes text={conflict.message} /></span>
          </p>
          <p className={styles.note}>{conflictCopy.reloadNote}</p>
          <Button onClick={conflict.onReload} data-part="reload">{conflictCopy.reload}</Button>
        </div>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert" data-part="error">
          <Icon id="severity-critical" size="md" />
          <span>{error}</span>
        </p>
      ) : null}
      <div className={styles.actions}>
        <Button onClick={onCancel} data-part="cancel">{cancelLabel}</Button>
        {/* aria-disabled, not disabled, while working: a disabled button drops focus to the page (UI-49.1, Req 49.2). */}
        <Button variant={variant} onClick={() => { if (!busy) onConfirm(); }} aria-disabled={busy || conflict !== null || undefined} data-part="confirm">
          {busy ? C.working : confirmLabel}
        </Button>
      </div>
    </div>
  );
}

export interface ConfirmDialogProps extends ConfirmBodyProps {
  open: boolean;
  title: string;
  returnFocusTo?: { current: HTMLElement | null };
}

export function ConfirmDialog({ open, title, returnFocusTo, ...body }: ConfirmDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) body.onCancel(); }} title={title} returnFocusTo={returnFocusTo}>
      {open ? <ConfirmBody {...body} /> : null}
    </Dialog>
  );
}
