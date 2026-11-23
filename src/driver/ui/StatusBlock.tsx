"use client";
// Status block of the one-touch screen, 64 px high (design.md, Main screen). It shows the current load status, the
// route and the time of the last send. For 5 s after a status frame it shows the confirmation line, which names the
// status and the Transport Indicator value (Req 17.3, 45.9, 45.11). A beacon or an ACK sets no confirmation.
// While a transmission is in progress the second line shows its progress. Tapping the idle block opens the route selector.

import { driverLabels, sendingMessage } from "../../copy/terms";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { StatusBadge } from "../../ui/StatusBadge";
import type { DriverViewModel } from "./driver-controller";
import { routeText } from "./RouteSelector";
import styles from "./StatusBlock.module.css";

export interface StatusBlockProps {
  view: DriverViewModel;
  onOpenRoute: () => void;
}

export function StatusBlock({ view, onOpenRoute }: StatusBlockProps) {
  const { confirmation, currentStatus, transport } = view;
  const route = routeText(view.route);
  const progress = transport.inProgress && transport.transport ? sendingMessage(transport.transport) : null;
  const secondLine = progress ?? route;

  if (confirmation) {
    return (
      <div className={styles.block} data-mode="confirmed" aria-live="polite">
        <div className={styles.first}>
          <Icon id="check" size="lg" className={styles["check-icon"]} />
          <span className={styles["status-text"]}>{confirmation.text}</span>
          <Num value={confirmation.sentAtLocal} className={styles.time} />
        </div>
        <p className={styles.second}>{secondLine}</p>
      </div>
    );
  }

  const sentAt = view.lastSentAtLocal;
  const label = [currentStatus ? currentStatus.label : driverLabels.statusNone, secondLine, driverLabels.routeChange]
    .join(". ");
  return (
    <div className={styles.block} data-mode="idle" aria-live="polite">
      <button type="button" className={styles.open} aria-label={label} onClick={onOpenRoute}>
        <span className={styles.first}>
          {currentStatus ? (
            <StatusBadge status={currentStatus.key} label={currentStatus.label} size="lg" className={styles.badge} />
          ) : (
            <span className={styles["status-text"]}>{driverLabels.statusNone}</span>
          )}
          {sentAt ? <Num value={sentAt} className={styles.time} /> : null}
        </span>
        <span className={styles.second}>{secondLine}</span>
      </button>
    </div>
  );
}
