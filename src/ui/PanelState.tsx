import type { ReactNode } from "react";
import { panelStateMessage, type PanelId, type PanelStateKind } from "../copy/panel-states";
import { Icon } from "./icons/Icon";
import type { IconId } from "./icons/registry";
import { cx } from "./cx";
import styles from "./PanelState.module.css";

export interface PanelStateProps {
  panel: PanelId;
  state: PanelStateKind;
  /** UTC ms of the last update, used by the `offline` message. */
  lastUpdateMs?: number | null;
  retrySeconds?: number;
  /** Logs tab name such as `FRAMES`. */
  tab?: string;
  /** Next action, for example a `Button`. */
  action?: ReactNode;
  /** Placeholder shape of the real content for `loading`. */
  placeholderRows?: number;
  placeholderColumns?: number;
  className?: string;
  /**
   * Text that replaces the panel message, for a state of one object inside a panel, such as a ticket detail that names
   * its Ticket ID. It states the object, the condition and the action, like the panel messages.
   */
  message?: string;
}

const STATE_ICON: Record<PanelStateKind, IconId> = {
  empty: "search",
  loading: "clock",
  error: "severity-critical",
  offline: "signal-off",
};

/**
 * One designed state of a panel: a text message that names the panel and the condition, and a
 * next action where one exists (Req 46.9, 46.10). `loading` also draws a static placeholder with
 * the layout of the content, never a spinner alone.
 */
export function PanelState({
  panel, state, lastUpdateMs, retrySeconds, tab, action, placeholderRows = 6, placeholderColumns = 4, className,
  message: messageOverride,
}: PanelStateProps) {
  const message = messageOverride ?? panelStateMessage(panel, state, { lastUpdateMs, retrySeconds, tab });
  return (
    <div
      className={cx(styles.state, className)}
      data-state={state}
      // The offline line is visible text, not a live message. A lost connection is announced once by the console (see
      // `ConnectionAnnouncer`), not by every panel at once (Req 49.1).
      role={state === "error" ? "alert" : state === "offline" ? undefined : "status"}
    >
      {state === "loading" ? (
        <div className={styles.skeleton} aria-hidden="true" data-part="skeleton">
          <div className={styles["skeleton-header"]}>
            {Array.from({ length: placeholderColumns }, (_, c) => (
              <span key={c} className={styles.bar} />
            ))}
          </div>
          {Array.from({ length: placeholderRows }, (_, r) => (
            <div key={r} className={styles["skeleton-row"]}>
              {Array.from({ length: placeholderColumns }, (_, c) => (
                <span key={c} className={styles.bar} />
              ))}
            </div>
          ))}
        </div>
      ) : null}
      <p className={styles.message}>
        <Icon id={STATE_ICON[state]} size="md" className={styles.icon} />
        <span>{message}</span>
      </p>
      {action ? <div className={styles.action}>{action}</div> : null}
    </div>
  );
}
