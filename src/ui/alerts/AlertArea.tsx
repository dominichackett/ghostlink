import { useEffect, useRef, useState } from "react";
import { Panel, type PanelStatus } from "../Panel";
import { AlertRow } from "./AlertRow";
import { alertAnnouncement, orderAlerts, severityOf, type AlertItem } from "./severity";
import styles from "./AlertArea.module.css";

export interface AlertAreaProps {
  /** All alerts that are still held: active and acknowledged. */
  alerts: readonly AlertItem[];
  /** Current UTC milliseconds, used for the age of each row. */
  nowMs: number;
  /** `ready` by default. An empty ready list shows the `empty` state. */
  status?: PanelStatus;
  offline?: boolean;
  lastUpdateMs?: number | null;
  onAcknowledge?: (id: string) => void;
  onOpen?: (id: string) => void;
  /**
   * Line above the list that stays until the caller removes it, for example why an `ACK` or `OPEN` did not work.
   * It is a persistent line, never a toast (Req 46.7).
   */
  notice?: { kind: "error" | "info"; text: string } | null;
  /** Rows show the whole detail on a second line (see `AlertRow`). Off by default. */
  wrapDetail?: boolean;
}

/**
 * Persistent Alert Area. Rows are ordered by severity then age. Acknowledged alerts sit in a
 * collapsed section. New alerts are announced in two visually hidden live regions, `role="alert"`
 * for `critical` and `role="status"` for `warning` and `info`. There are no toasts (Req 46.5, 46.6, 46.7).
 */
export function AlertArea({
  alerts, nowMs, status = "ready", offline = false, lastUpdateMs, onAcknowledge, onOpen, notice, wrapDetail = false,
}: AlertAreaProps) {
  const active = orderAlerts(alerts.filter((a) => a.status === "ACTIVE"));
  const acknowledged = alerts
    .filter((a) => a.status === "ACKNOWLEDGED")
    .sort((a, b) => (b.acknowledgedMs ?? 0) - (a.acknowledgedMs ?? 0));
  const count = (s: "critical" | "warning") => active.filter((a) => severityOf(a.type) === s).length;

  const seen = useRef<Set<string> | null>(null);
  const [assertive, setAssertive] = useState("");
  const [polite, setPolite] = useState("");
  useEffect(() => {
    // Nothing is on screen until the list has loaded, so the first loaded list is not announced (a reload keeps its
    // alerts on screen).
    if (status !== "ready" && seen.current === null) return;
    if (seen.current === null) {
      // Alerts present when the list first loads are on screen already. Only later arrivals are announced.
      seen.current = new Set(active.map((a) => a.id));
      return;
    }
    for (const a of active) {
      if (seen.current.has(a.id)) continue;
      seen.current.add(a.id);
      if (severityOf(a.type) === "critical") setAssertive(alertAnnouncement(a));
      else setPolite(alertAnnouncement(a));
    }
  });

  const panelStatus: PanelStatus = status === "ready" && alerts.length === 0 ? "empty" : status;
  const counts = (
    <span className={styles.counts}>
      <span className={styles.count} data-severity="critical">CRITICAL {count("critical")}</span>
      <span className={styles.count} data-severity="warning">WARNING {count("warning")}</span>
    </span>
  );

  return (
    <div className={styles.area}>
      <Panel panel="alerts" status={panelStatus} offline={offline} lastUpdateMs={lastUpdateMs} actions={counts}>
        {notice ? (
          <p className={styles.notice} data-kind={notice.kind} role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</p>
        ) : null}
        <ul className={styles.list} aria-label="Active alerts">
          {active.map((a) => (
            <AlertRow key={a.id} alert={a} nowMs={nowMs} onAcknowledge={onAcknowledge} onOpen={onOpen} wrapDetail={wrapDetail} />
          ))}
        </ul>
        {acknowledged.length > 0 ? (
          <details className={styles.acknowledged}>
            <summary>ACKNOWLEDGED ({acknowledged.length})</summary>
            <ul className={styles.list} aria-label="Acknowledged alerts">
              {acknowledged.map((a) => <AlertRow key={a.id} alert={a} nowMs={nowMs} wrapDetail={wrapDetail} />)}
            </ul>
          </details>
        ) : null}
      </Panel>
      <div role="alert" className={styles.live}>{assertive}</div>
      <div role="status" className={styles.live}>{polite}</div>
    </div>
  );
}
