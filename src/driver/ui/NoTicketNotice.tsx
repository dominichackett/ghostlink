"use client";
// No-ticket notice of the Pour Complete Screen (task 18.5; Req 35.15, 45.1, 45.2, 45.8, 49.3, 49.7). Opens on
// POUR_COMPLETE when there is neither an Active Ticket nor a stored entry. Confirm sends the frame with Ticket ID 0,
// revision 0, 0.0 m³ poured, 0.0 m³ returned and reason NONE, and cancel sends nothing.

import { useId, useState } from "react";
import { noTicketMessage, pourLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { DriverScreenProps } from "./screen-router";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./NoTicketNotice.module.css";

export function NoTicketNotice({ controller, onClose }: DriverScreenProps) {
  const guard = useGhostTapGuard();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const noticeId = useId();

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const result = await controller.confirmNoTicketPour();
    setBusy(false);
    if (result.kind === "sent") onClose();
    else if (result.kind === "failed") setFailed(result.message);
  };

  return (
    <main className={styles.screen} data-screen="NoTicketNotice" {...guard}>
      <h1 tabIndex={-1} className={styles.title}>{pourLabels.title}</h1>

      <p id={noticeId} className={styles.message} role="status" data-part="message">
        <Icon id="severity-info" size="lg" className={styles.icon} />
        <span>{noTicketMessage()}</span>
      </p>

      {failed ? (
        <p className={styles.error} role="alert">
          <Icon id="severity-critical" size="sm" />
          <span>{failed}</span>
        </p>
      ) : null}

      <Button variant="primary" className={styles.confirm} disabled={busy} aria-describedby={noticeId} onClick={() => void confirm()}>
        {busy ? pourLabels.confirming : pourLabels.confirm}
      </Button>
      <Button className={styles.cancel} disabled={busy} onClick={onClose}>
        {pourLabels.cancel}
      </Button>
    </main>
  );
}
