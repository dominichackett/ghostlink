"use client";
// Ticket View (task 18.3; Req 33.15, 33.16, 33.21, 45.1, 45.2, 45.8, 48.4, 49.3, 49.7). Shows the Active Ticket only:
// customer, job site, mix design, volume in m³, batch time in local time and notes, all in text of 24 px (`--text-2xl`).
// It has no input control. The Last Poured Ticket is not shown here (it is only the reference of RETURNED_TO_PLANT).
// The Directions button opens the Directions Screen, which never opens by itself (Req 15.2). The status dock keeps four
// status buttons one tap away. Portrait stacks header, details, Directions and dock; landscape puts the details on the
// left and Directions and the dock on the right.

import { formatBatchTime, formatCode, formatQuantity } from "../../copy/format";
import { driverLabels, ticketViewEmptyMessage, ticketViewLabels, terms } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Code } from "../../ui/Code";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import type { DriverScreenProps } from "./screen-router";
import { StatusDock } from "./StatusDock";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./TicketView.module.css";

export function TicketView({ controller, view, onClose, onTapStatus, notice, onOpenScreen }: DriverScreenProps) {
  const guard = useGhostTapGuard();
  const t = view.activeTicket;

  return (
    <main className={styles.screen} data-screen="TicketView" {...guard}>
      <header className={styles.header}>
        <h1 tabIndex={-1} className={styles.title}>
          {ticketViewLabels.title}
          {t ? (
            <>
              {" "}
              <Num value={String(t.ticketId)} /> <span className={styles.rev}>r{t.revision}</span>
            </>
          ) : null}
        </h1>
        <Button className={styles.close} onClick={onClose}>
          {ticketViewLabels.close}
        </Button>
      </header>

      {t ? (
        <section
          className={styles.details}
          data-part="details"
          role="region"
          aria-label={`Active ${terms.ticket}`}
          // The details scroll inside their own region when a long note does not fit; the page never scrolls.
          tabIndex={0}
        >
          <dl className={styles.list}>
            <div className={styles.stack}>
              <dt className={styles.label}>{ticketViewLabels.customer}</dt>
              <dd className={styles.value} data-field="customer">{formatCode(t.customer)}</dd>
            </div>
            <div className={styles.stack}>
              <dt className={styles.label}>{ticketViewLabels.jobSite}</dt>
              <dd className={styles.value} data-field="job-site">{formatCode(t.jobSite)}</dd>
            </div>
            <div className={styles.row}>
              <dt className={styles.label}>{ticketViewLabels.mixDesign}</dt>
              <dd className={styles.value} data-field="mix-design"><Code>{t.mixDesign}</Code></dd>
            </div>
            <div className={styles.row}>
              <dt className={styles.label}>{ticketViewLabels.volume}</dt>
              <dd className={styles.value} data-field="volume"><Num value={formatQuantity(t.volumeTenths, "m³")} /></dd>
            </div>
            <div className={styles.row}>
              <dt className={styles.label}>{ticketViewLabels.batchTime}</dt>
              <dd className={styles.value} data-field="batch-time"><Num value={formatBatchTime(t.batchTime)} /></dd>
            </div>
            <div className={styles.stack}>
              <dt className={styles.label}>{ticketViewLabels.notes}</dt>
              <dd className={styles.notes} data-field="notes" data-empty={t.notes.trim() === "" ? "true" : undefined}>
                {t.notes.trim() === "" ? ticketViewLabels.notesNone : t.notes}
              </dd>
            </div>
          </dl>
        </section>
      ) : (
        <p className={styles.empty} role="status" data-part="details">{ticketViewEmptyMessage()}</p>
      )}

      {t && onOpenScreen ? (
        <Button variant="primary" className={styles.directions} onClick={() => onOpenScreen("directions")}>
          <Icon id="navigation" size="md" />
          <span>{driverLabels.directions}</span>
        </Button>
      ) : null}

      <StatusDock controller={controller} view={view} onTapStatus={onTapStatus} notice={notice} className={styles.dock} />
    </main>
  );
}
