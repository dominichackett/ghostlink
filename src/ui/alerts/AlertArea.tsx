import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { gridKey } from "../grid-keys";
import { Panel, type PanelStatus } from "../Panel";
import { AlertRow } from "./AlertRow";
import { newAnnouncements, orderAlerts, severityOf, type AlertItem } from "./severity";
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

interface Announcement {
  /** Changes with every message, so React replaces the element even when the text is the same. */
  seq: number;
  text: string;
}
const NONE: Announcement = { seq: 0, text: "" };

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
  const [assertive, setAssertive] = useState<Announcement>(NONE);
  const [polite, setPolite] = useState<Announcement>(NONE);
  useEffect(() => {
    // Nothing is on screen until the list has loaded, so the first loaded list is not announced (a reload keeps its
    // alerts on screen).
    if (status !== "ready" && seen.current === null) return;
    if (seen.current === null) {
      // Alerts present when the list first loads are on screen already. Only later arrivals are announced.
      seen.current = new Set(active.map((a) => a.id));
      return;
    }
    // Alerts that arrive in one render are joined into one message for their level, so none is lost.
    const { critical, other } = newAnnouncements(active, seen.current);
    if (critical.length > 0) setAssertive((prev) => ({ seq: prev.seq + 1, text: critical.join(" ") }));
    if (other.length > 0) setPolite((prev) => ({ seq: prev.seq + 1, text: other.join(" ") }));
  });

  // Keyboard rows (Req 46.8, 49.2): the row last focused or clicked is selected, and the top alert when none is.
  // `A` acknowledges the selected row. Arrows, Home and End move between active rows, Enter presses OPEN.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const focusedId = useRef<string | null>(null);
  const current = active.find((a) => a.id === selectedId) ?? active[0];
  const rowFocused = (id: string) => { focusedId.current = id; setSelectedId(id); };

  // An acknowledged row leaves the list. Focus that was on it moves to the next active row, never to the page.
  const activeKey = active.map((a) => a.id).join(",");
  useEffect(() => {
    const lost = focusedId.current;
    if (!lost || active.some((a) => a.id === lost)) return;
    focusedId.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    listRef.current?.querySelector<HTMLElement>('li[data-alert-id][tabindex="0"]')?.focus();
  }, [activeKey]);

  const onListKeyDown = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('li[data-alert-id][data-status="ACTIVE"]'));
    const here = rows.findIndex((r) => r.contains(e.target as Node));
    if (here < 0) return;
    const result = gridKey(e.key, here, rows.length);
    if (!result) return;
    if (result.kind === "activate") {
      // Enter on the row itself presses OPEN. On a button inside the row it keeps its own meaning.
      if (e.target !== rows[here]) return;
      const open = rows[here]!.querySelector<HTMLButtonElement>('button[data-action="open"]');
      if (!open) return;
      open.click();
    } else {
      rows[result.index]?.focus();
    }
    e.preventDefault();
  };

  const panelStatus: PanelStatus = status === "ready" && alerts.length === 0 ? "empty" : status;
  const counts = (
    <span className={styles.counts}>
      <span className={styles.count} data-severity="critical">CRITICAL {count("critical")}</span>
      <span className={styles.count} data-severity="warning">WARNING {count("warning")}</span>
    </span>
  );

  return (
    <div className={styles.area}>
      <Panel panel="alerts" status={panelStatus} offline={offline} lastUpdateMs={lastUpdateMs}>
        {counts}
        {notice ? (
          <p className={styles.notice} data-kind={notice.kind} role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</p>
        ) : null}
        <ul className={styles.list} aria-label="Active alerts" ref={listRef} onKeyDown={onListKeyDown}>
          {active.map((a) => (
            <AlertRow
              key={a.id}
              alert={a}
              nowMs={nowMs}
              onAcknowledge={onAcknowledge}
              onOpen={onOpen}
              wrapDetail={wrapDetail}
              tabIndex={a.id === current?.id ? 0 : -1}
              selected={a.id === current?.id}
              onSelect={rowFocused}
            />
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
      {/* Each message is a new element (keyed by `seq`), so a text identical to the last one is announced again. Only the
          added element is read (`aria-atomic="false"`), so earlier messages are not repeated. */}
      <div role="alert" aria-atomic="false" className={styles.live}>
        {assertive.text ? <span key={assertive.seq}>{assertive.text}</span> : null}
      </div>
      <div role="status" aria-atomic="false" className={styles.live}>
        {polite.text ? <span key={polite.seq}>{polite.text}</span> : null}
      </div>
    </div>
  );
}
