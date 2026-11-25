"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { formatLocalTime } from "../../copy/format";
import { returnedLabels as L } from "../../copy/terms";
import type { Wire } from "../../server/sync/messages";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { PanelState } from "../../ui/PanelState";
import { StatusBadge } from "../../ui/StatusBadge";
import type { PanelSlotProps } from "../console/slots";
import { defaultReturnedApi, type ReturnedApi } from "./api";
import { DispositionDialog } from "./DispositionDialog";
import { tabViewFor } from "./panel-view";
import { quantityParts } from "./quantity";
import { buildReturnedRows, type ReturnedRow } from "./returned-model";
import { reasonLabels } from "./ticket-config";
import { useTicketConfig } from "./use-ticket-config";
import styles from "./ReturnedConcretePanel.module.css";

export interface ReturnedConcretePanelProps extends PanelSlotProps {
  /** REST calls. Tests pass a fake. */
  api?: ReturnedApi;
}

const volume = (tenths: number) => {
  const p = quantityParts(tenths, "m³");
  return <Num value={p.value} unit={p.unit} />;
};

/**
 * `RETURNED` tab of the logs panel: the Returned Concrete Records with the Ticket ID, plant code, volume, Return Reason
 * Code, return time and Disposition. `PENDING` records are listed first, with a badge (icon and text) and a warning edge.
 * SET and CHANGE open the Disposition dialog (Req 37.4, 37.5). Rows follow the `returned` broadcast (Req 37.8). The shell
 * owns the logs `Panel`, so this renders its own states (Req 46.9, 46.10, 46.11).
 */
export function ReturnedConcretePanel({ snapshot, status, offline, lastUpdateMs, api: apiProp }: ReturnedConcretePanelProps) {
  const api = useMemo(() => apiProp ?? defaultReturnedApi(), [apiProp]);
  const { load } = useTicketConfig();
  const labels = useMemo(() => reasonLabels(load.status === "ready" ? load.config : null), [load]);
  // Dispositions the server confirmed, kept until the broadcast of the same change arrives.
  const [overrides, setOverrides] = useState<ReadonlyMap<number, Wire>>(new Map());
  const rows = useMemo(
    () => buildReturnedRows(snapshot.returnedConcrete, labels, overrides),
    [snapshot.returnedConcrete, labels, overrides],
  );
  const [targetId, setTargetId] = useState<number | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  const columns = useMemo<readonly DataTableColumn<ReturnedRow>[]>(() => [
    { id: "ticket", header: L.ticket, kind: "code", value: (r) => r.ticketId, weight: 0.9 },
    {
      id: "disposition", header: L.disposition, kind: "text", value: (r) => r.disposition, sortable: false, weight: 3.2,
      render: (r) => (
        <span className={styles.disposition}>
          {r.disposition === "PENDING" ? (
            <StatusBadge status="PENDING" label={L.pending} />
          ) : (
            <span className={styles.settled}><Icon id="check" size="sm" />{r.disposition}</span>
          )}
          <Button
            className={styles.action}
            aria-label={`${r.disposition === "PENDING" ? L.set : L.change} disposition of ticket ${r.ticketId}`}
            onClick={(e) => {
              returnFocus.current = e.currentTarget;
              setTargetId(r.id);
            }}
          >
            {r.disposition === "PENDING" ? L.set : L.change}
          </Button>
        </span>
      ),
    },
    { id: "plant", header: L.plant, kind: "code", value: (r) => r.plantCode, weight: 2 },
    { id: "volume", header: L.volume, kind: "number", value: (r) => r.volumeTenths, render: (r) => volume(r.volumeTenths), weight: 1.1 },
    { id: "reason", header: L.reason, kind: "text", value: (r) => r.reason ?? L.noReason, weight: 1.7 },
    { id: "returned", header: L.returnedAt, kind: "time", value: (r) => r.returnedMs, render: (r) => (r.returnedMs === null ? "" : formatLocalTime(r.returnedMs)), weight: 1.1 },
  ], []);

  const target = rows.find((r) => r.id === targetId) ?? null;
  const close = useCallback(() => setTargetId(null), []);
  const onApplied = useCallback((record: Wire) => {
    const id = typeof record.id === "number" ? record.id : null;
    if (id !== null) setOverrides((m) => new Map(m).set(id, record));
    setTargetId(null);
  }, []);

  const view = tabViewFor(status, offline, rows.length > 0);
  if (view.state) return <PanelState panel="logs" tab="RETURNED" state={view.state} lastUpdateMs={lastUpdateMs} />;

  return (
    <div className={styles.root}>
      {view.offlineLine ? <PanelState panel="logs" tab="RETURNED" state="offline" lastUpdateMs={lastUpdateMs} /> : null}
      <div className={styles.list}>
        <DataTable
          label={L.table}
          columns={columns}
          rows={rows}
          getRowId={(r) => String(r.id)}
          rowTone={(r) => (r.disposition === "PENDING" ? "attention" : undefined)}
        />
      </div>
      <DispositionDialog row={target} api={api} onApplied={onApplied} onClose={close} returnFocusTo={returnFocus} />
    </div>
  );
}
