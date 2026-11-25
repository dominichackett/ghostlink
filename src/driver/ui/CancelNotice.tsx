"use client";
// Cancellation notice (task 18.3; Req 33.17, 33.18, 33.21, 45.1, 45.2, 45.8, 49.3, 49.7). Opens when a cancellation
// revision of the Active Ticket arrives. It names the customer and the job site and closes with one tap on Dismiss. The
// Active Ticket is already cleared and Directions use the route destination again (Req 15.15, 33.17). The status dock keeps
// four status buttons available.

import { cancelNoticeLabels, cancelNoticeMessage } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { DriverScreenProps } from "./screen-router";
import { StatusDock } from "./StatusDock";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./CancelNotice.module.css";

export function CancelNotice({ controller, view, onClose, onTapStatus, notice }: DriverScreenProps) {
  const guard = useGhostTapGuard();
  const cancelled = view.cancelNotice;

  // One tap: the notice is cleared and the screen returns to Main (Req 33.18).
  const dismiss = () => {
    controller.dismissCancelNotice();
    onClose();
  };

  return (
    <main className={styles.screen} data-screen="CancelNotice" {...guard}>
      <h1 tabIndex={-1} className={styles.title} data-severity="warning">
        <Icon id="severity-warning" size="lg" className={styles.icon} />
        <span>{cancelNoticeLabels.title}</span>
      </h1>

      {cancelled ? (
        <p className={styles.message} role="alert" data-part="message">
          {cancelNoticeMessage(cancelled.ticketId, cancelled.customer, cancelled.jobSite)}
        </p>
      ) : null}

      <Button variant="primary" className={styles.dismiss} onClick={dismiss}>
        {cancelNoticeLabels.dismiss}
      </Button>

      <StatusDock controller={controller} view={view} onTapStatus={onTapStatus} notice={notice} className={styles.dock} />
    </main>
  );
}
