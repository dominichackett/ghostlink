"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatLocalDateTime, formatLocalTime, formatMoney } from "../../copy/format";
import { ticketActionFailed, ticketDetailLabels as TD, ticketListLabels as L, ticketUndeliveredLine } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { Panel } from "../../ui/Panel";
import { Dialog } from "../../ui/primitives/Dialog";
import { Menu, type MenuItemSpec } from "../../ui/primitives/Menu";
import { StatusBadge } from "../../ui/StatusBadge";
import type { PanelSlotProps } from "../console/slots";
import { defaultTicketApi, type ApiResult, type TicketApi, type TicketDetailApi, type VolumeApi } from "./api";
import { formatWait } from "./billing-model";
import { panelStatusFor } from "./panel-view";
import { quantityParts } from "./quantity";
import { isNewTicketShortcut, onOpenTicketForm } from "./ticket-form-command";
import { reasonLabels, type TicketConfigLoad } from "./ticket-config";
import {
  buildTicketRows, sortByBatchTimeDesc, statusDisplay, undeliveredRows, type TicketListRow, type TicketRowAction,
} from "./ticket-model";
import { TicketDetail } from "./TicketDetail";
import { TicketForm } from "./TicketForm";
import { useTicketConfig } from "./use-ticket-config";
import styles from "./TicketList.module.css";

export interface TicketListProps extends PanelSlotProps {
  /** REST calls. Tests pass a fake. */
  api?: TicketApi;
  /** Ticket config. Without it the panel reads `GET /api/config`. */
  config?: TicketConfigLoad;
  /** Read routes of the ticket detail. Tests pass a fake. */
  detailApi?: TicketDetailApi;
  /** Volume correction route of the detail. Tests pass a fake. */
  volumeApi?: VolumeApi;
  /** Time source of the detail. Tests pass a fake clock. */
  now?: () => number;
}

const volume = (tenths: number | null) => {
  if (tenths === null) return null;
  const p = quantityParts(tenths, "m³");
  return <Num value={p.value} unit={p.unit} />;
};

const wait = (seconds: number | null) => (seconds === null ? null : <Num value={formatWait(seconds)} />);

/**
 * Columns, most important first. The table is wider than the panel, so it scrolls sideways inside its own frame and
 * the first columns (ticket, call sign, status, delivery and the actions) stay in view without scrolling.
 */
function buildColumns(
  busyId: number | null, onAction: (row: TicketListRow, action: TicketRowAction, opener: HTMLElement | null) => void,
  onOpen: (row: TicketListRow, opener: HTMLElement) => void,
): readonly DataTableColumn<TicketListRow>[] {
  return [
    {
      id: "ticket", header: L.ticket, kind: "code", weight: 0.9,
      // Zero-padded so the text sort orders Ticket IDs as numbers.
      value: (r) => String(r.ticketId).padStart(10, "0"),
      // The Ticket ID opens the ticket detail (task 20.8). The visible text is part of the accessible name.
      render: (r) => (
        <Button className={styles["ticket-link"]} aria-label={TD.open(r.ticketId)} onClick={(e) => onOpen(r, e.currentTarget)}>
          {String(r.ticketId)}
        </Button>
      ),
    },
    { id: "callSign", header: L.callSign, kind: "code", value: (r) => r.callSign, weight: 0.9 },
    { id: "status", header: L.status, kind: "code", value: (r) => statusDisplay(r.status), weight: 1.4 },
    {
      id: "delivery", header: L.delivery, kind: "text", value: (r) => r.delivery, weight: 1.3,
      render: (r) => <StatusBadge status={r.delivery} />,
    },
    {
      id: "actions", header: L.actions, kind: "text", value: () => "", sortable: false, weight: 2.0,
      render: (r) => <RowActions row={r} busy={busyId === r.ticketId} onAction={onAction} />,
    },
    {
      id: "volume", header: L.volume, kind: "number", value: (r) => r.volumeTenths, weight: 0.9,
      render: (r) => volume(r.volumeTenths),
    },
    {
      id: "batch", header: L.batchTime, kind: "time", value: (r) => r.batchMs, weight: 1.6,
      render: (r) => (r.batchMs === null ? "" : formatLocalDateTime(r.batchMs)),
    },
    { id: "customer", header: L.customer, kind: "text", value: (r) => r.customer, weight: 2.2, render: (r) => <span title={r.customer}>{r.customer}</span> },
    { id: "jobSite", header: L.jobSite, kind: "text", value: (r) => r.jobSite, weight: 2.2, render: (r) => <span title={r.jobSite}>{r.jobSite}</span> },
    { id: "mix", header: L.mix, kind: "code", value: (r) => r.mixDesign, weight: 0.8 },
    { id: "revision", header: L.revision, kind: "number", value: (r) => r.revision, weight: 0.5 },
    { id: "attempts", header: L.attempts, kind: "number", value: (r) => r.attempts, weight: 0.8 },
    {
      id: "lastAttempt", header: L.lastAttempt, kind: "time", value: (r) => r.lastAttempt?.atMs ?? null, weight: 1.7,
      render: (r) => (r.lastAttempt
        ? `${r.lastAttempt.transport} ${r.lastAttempt.atMs === null ? "" : formatLocalTime(r.lastAttempt.atMs)}`.trim()
        : ""),
    },
    { id: "ordered", header: L.ordered, kind: "number", value: (r) => r.pour?.orderedTenths, weight: 0.9, render: (r) => (r.pour ? volume(r.pour.orderedTenths) : null) },
    { id: "poured", header: L.poured, kind: "number", value: (r) => r.pour?.pouredTenths, weight: 0.9, render: (r) => volume(r.pour?.pouredTenths ?? null) },
    { id: "returned", header: L.returned, kind: "number", value: (r) => r.pour?.returnedTenths, weight: 1, render: (r) => volume(r.pour?.returnedTenths ?? null) },
    { id: "reason", header: L.returnReason, kind: "text", value: (r) => r.pour?.reason, weight: 1.8, render: (r) => (r.pour?.reason ? <span title={r.pour.reason}>{r.pour.reason}</span> : null) },
    { id: "onSiteWait", header: L.onSiteWait, kind: "number", value: (r) => r.pour?.onSiteWaitSec, weight: 1.2, render: (r) => wait(r.pour?.onSiteWaitSec ?? null) },
    { id: "pourDuration", header: L.pourDuration, kind: "number", value: (r) => r.pour?.pourDurationSec, weight: 1.1, render: (r) => wait(r.pour?.pourDurationSec ?? null) },
    {
      id: "siteDemurrage", header: L.siteDemurrage, kind: "number", value: (r) => r.siteDemurrageCents, weight: 1.4,
      render: (r) => (r.siteDemurrageCents === null ? null : <Num value={formatMoney(r.siteDemurrageCents)} />),
    },
    {
      id: "corrected", header: L.corrected, kind: "text", value: (r) => (r.pour?.corrected ? L.corrected : ""), weight: 1.2,
      // Text and an icon, so the indicator does not rely on colour (Req 39.4, 44.1).
      render: (r) => (r.pour?.corrected ? <span className={styles.corrected}><Icon id="pencil" size="sm" />{L.corrected}</span> : null),
    },
  ];
}

function RowActions({ row, busy, onAction }: {
  row: TicketListRow;
  busy: boolean;
  onAction: (row: TicketListRow, action: TicketRowAction, opener: HTMLElement | null) => void;
}) {
  const items: MenuItemSpec[] = [];
  const add = (action: TicketRowAction, label: string) => {
    if (row.actions.includes(action)) items.push({ id: action, label, onSelect: () => onAction(row, action, null) });
  };
  add("edit", L.edit);
  add("arrived", L.arrived);
  add("complete", L.complete);
  add("cancel", L.cancel);
  return (
    <span className={styles["row-actions"]}>
      {row.actions.includes("resend") ? (
        <Button
          className={styles["row-button"]}
          aria-label={L.resendFor(row.ticketId)}
          disabled={busy}
          onClick={(e) => onAction(row, "resend", e.currentTarget)}
        >
          {L.resend}
        </Button>
      ) : null}
      {items.length > 0 ? (
        <Menu
          align="end"
          items={items}
          trigger={<Button className={styles["row-button"]} aria-label={L.actionsFor(row.ticketId)} disabled={busy}>{busy ? L.working : L.actions}</Button>}
        />
      ) : null}
    </span>
  );
}

type FormState = { open: false } | { open: true; editing: TicketListRow | null; openedMs: number };

/**
 * `tickets` panel: the ticket list with its Pour Record columns, the `UNDELIVERED` alert with resend, and the legal
 * status actions, edit and cancel of each row (Req 31.7-31.14, 36.15, 39.4, 39.6). `N` opens the new-ticket form
 * (Req 46.8). The table is wider than the panel and scrolls sideways inside its own frame.
 */
export function TicketList({
  client, snapshot, status, offline, lastUpdateMs, api: apiProp, config: configProp, detailApi, volumeApi, now,
}: TicketListProps) {
  const api = useMemo(() => apiProp ?? defaultTicketApi(), [apiProp]);
  const loaded = useTicketConfig();
  const config = configProp ?? loaded.load;
  const reload = loaded.reload;
  const labels = useMemo(() => reasonLabels(config.status === "ready" ? config.config : null), [config]);
  const rows = useMemo(
    () => sortByBatchTimeDesc(buildTicketRows(snapshot.tickets, snapshot.pours, snapshot.demurrage, labels)),
    [snapshot.tickets, snapshot.pours, snapshot.demurrage, labels],
  );
  const undelivered = useMemo(() => undeliveredRows(rows), [rows]);

  const [form, setForm] = useState<FormState>({ open: false });
  const [cancelTarget, setCancelTarget] = useState<TicketListRow | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [detailId, setDetailId] = useState<number | null>(null);
  const detailFocus = useRef<HTMLElement | null>(null);

  const openDetail = useCallback((row: TicketListRow, opener: HTMLElement) => {
    detailFocus.current = opener;
    setDetailId(row.ticketId);
  }, []);

  const openNew = useCallback((opener?: HTMLElement | null) => {
    returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setForm({ open: true, editing: null, openedMs: Date.now() });
  }, []);

  // `N` opens the form, as `/` focuses the fleet filter. The global handler of task 20.13 calls `openTicketForm()`.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (!isNewTicketShortcut({
        key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey,
        targetTag: t?.tagName, targetEditable: !!t?.isContentEditable,
        dialogOpen: document.querySelector('[role="dialog"]') !== null,
      })) return;
      e.preventDefault();
      openNew();
    };
    document.addEventListener("keydown", onKey);
    const off = onOpenTicketForm(() => openNew());
    return () => {
      document.removeEventListener("keydown", onKey);
      off();
    };
  }, [openNew]);

  const run = useCallback(async (row: TicketListRow, action: TicketRowAction, opener: HTMLElement | null) => {
    if (action === "edit") {
      returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setForm({ open: true, editing: row, openedMs: Date.now() });
      return;
    }
    if (action === "cancel") {
      returnFocus.current = opener ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      setCancelTarget(row);
      return;
    }
    setBusyId(row.ticketId);
    setNotice(null);
    const res: ApiResult<unknown> = action === "resend"
      ? await api.resendTicket(row.ticketId)
      : await api.setTicketStatus(row.ticketId, action === "arrived" ? "ARRIVED/POURING" : "COMPLETED");
    setBusyId(null);
    if (!res.ok) setNotice(ticketActionFailed(row.ticketId, res.message));
  }, [api]);

  const confirmCancel = useCallback(async () => {
    const row = cancelTarget;
    if (!row) return;
    setCancelTarget(null);
    setBusyId(row.ticketId);
    setNotice(null);
    const res = await api.cancelTicket(row.ticketId);
    setBusyId(null);
    if (!res.ok) setNotice(ticketActionFailed(row.ticketId, res.message));
  }, [api, cancelTarget]);

  const columns = useMemo(() => buildColumns(busyId, (r, a, o) => void run(r, a, o), openDetail), [busyId, run, openDetail]);

  const newButton = (
    <Button className={styles["head-button"]} aria-keyshortcuts="N" onClick={(e) => openNew(e.currentTarget)}>
      {L.newTicket}
    </Button>
  );

  return (
    <>
      <Panel panel="tickets" status={panelStatusFor(status, rows.length > 0)} offline={offline} lastUpdateMs={lastUpdateMs} actions={newButton}>
        <div className={styles.root}>
          {undelivered.length > 0 ? (
            <ul className={styles.alerts} aria-label={L.alertGroup}>
              {undelivered.map((r) => (
                <li key={r.ticketId} className={styles.alert}>
                  <Icon id="delivery-undelivered" size="sm" />
                  <span className={styles["alert-text"]}>{ticketUndeliveredLine(r.ticketId, r.callSign, r.attempts)}</span>
                  <Button
                    className={styles["row-button"]}
                    aria-label={L.resendFor(r.ticketId)}
                    disabled={busyId === r.ticketId}
                    onClick={(e) => void run(r, "resend", e.currentTarget)}
                  >
                    {L.resend}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          {notice ? (
            <p className={styles.notice} role="alert"><Icon id="severity-critical" size="sm" /><span>{notice}</span></p>
          ) : null}
          <div className={styles.list} data-wide="tickets">
            <DataTable
              label={L.table}
              columns={columns}
              rows={rows}
              getRowId={(r) => String(r.ticketId)}
              initialSort={{ id: "batch", desc: true }}
            />
          </div>
        </div>
      </Panel>
      <TicketForm
        open={form.open}
        onOpenChange={(open) => { if (!open) setForm({ open: false }); }}
        editing={form.open ? form.editing : null}
        config={config}
        onRetryConfig={configProp ? undefined : reload}
        api={api}
        nowMs={form.open ? form.openedMs : 0}
        onSaved={() => setForm({ open: false })}
        returnFocusTo={returnFocus}
      />
      <TicketDetail
        ticketId={detailId}
        source={client}
        config={config}
        api={detailApi}
        volumeApi={volumeApi}
        now={now}
        onClose={() => setDetailId(null)}
        returnFocusTo={detailFocus}
      />
      <Dialog
        open={cancelTarget !== null}
        onOpenChange={(open) => { if (!open) setCancelTarget(null); }}
        title={L.cancelTitle}
        description={cancelTarget ? L.cancelDescription(cancelTarget.ticketId, cancelTarget.customer, cancelTarget.callSign) : undefined}
        returnFocusTo={returnFocus}
        footer={(
          <>
            <Button onClick={() => setCancelTarget(null)}>{L.cancelKeep}</Button>
            <Button variant="danger" onClick={() => void confirmCancel()}>{L.cancelConfirm}</Button>
          </>
        )}
      />
    </>
  );
}
