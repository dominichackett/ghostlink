"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { formatLocalTime } from "../../copy/format";
import {
  haulAuditEmpty, haulAuditError, haulAuditHint, haulAuditLoading, haulLabels,
} from "../../copy/terms";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { PanelState } from "../../ui/PanelState";
import type { PanelSlotProps } from "../console/slots";
import { usePanelConfig } from "../config/ConfigProvider";
import { defaultDashboardApi, type DashboardApi } from "./api";
import { tabViewFor } from "./panel-view";
import { quantityParts } from "./quantity";
import { TonnageCorrectionDialog } from "./TonnageCorrectionDialog";
import type { CorrectionTarget } from "./tonnage-correction";
import {
  buildAuditRows, buildTonnageRows, cumulativeByRoute, targetOf, type AuditRow, type RouteTotal, type TonnageRow,
} from "./tonnage-model";
import styles from "./TonnageLog.module.css";

export interface TonnageLogProps extends PanelSlotProps {
  /** REST calls. Tests pass a fake. */
  api?: DashboardApi;
}

const tonnes = (tenths: number) => {
  const p = quantityParts(tenths, "yd³");
  return <Num value={p.value} unit={p.unit} />;
};

const ROUTE_COLUMNS: readonly DataTableColumn<RouteTotal>[] = [
  { id: "route", header: haulLabels.route, kind: "text", value: (r) => r.route, render: (r) => <span title={r.route}>{r.route}</span>, weight: 2.4 },
  { id: "count", header: haulLabels.entries, kind: "number", value: (r) => r.count, weight: 1.1 },
  { id: "total", header: haulLabels.total, kind: "number", value: (r) => r.totalTenths, render: (r) => tonnes(r.totalTenths), weight: 1.4 },
  { id: "estimated", header: haulLabels.estimated, kind: "number", value: (r) => r.estimatedTenths, render: (r) => tonnes(r.estimatedTenths), weight: 1.7 },
];

const AUDIT_COLUMNS: readonly DataTableColumn<AuditRow>[] = [
  { id: "time", header: haulLabels.auditTime, kind: "time", value: (r) => r.atMs, render: (r) => (r.atMs === null ? "" : formatLocalTime(r.atMs)), weight: 1.1 },
  { id: "dispatcher", header: haulLabels.dispatcher, kind: "text", value: (r) => r.dispatcher, weight: 1.6 },
  { id: "old", header: haulLabels.oldVolume, kind: "number", value: (r) => r.oldTenths, render: (r) => tonnes(r.oldTenths), weight: 1 },
  { id: "new", header: haulLabels.newVolume, kind: "number", value: (r) => r.newTenths, render: (r) => tonnes(r.newTenths), weight: 1 },
];

type AuditState =
  | { kind: "none" }
  | { kind: "loading"; id: number }
  | { kind: "error"; id: number; message: string }
  | { kind: "ready"; id: number; rows: AuditRow[] };

/**
 * Haul Volume Audit Entries of one Haul Log entry in ascending time order (Req 30.12, 30.15). It reads again when `stamp`
 * changes, which it does after a correction (the broadcast entry changes its haul volume and its corrected flag).
 */
function useTonnageAudit(api: DashboardApi, entryId: number | null, stamp: string): AuditState {
  const [state, setState] = useState<AuditState>({ kind: "none" });
  useEffect(() => {
    if (entryId === null) {
      setState({ kind: "none" });
      return;
    }
    let live = true;
    setState((s) => (s.kind === "ready" && s.id === entryId ? s : { kind: "loading", id: entryId }));
    void api.tonnageAudit(entryId).then((res) => {
      if (!live) return;
      setState(res.ok
        ? { kind: "ready", id: entryId, rows: buildAuditRows(res.body.audit ?? []) }
        : { kind: "error", id: entryId, message: res.message });
    });
    return () => { live = false; };
  }, [api, entryId, stamp]);
  return state;
}

/**
 * `TONNAGE` tab of the logs panel: cumulative haul volume per source-destination pair with its `ESTIMATED` portion, the
 * entries with their source, Scale Ticket Number and corrected indicator, and the audit entries of the selected entry.
 * `CORRECT` opens the correction dialog (Req 10.3, 10.5, 10.6, 30.4, 30.12).
 */
export function TonnageLog({ snapshot, status, offline, lastUpdateMs, api: apiProp }: TonnageLogProps) {
  const api = useMemo(() => apiProp ?? defaultDashboardApi(), [apiProp]);
  const { config, status: panelStatus, stateAction } = usePanelConfig(status);
  const rows = useMemo(() => (config ? buildTonnageRows(config, snapshot.tonnageToday) : []), [config, snapshot.tonnageToday]);
  const routes = useMemo(() => cumulativeByRoute(rows), [rows]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [target, setTarget] = useState<CorrectionTarget | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [applied, setApplied] = useState(0);

  const selected = rows.find((r) => r.id === selectedId) ?? null;
  const audit = useTonnageAudit(api, selected?.id ?? null, `${selected?.tenths}:${selected?.corrected}:${applied}`);

  const columns = useMemo<readonly DataTableColumn<TonnageRow>[]>(() => [
    { id: "time", header: haulLabels.time, kind: "time", value: (r) => r.tsMs, render: (r) => (r.tsMs === null ? "" : formatLocalTime(r.tsMs)), weight: 1.1 },
    { id: "callSign", header: haulLabels.callSign, kind: "code", value: (r) => r.callSign, weight: 1 },
    { id: "tonnage", header: haulLabels.haulVolume, kind: "number", value: (r) => r.tenths, render: (r) => tonnes(r.tenths), weight: 1.1 },
    { id: "source", header: haulLabels.sourceColumn, kind: "code", value: (r) => r.source ?? haulLabels.noSource, weight: 1.2 },
    { id: "scale", header: haulLabels.loadTicketColumn, kind: "code", value: (r) => r.scaleTicket, weight: 1.3 },
    {
      id: "corrected", header: haulLabels.corrected, kind: "text", value: (r) => (r.corrected ? haulLabels.corrected : ""), weight: 1.3,
      // Text and an icon, so the indicator does not rely on colour (Req 10.5, 44.1).
      render: (r) => (r.corrected ? (
        <span className={styles.corrected}><Icon id="pencil" size="sm" />{haulLabels.corrected}</span>
      ) : null),
    },
    {
      id: "action", header: haulLabels.action, kind: "text", value: () => "", sortable: false, weight: 1.1,
      render: (r) => (
        <Button
          className={styles.action}
          aria-label={`${haulLabels.correct} entry ${r.id} of ${r.callSign}`}
          onClick={(e) => {
            returnFocus.current = e.currentTarget;
            setSelectedId(r.id);
            if (config) setTarget(targetOf(config, r));
          }}
        >
          {haulLabels.correct}
        </Button>
      ),
    },
  ], [config]);

  const close = useCallback(() => setTarget(null), []);
  const onApplied = useCallback(() => {
    setTarget(null);
    setApplied((n) => n + 1);
  }, []);

  const view = tabViewFor(panelStatus, offline, rows.length > 0);
  if (view.state) return <PanelState panel="logs" tab="TONNAGE" state={view.state} lastUpdateMs={lastUpdateMs} action={view.state === "error" ? stateAction : undefined} />;

  return (
    <div className={styles.root}>
      {view.offlineLine ? <PanelState panel="logs" tab="TONNAGE" state="offline" lastUpdateMs={lastUpdateMs} /> : null}
      <div className={styles.routes} data-rows={Math.min(routes.length, 4)}>
        <DataTable label={haulLabels.routes} columns={ROUTE_COLUMNS} rows={routes} getRowId={(r) => r.key} />
      </div>
      <div className={styles.entries}>
        <DataTable
          label={haulLabels.table}
          columns={columns}
          rows={rows}
          getRowId={(r) => String(r.id)}
          selectedId={selectedId === null ? null : String(selectedId)}
          onSelect={(r) => setSelectedId(r.id)}
        />
      </div>
      <section className={styles.audit} aria-label={haulLabels.audit}>
        <AuditView audit={audit} />
      </section>
      <TonnageCorrectionDialog target={target} api={api} onApplied={onApplied} onClose={close} returnFocusTo={returnFocus} />
    </div>
  );
}

function AuditView({ audit }: { audit: AuditState }) {
  switch (audit.kind) {
    case "none":
      return <p className={styles.note}>{haulAuditHint()}</p>;
    case "loading":
      return <p className={styles.note} role="status">{haulAuditLoading(audit.id)}</p>;
    case "error":
      return <p className={styles.note} role="alert">{haulAuditError(audit.id, audit.message)}</p>;
    case "ready":
      return audit.rows.length === 0 ? (
        <p className={styles.note}>{haulAuditEmpty(audit.id)}</p>
      ) : (
        <div className={styles["audit-table"]} data-rows={Math.min(audit.rows.length, 4)}>
          <DataTable label={haulLabels.audit} columns={AUDIT_COLUMNS} rows={audit.rows} getRowId={(r) => String(r.id)} initialSort={{ id: "time" }} />
        </div>
      );
  }
}
