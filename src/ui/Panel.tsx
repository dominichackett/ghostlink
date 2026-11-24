import { useId, type ReactNode } from "react";
import { lastUpdateText, panelName, type PanelId, type PanelStateKind } from "../copy/panel-states";
import { PanelState } from "./PanelState";
import { cx } from "./cx";
import styles from "./Panel.module.css";

export interface PanelHeaderProps {
  id?: string;
  /** Region name in caps, for example `FLEET`. */
  title: string;
  lastUpdateMs?: number | null;
  /** While the Sync Server connection is lost the header shows the time of the last update (Req 46.11). */
  offline?: boolean;
  actions?: ReactNode;
}

/** 32 px panel header: region name, last update time, actions (Req 46.4, 46.9). */
export function PanelHeader({ id, title, lastUpdateMs, offline = false, actions }: PanelHeaderProps) {
  return (
    <header className={styles.header}>
      <h2 id={id} className={styles.title}>{title.toUpperCase()}</h2>
      <span className={styles.updated}>{lastUpdateText(lastUpdateMs, offline)}</span>
      {actions ? <div className={styles.actions}>{actions}</div> : null}
    </header>
  );
}

export type PanelStatus = "ready" | PanelStateKind;

export interface PanelProps {
  panel: PanelId;
  /** Logs tab name such as `FRAMES`. Replaces `LOGS` as the region name. */
  tab?: string;
  /** `ready` shows the children. Other values show the designed state in place of the children. */
  status: PanelStatus;
  /** True while the Sync Server connection is lost. */
  offline?: boolean;
  lastUpdateMs?: number | null;
  retrySeconds?: number;
  actions?: ReactNode;
  /** Next action shown inside the state, for example a retry `Button`. */
  stateAction?: ReactNode;
  placeholderRows?: number;
  placeholderColumns?: number;
  /**
   * Shows the offline line above the data while offline. Default true. A panel that renders its own designed states
   * inside its content (for example the logs tabs) turns it off, so the message appears once.
   */
  offlineLine?: boolean;
  className?: string;
  children?: ReactNode;
}

/**
 * Dashboard panel: a 1 px framed `<section>` named by its header. Offline panels keep their last
 * data and show the offline line above it. An offline panel with no data shows the offline state
 * (Req 46.9, 46.10, 46.11).
 */
export function Panel({
  panel, tab, status, offline = false, lastUpdateMs, retrySeconds, actions, stateAction,
  placeholderRows, placeholderColumns, offlineLine = true, className, children,
}: PanelProps) {
  const titleId = useId();
  const showData = status === "ready";
  const stateOnly: PanelStateKind | null = showData ? null : offline ? "offline" : status;
  const stateProps = { panel, tab, lastUpdateMs, retrySeconds, placeholderRows, placeholderColumns };
  return (
    <section className={cx(styles.panel, className)} aria-labelledby={titleId} data-status={status} data-offline={offline || undefined}>
      <PanelHeader id={titleId} title={panelName(panel, tab)} lastUpdateMs={lastUpdateMs} offline={offline} actions={actions} />
      <div className={styles.content}>
        {showData && offline && offlineLine ? <PanelState {...stateProps} state="offline" /> : null}
        {stateOnly ? <PanelState {...stateProps} state={stateOnly} action={stateAction} /> : children}
      </div>
    </section>
  );
}
