"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  formatLocalDateTime, formatLocalDateTimeSeconds, formatLocalTime, formatMoney,
} from "../../copy/format";
import { ticketDetailLabels as L, ticketDetailStates as S, ticketListLabels as TL } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { PanelState } from "../../ui/PanelState";
import { Dialog } from "../../ui/primitives/Dialog";
import { StatusBadge } from "../../ui/StatusBadge";
import { defaultTicketDetailApi, type TicketDetailApi, type VolumeApi } from "./api";
import { formatWait } from "./billing-model";
import { quantityParts } from "./quantity";
import { TicketDetailFeed, type Loadable, type TicketDetailSource, type TicketDetailState } from "./ticket-detail-feed";
import {
  buildPourRecord, reasonOf, volumeTargetFor, type AuditRow, type PourRecordView, type TicketHistory,
} from "./ticket-detail-model";
import { reasonLabels, type TicketConfigLoad } from "./ticket-config";
import { buildTicketRows, statusDisplay, type TicketListRow } from "./ticket-model";
import { VolumeCorrectionDialog } from "./VolumeCorrectionDialog";
import type { FleetSnapshot } from "../fleet-state";
import styles from "./TicketDetail.module.css";

const NO_LABELS: ReadonlyMap<number, string> = new Map();

const volume = (tenths: number | null): ReactNode => {
  if (tenths === null) return L.noValue;
  const p = quantityParts(tenths, "m³");
  return <Num value={p.value} unit={p.unit} />;
};
const wait = (sec: number | null): ReactNode => (sec === null ? L.noValue : <Num value={formatWait(sec)} />);
const stamp = (ms: number | null): ReactNode => (ms === null ? L.noValue : <Num value={formatLocalDateTimeSeconds(ms)} />);

/** What a section shows when it has no data of its own: one of the designed states, or null to show the data. */
function stateOf<T>(load: Loadable<T>, offline: boolean): "offline" | "error" | "loading" | null {
  if (load.data !== null) return null;
  if (offline) return "offline";
  return load.status === "error" ? "error" : "loading";
}

interface SectionStateProps {
  ticketId: number;
  what: string;
  state: "offline" | "error" | "loading";
  message: string | null;
  onRetry: () => void;
  rows?: number;
}

function SectionState({ ticketId, what, state, message, onRetry, rows = 2 }: SectionStateProps) {
  const text = state === "loading" ? S.loading(ticketId, what)
    : state === "offline" ? S.offline(ticketId, what)
      : S.error(ticketId, what, message ?? "");
  return (
    <PanelState
      panel="tickets"
      state={state}
      message={text}
      placeholderRows={rows}
      placeholderColumns={4}
      action={state === "error" ? <Button className={styles.small} onClick={onRetry}>{L.retry}</Button> : undefined}
    />
  );
}

function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title}>
      <header className={styles["section-head"]}>
        <h3 className={styles["section-title"]}>{title}</h3>
        {actions}
      </header>
      {children}
    </section>
  );
}

function Pair({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.pair}>
      <dt className={styles.term}>{label}</dt>
      <dd className={styles.value}>{children}</dd>
    </div>
  );
}

/** Region that scrolls inside its own frame, so it is a tab stop (WCAG 2.1.1). */
function Scroll({ label, children }: { label: string; children: ReactNode }) {
  return <div className={styles.scroll} role="region" aria-label={label} tabIndex={0}>{children}</div>;
}

function LatestRevision({ row }: { row: TicketListRow }) {
  return (
    <dl className={styles.fields}>
      <Pair label={L.status}>{statusDisplay(row.status)}</Pair>
      <Pair label={L.delivery}><StatusBadge status={row.delivery} /></Pair>
      <Pair label={L.revision}><Num value={row.revision} /></Pair>
      <Pair label={L.callSign}><span className={styles.code}>{row.callSign}</span></Pair>
      <Pair label={L.customer}>{row.customer}</Pair>
      <Pair label={L.jobSite}>{row.jobSite}</Pair>
      <Pair label={L.mix}><span className={styles.code}>{row.mixDesign}</span></Pair>
      <Pair label={L.volume}>{volume(row.volumeTenths)}</Pair>
      <Pair label={L.batchTime}>{row.batchMs === null ? L.noValue : <Num value={formatLocalDateTime(row.batchMs)} />}</Pair>
      <Pair label={L.plant}>{row.batchingPlant ?? L.unassigned}</Pair>
      <Pair label={L.notes}>{row.notes === "" ? L.noReason : row.notes}</Pair>
    </dl>
  );
}

function PourRecord({ pour }: { pour: PourRecordView }) {
  return (
    <dl className={styles.fields}>
      <Pair label={TL.ordered}>{volume(pour.orderedTenths)}</Pair>
      <Pair label={L.poured}>{volume(pour.pouredTenths)}</Pair>
      <Pair label={L.returned}>{volume(pour.returnedTenths)}</Pair>
      <Pair label={TL.returnReason}>{pour.reason ?? L.noReason}</Pair>
      <Pair label={L.signee}>{pour.signee ?? L.noValue}</Pair>
      <Pair label={L.arrived}>{stamp(pour.arrivedMs)}</Pair>
      <Pair label={L.pourStarted}>{stamp(pour.pourStartedMs)}</Pair>
      <Pair label={L.pourComplete}>{stamp(pour.pourCompleteMs)}</Pair>
      <Pair label={L.returnedAt}>{stamp(pour.returnedMs)}</Pair>
      <Pair label={TL.onSiteWait}>{wait(pour.onSiteWaitSec)}</Pair>
      <Pair label={TL.pourDuration}>{wait(pour.pourDurationSec)}</Pair>
      <Pair label={TL.siteDemurrage}>
        {pour.siteDemurrageCents === null ? L.noReason : <Num value={formatMoney(pour.siteDemurrageCents)} />}
      </Pair>
    </dl>
  );
}

/** A name in a table cell: one line cut with an ellipsis, the whole text in the title, so the row keeps its 28 px (Req 46.4). */
function Clip({ text }: { text: string }) {
  return <span className={styles.clip} title={text}>{text}</span>;
}

function RevisionTable({ history }: { history: TicketHistory }) {
  return (
    <Scroll label={L.historyTable}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{L.revision}</th>
            <th scope="col">{L.action}</th>
            <th scope="col">{L.stored}</th>
            <th scope="col">{L.customer}</th>
            <th scope="col">{L.jobSite}</th>
            <th scope="col">{L.mix}</th>
            <th scope="col" data-kind="number">{L.volume}</th>
            <th scope="col">{L.batchTime}</th>
          </tr>
        </thead>
        <tbody>
          {history.revisions.map((r) => (
            <tr key={r.revision}>
              <td data-kind="number"><Num value={r.revision} /></td>
              <td className={styles.code}>{r.action}</td>
              <td>{r.storedMs === null ? L.noValue : <Num value={formatLocalDateTimeSeconds(r.storedMs)} />}</td>
              <td><Clip text={r.customer} /></td>
              <td><Clip text={r.jobSite} /></td>
              <td className={styles.code}>{r.mixDesign}</td>
              <td data-kind="number">{volume(r.volumeTenths)}</td>
              <td>{r.batchMs === null ? L.noValue : <Num value={formatLocalDateTime(r.batchMs)} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

function AttemptTable({ history }: { history: TicketHistory }) {
  return (
    <Scroll label={L.attemptsTable}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{L.revision}</th>
            <th scope="col">{L.attempt}</th>
            <th scope="col">{L.transport}</th>
            <th scope="col">{L.started}</th>
            <th scope="col">{L.ended}</th>
            <th scope="col">{L.result}</th>
          </tr>
        </thead>
        <tbody>
          {history.attempts.map((a) => (
            <tr key={`${a.revision}-${a.attemptNo}`}>
              <td data-kind="number"><Num value={a.revision} /></td>
              <td data-kind="number"><Num value={a.attemptNo} /></td>
              <td className={styles.code}>{a.transport}</td>
              <td>{a.startedMs === null ? L.noValue : <Num value={formatLocalDateTimeSeconds(a.startedMs)} />}</td>
              <td>{a.endedMs === null ? L.noValue : <Num value={formatLocalTime(a.endedMs)} />}</td>
              <td className={styles.code}>{a.result.replace(/_/g, " ")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}

/** Rows of the audit table shown before it scrolls inside its own frame. */
const AUDIT_ROWS_SHOWN = 4;

function buildAuditColumns(labels: ReadonlyMap<number, string>): readonly DataTableColumn<AuditRow>[] {
  const reason = (code: number | null) => (code === null ? L.notSet : reasonOf(code, labels) ?? L.noReason);
  // Not sortable: the entries stay in ascending time order (Req 38.8).
  return [
    {
      id: "at", header: L.auditAt, kind: "time", sortable: false, weight: 17, value: (r) => r.atMs,
      render: (r) => (r.atMs === null ? L.noValue : formatLocalDateTimeSeconds(r.atMs)),
    },
    {
      id: "by", header: L.auditBy, kind: "text", sortable: false, weight: 19, value: (r) => `${r.actor} ${r.actorKind}`,
      render: (r) => <span title={`${r.actor} (${r.actorKind})`}>{r.actor} ({r.actorKind})</span>,
    },
    { id: "pouredBefore", header: L.pouredBefore, kind: "number", sortable: false, weight: 13, value: (r) => r.oldPouredTenths, render: (r) => (r.oldPouredTenths === null ? L.notSet : volume(r.oldPouredTenths)) },
    { id: "pouredAfter", header: L.pouredAfter, kind: "number", sortable: false, weight: 13, value: (r) => r.newPouredTenths, render: (r) => volume(r.newPouredTenths) },
    { id: "returnedBefore", header: L.returnedBefore, kind: "number", sortable: false, weight: 14, value: (r) => r.oldReturnedTenths, render: (r) => (r.oldReturnedTenths === null ? L.notSet : volume(r.oldReturnedTenths)) },
    { id: "returnedAfter", header: L.returnedAfter, kind: "number", sortable: false, weight: 13, value: (r) => r.newReturnedTenths, render: (r) => volume(r.newReturnedTenths) },
    { id: "reasonBefore", header: L.reasonBefore, kind: "text", sortable: false, weight: 13, value: (r) => reason(r.oldReasonCode), render: (r) => reason(r.oldReasonCode) },
    { id: "reasonAfter", header: L.reasonAfter, kind: "text", sortable: false, weight: 13, value: (r) => reason(r.newReasonCode), render: (r) => reason(r.newReasonCode) },
  ];
}

function AuditTable({ rows, labels }: { rows: readonly AuditRow[]; labels: ReadonlyMap<number, string> }) {
  const columns = useMemo(() => buildAuditColumns(labels), [labels]);
  const shown = Math.min(Math.max(rows.length, 1), AUDIT_ROWS_SHOWN);
  // The table fills its box, so the box is as tall as its rows. Inline style is not allowed, so the count is a custom property.
  const box = useCallback((el: HTMLDivElement | null) => el?.style.setProperty("--rows", String(shown)), [shown]);
  return (
    <div className={styles.audit} ref={box}>
      <DataTable label={L.auditTable} columns={columns} rows={rows} getRowId={(r) => String(r.id)} initialVisibleRows={AUDIT_ROWS_SHOWN} />
    </div>
  );
}

export interface TicketDetailViewProps {
  state: TicketDetailState;
  /** Return Reason labels by code. */
  labels?: ReadonlyMap<number, string>;
  /** Called by CORRECT VOLUMES. Omit to hide the control. */
  onCorrect?: (opener: HTMLElement | null) => void;
  onRetry: () => void;
}

/** The ticket of the detail: the live snapshot row, or the latest revision the server returned. */
export function detailRow(state: TicketDetailState, labels: ReadonlyMap<number, string> = NO_LABELS): TicketListRow | null {
  const wire = state.ticket ?? state.history.data?.latest ?? null;
  return wire ? buildTicketRows([wire], state.pour ? [state.pour] : [], [], labels)[0] ?? null : null;
}

/**
 * Body of the ticket detail: the latest revision, the revision history, the delivery attempts, the Pour Record and the
 * Volume Audit Entries in ascending time order (Req 38.8, 39.1). Every section has its own `loading`, `error`, `offline`
 * and `empty` state through `PanelState` (Req 46.9, 46.11).
 */
export function TicketDetailView({ state, labels = NO_LABELS, onCorrect, onRetry }: TicketDetailViewProps) {
  const { ticketId, history, audit, offline } = state;
  const row = detailRow(state, labels);

  if (!row) {
    const missing = history.httpStatus === 404;
    const s = missing ? "empty" : stateOf(history, offline) ?? "error";
    if (s === "empty") return <PanelState panel="tickets" state="empty" message={S.missing(ticketId)} />;
    return <SectionState ticketId={ticketId} what={S.sections.ticket} state={s} message={history.message} onRetry={onRetry} rows={6} />;
  }

  const pour = buildPourRecord(state.pour, row.volumeTenths, state.siteDemurrageCents, labels);
  const historyState = stateOf(history, offline);
  const auditState = stateOf(audit, offline);
  const correct = pour && onCorrect ? (
    <Button className={styles.small} onClick={(e) => onCorrect(e.currentTarget)}>{L.correct}</Button>
  ) : null;

  return (
    <div className={styles.body}>
      {/* A polite region that is always present, so the offline line is announced when the connection drops while this
          dialog is open. The console's own announcement is hidden from the reader behind the modal dialog, so before this
          NVDA said nothing (UI-49.1, Req 46.11, 49). `display: contents` keeps the flex layout of the body unchanged. */}
      <div role="status" className={styles.connection} data-part="detail-connection">
        {offline ? <PanelState panel="tickets" state="offline" message={L.offlineLine(ticketId, state.lastUpdateMs === null ? null : formatLocalTime(state.lastUpdateMs))} /> : null}
      </div>
      <div className={styles.columns}>
        <div className={styles.column}>
          <Section title={L.latest}><LatestRevision row={row} /></Section>
          <Section
            title={L.pour}
            actions={pour ? (
              <span className={styles["head-actions"]}>
                {/* Text and an icon, so the indicator does not rely on colour (Req 39.4, 44.1). */}
                {pour.corrected ? <span className={styles.corrected}><Icon id="pencil" size="sm" />{TL.corrected}</span> : null}
                {correct}
              </span>
            ) : undefined}
          >
            {pour ? <PourRecord pour={pour} /> : <PanelState panel="tickets" state="empty" message={S.noPour(ticketId)} />}
          </Section>
        </div>
        <div className={styles.column}>
          <Section title={L.history}>
            {historyState ? (
              <SectionState ticketId={ticketId} what={S.sections.history} state={historyState} message={history.message} onRetry={onRetry} />
            ) : <RevisionTable history={history.data!} />}
          </Section>
          <Section title={L.attempts}>
            {historyState ? (
              <SectionState ticketId={ticketId} what={S.sections.attempts} state={historyState} message={history.message} onRetry={onRetry} />
            ) : history.data!.attempts.length === 0 ? (
              <PanelState panel="tickets" state="empty" message={S.noAttempts(ticketId)} />
            ) : <AttemptTable history={history.data!} />}
          </Section>
        </div>
      </div>
      <Section title={L.audit}>
        {auditState ? (
          <SectionState ticketId={ticketId} what={S.sections.audit} state={auditState} message={audit.message} onRetry={onRetry} />
        ) : audit.data!.length === 0 ? (
          <PanelState panel="tickets" state="empty" message={S.noAudit(ticketId)} />
        ) : <AuditTable rows={audit.data!} labels={labels} />}
      </Section>
    </div>
  );
}

export interface TicketDetailProps {
  /** The ticket to show. The dialog is open while this is set. */
  ticketId: number | null;
  /** The sync client, or any source of the sync snapshot. */
  source: TicketDetailSource;
  /** Ticket config for the Return Reason labels. */
  config: TicketConfigLoad;
  api?: TicketDetailApi;
  volumeApi?: VolumeApi;
  /** Time source of the feed. Tests pass a fake clock. */
  now?: () => number;
  onClose: () => void;
  /** The row link that opened the detail. Focus returns to it on close (Req 49.2). */
  returnFocusTo?: { current: HTMLElement | null };
}

function useFeed(ticketId: number | null, source: TicketDetailSource, api: TicketDetailApi, now: () => number) {
  const feed = useMemo(() => (ticketId === null ? null : new TicketDetailFeed(ticketId, source, api, now)), [ticketId, source, api, now]);
  useEffect(() => {
    feed?.start();
    return () => feed?.dispose();
  }, [feed]);
  const state = useSyncExternalStore(
    feed ? feed.subscribe : noopSubscribe, feed ? feed.getState : nullState, nullState,
  );
  return { feed, state };
}

const noopSubscribe = () => () => {};
const nullState = (): null => null;

/**
 * Ticket detail dialog (task 20.8; Req 38.8, 39.1, 39.4, 39.5). Hosts the `VolumeCorrectionDialog` for a ticket that has a
 * Pour Record. Radix Dialog traps focus while it is open and returns it to `returnFocusTo`, the row link.
 */
export function TicketDetail({ ticketId, source, config, api: apiProp, volumeApi, now, onClose, returnFocusTo }: TicketDetailProps) {
  const api = useMemo(() => apiProp ?? defaultTicketDetailApi(), [apiProp]);
  const clock = useMemo(() => now ?? Date.now, [now]);
  const { feed, state } = useFeed(ticketId, source, api, clock);
  const labels = useMemo(() => reasonLabels(config.status === "ready" ? config.config : null), [config]);
  const [correcting, setCorrecting] = useState(false);
  const correctFocus = useRef<HTMLElement | null>(null);

  // A new ticket starts without a correction dialog.
  useEffect(() => { setCorrecting(false); }, [ticketId]);

  const row = state ? detailRow(state, labels) : null;
  const description = row
    ? `Ticket ${row.ticketId} for ${row.customer} at ${row.jobSite}, call sign ${row.callSign}.`
    : ticketId === null ? undefined : `Revision history, delivery attempts and Pour Record of ticket ${ticketId}.`;
  const snapshot: FleetSnapshot | null = ticketId === null ? null : source.getSnapshot();

  return (
    <>
      <Dialog
        open={ticketId !== null}
        onOpenChange={(open) => { if (!open) onClose(); }}
        title={ticketId === null ? L.title(0) : L.title(ticketId)}
        description={description}
        returnFocusTo={returnFocusTo}
        size="wide"
      >
        {state && feed ? (
          <TicketDetailView
            state={state}
            labels={labels}
            onRetry={() => feed.reload()}
            onCorrect={(opener) => { correctFocus.current = opener; setCorrecting(true); }}
          />
        ) : null}
      </Dialog>
      <VolumeCorrectionDialog
        target={correcting && ticketId !== null ? volumeTargetFor(ticketId, row?.callSign ?? null) : null}
        tickets={snapshot?.tickets ?? []}
        pours={snapshot?.pours ?? []}
        api={volumeApi}
        onApplied={() => { setCorrecting(false); feed?.reload(); }}
        onClose={() => setCorrecting(false)}
        returnFocusTo={correctFocus}
      />
    </>
  );
}
