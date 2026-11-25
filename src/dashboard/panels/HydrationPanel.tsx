"use client";

import { useMemo } from "react";
import { formatLocalTime } from "../../copy/format";
import { hydrationLabels } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { PanelState } from "../../ui/PanelState";
import { SeverityBadge } from "../../ui/SeverityBadge";
import type { PanelSlotProps } from "../console/slots";
import { buildHydrationRows, formatRemaining, minuteOf, type HydrationRow } from "./hydration-model";
import { tabViewFor } from "./panel-view";
import styles from "./LogTab.module.css";

const COLUMNS: readonly DataTableColumn<HydrationRow>[] = [
  { id: "callSign", header: hydrationLabels.callSign, kind: "code", value: (r) => r.callSign, weight: 1 },
  {
    id: "remaining", header: hydrationLabels.remaining, kind: "number", value: (r) => r.remainingMin,
    render: (r) => formatRemaining(r.remainingMin), weight: 1.2,
  },
  { id: "expires", header: hydrationLabels.expires, kind: "time", value: (r) => r.expiresMs, render: (r) => formatLocalTime(r.expiresMs), weight: 1.2 },
  { id: "ticket", header: hydrationLabels.ticket, kind: "code", value: (r) => r.ticketId, weight: 0.9 },
  {
    id: "state", header: hydrationLabels.state, kind: "text", value: (r) => r.severity ?? "", weight: 1.4,
    // Text and shape as well as colour (Req 44.1). A timer inside its warning threshold is a WARNING, an expired one CRITICAL.
    render: (r) => (r.severity ? <SeverityBadge severity={r.severity} /> : hydrationLabels.ok),
  },
];

/**
 * `HYDRATION` tab of the logs panel: remaining time of every active ready-mix load, from `expires_at`. The remaining
 * time is computed from the clock rounded down to the minute, so the figures change once a minute (Req 11.2, 11.6).
 */
export function HydrationPanel({ snapshot, status, offline, lastUpdateMs, nowMs }: PanelSlotProps) {
  const minute = minuteOf(nowMs);
  const rows = useMemo(() => buildHydrationRows(snapshot.hydration, minute), [snapshot.hydration, minute]);
  const view = tabViewFor(status, offline, rows.length > 0);
  if (view.state) return <PanelState panel="logs" tab="HYDRATION" state={view.state} lastUpdateMs={lastUpdateMs} />;
  return (
    <div className={styles.root}>
      {view.offlineLine ? <PanelState panel="logs" tab="HYDRATION" state="offline" lastUpdateMs={lastUpdateMs} /> : null}
      <div className={styles.list} data-wide="hydration">
        <DataTable label={hydrationLabels.table} columns={COLUMNS} rows={rows} getRowId={(r) => r.callSign} />
      </div>
    </div>
  );
}
