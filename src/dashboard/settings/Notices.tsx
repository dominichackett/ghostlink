import { conflictCopy } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { IconId } from "../../ui/icons/registry";
import { MonoTimes } from "./MonoTimes";
import styles from "./SettingsFields.module.css";

/**
 * A version conflict: who changed the configuration and when, in the message the Admin API client built (Req 10.7). It offers
 * the reload and never resends the change, so the other administrator's work is not overwritten (Req 4.5).
 */
export function ConflictNotice({ message, onReload, busy = false }: { message: string; onReload: () => void; busy?: boolean }) {
  return (
    <div className={styles.warning} role="alert" data-part="conflict">
      <p className={styles["warning-text"]}>
        <Icon id="severity-warning" size="md" />
        <span><MonoTimes text={message} /></span>
      </p>
      <p className={styles["warning-note"]}>{conflictCopy.reloadNote}</p>
      <Button onClick={onReload} aria-disabled={busy || undefined} data-part="reload">{conflictCopy.reload}</Button>
    </div>
  );
}

/** A failure that names no field: a refusal of the server, a lost connection, a database outage. Icon and text. */
export function ErrorNote({ message, kind = "error" }: { message: string; kind?: string }) {
  return (
    <p className={styles.error} role="alert" data-part="form-error" data-kind={kind}>
      <Icon id="severity-critical" size="md" />
      <span>{message}</span>
    </p>
  );
}

/** A plain statement with an info icon. */
export function InfoNote({ children, icon = "severity-info" }: { children: string; icon?: IconId }) {
  return (
    <p className={styles.note} data-part="note">
      <Icon id={icon} size="md" />
      <span>{children}</span>
    </p>
  );
}
