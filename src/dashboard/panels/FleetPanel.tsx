"use client";

import { useCallback, useId, useMemo, useState, type ReactNode } from "react";
import { formatLocalTime } from "../../copy/format";
import type { UiConfig } from "../../../config/config-schema";
import { fleetLabels, fleetNoMatchMessage, statusLabelDisplay } from "../../copy/terms";
import type { LoadStatusName } from "../../design/status";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Num } from "../../ui/Num";
import { Panel, type PanelStatus } from "../../ui/Panel";
import { StatusBadge } from "../../ui/StatusBadge";
import { TextInput } from "../../ui/TextInput";
import { buildFleetRows, filterFleet, loadParts, type FleetRow } from "./fleet-model";
import { panelStatusFor, type SlotStatus } from "./panel-view";
import styles from "./FleetPanel.module.css";

export interface FleetPanelProps {
  rows: readonly FleetRow[];
  status: SlotStatus;
  offline: boolean;
  lastUpdateMs: number | null;
  /** Status labels of the active configuration (Req 13.7, 13.15). */
  ui: Pick<UiConfig, "statusLabels">;
  /** Filter text. Without it the panel keeps its own. */
  initialFilter?: string;
  /** Action of the error state, for example a retry button for a configuration that did not load. */
  stateAction?: ReactNode;
}

function columnsFor(labelOf: (s: LoadStatusName) => string): readonly DataTableColumn<FleetRow>[] {
  return [
  { id: "callSign", header: fleetLabels.callSign, kind: "code", value: (r) => r.callSign, weight: 1 },
  {
    id: "status", header: fleetLabels.status, kind: "code", weight: 2.2,
    // The sort value is the urgency rank then the call sign, so sorting by status keeps the default order.
    value: (r) => `${String(r.urgency).padStart(2, "0")}-${r.callSign}`,
    render: (r) => (r.noContact
      ? <StatusBadge status="NO_CONTACT" />
      : r.status
        ? <StatusBadge status={r.status} label={labelOf(r.status)} />
        : <span className={styles.none}>{fleetLabels.noStatus}</span>),
  },
  { id: "lastSeen", header: fleetLabels.lastSeen, kind: "time", value: (r) => r.lastSeenMs, render: (r) => (r.lastSeenMs === null ? "" : formatLocalTime(r.lastSeenMs)), weight: 1.1 },
  {
    id: "age", header: fleetLabels.age, kind: "number", value: (r) => r.ageMin, weight: 0.9,
    render: (r) => (r.ageMin === null ? null : <Num value={r.ageMin} unit="min" />),
  },
  {
    id: "load", header: fleetLabels.load, kind: "number", value: (r) => r.loadTenths, weight: 1,
    render: (r) => {
      const p = loadParts(r);
      return p ? <Num value={p.value} unit={p.unit} /> : null;
    },
  },
  ];
}

/**
 * Fleet table: colour-coded load status with icon and configured label, last-seen time and the dashed `NO CONTACT`
 * badge (Req 6.3, 28.8, 28.9, 44.2, 46.4). The console shortcut handler focuses the filter on `/` (Req 46.8).
 */
export function FleetPanel({ rows, status, offline, lastUpdateMs, ui, initialFilter = "", stateAction }: FleetPanelProps) {
  const [query, setQuery] = useState(initialFilter);
  const filterId = useId();
  const labelOf = useCallback((s: LoadStatusName): string => statusLabelDisplay(s, ui), [ui]);
  const columns = useMemo(() => columnsFor(labelOf), [labelOf]);
  const shown = useMemo(() => filterFleet(rows, query, labelOf), [rows, query, labelOf]);

  const panelStatus: PanelStatus = panelStatusFor(status, rows.length > 0);
  const filter = (
    <span className={styles.filter} data-focus-target="fleet-filter">
      <label className={styles["filter-label"]} htmlFor={filterId}>{fleetLabels.filterLabel}</label>
      <TextInput
        id={filterId}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        autoComplete="off"
      />
    </span>
  );

  return (
    <Panel panel="fleet" status={panelStatus} offline={offline} lastUpdateMs={lastUpdateMs} actions={filter} stateAction={stateAction}>
      {shown.length === 0 ? (
        <p className={styles["no-match"]} role="status">{fleetNoMatchMessage(query.trim())}</p>
      ) : (
        <DataTable label={fleetLabels.table} columns={columns} rows={shown} getRowId={(r) => r.callSign} />
      )}
    </Panel>
  );
}
