import { formatLocalTime } from "../../copy/format";
import { alertRowLabels } from "../../copy/terms";
import { Button } from "../Button";
import { Code } from "../Code";
import { SeverityBadge } from "../SeverityBadge";
import {
  alertTypeLabel, formatAlertAge, hasOpenAction, SEVERITY_WORD, severityOf, type AlertItem,
} from "./severity";
import styles from "./AlertRow.module.css";

export interface AlertRowProps {
  alert: AlertItem;
  nowMs: number;
  onAcknowledge?: (id: string) => void;
  onOpen?: (id: string) => void;
  /** Shows the whole detail on a second line instead of one clipped line. */
  wrapDetail?: boolean;
  /** Keyboard row of the Alert Area: `0` for the row in the tab order, `-1` for the other rows (roving tabindex). */
  tabIndex?: 0 | -1;
  /** The row `A` acknowledges. It gets `data-selected`. */
  selected?: boolean;
  /** Called when the row or a control in it takes focus. */
  onSelect?: (id: string) => void;
}

/** One alert: severity badge, age, type, subject, one line of detail, `ACK` and `OPEN` (Req 46.6). */
export function AlertRow({ alert, nowMs, onAcknowledge, onOpen, wrapDetail = false, tabIndex, selected, onSelect }: AlertRowProps) {
  const acknowledged = alert.status === "ACKNOWLEDGED";
  const typeLabel = alertTypeLabel(alert.type);
  const severity = severityOf(alert.type);
  const age = acknowledged && alert.acknowledgedMs != null
    ? alertRowLabels.ageAcknowledged(formatLocalTime(alert.acknowledgedMs))
    : formatAlertAge(alert.createdMs, nowMs);
  return (
    // A list item with a name that summarises the alert, so the focused row is not read as an unnamed item (Req 49.1).
    <li
      className={styles.row}
      aria-label={alertRowLabels.row(SEVERITY_WORD[severity], age, typeLabel, alert.subject, alert.detail)}
      data-severity={severityOf(alert.type)}
      data-status={alert.status}
      data-alert-id={alert.id}
      data-wrap={wrapDetail || undefined}
      data-selected={selected || undefined}
      tabIndex={tabIndex}
      onFocus={onSelect ? () => onSelect(alert.id) : undefined}
    >
      <SeverityBadge severity={severityOf(alert.type)} />
      <span className={styles.age}>
        {acknowledged && alert.acknowledgedMs != null
          ? `ACK ${formatLocalTime(alert.acknowledgedMs)}`
          : formatAlertAge(alert.createdMs, nowMs)}
      </span>
      <span className={styles.type}>{alertTypeLabel(alert.type)}</span>
      <Code className={styles.subject}>{alert.subject}</Code>
      <span className={styles.detail} title={wrapDetail ? undefined : alert.detail}>{alert.detail}</span>
      <span className={styles.actions}>
        {hasOpenAction(alert.type) ? (
          <Button className={styles.action} data-action="open" aria-label={alertRowLabels.open(typeLabel, alert.subject)} onClick={() => onOpen?.(alert.id)}>OPEN</Button>
        ) : null}
        {acknowledged ? null : (
          <Button className={styles.action} data-action="acknowledge" aria-label={alertRowLabels.acknowledge(typeLabel, alert.subject)} onClick={() => onAcknowledge?.(alert.id)}>ACK</Button>
        )}
      </span>
    </li>
  );
}
