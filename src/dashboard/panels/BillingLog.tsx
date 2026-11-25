"use client";

import { useMemo } from "react";
import { formatLocalTime, formatMoney } from "../../copy/format";
import { billingLabels } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Num } from "../../ui/Num";
import { PanelState } from "../../ui/PanelState";
import type { PanelSlotProps } from "../console/slots";
import { buildBillingRows, formatWait, type BillingRow } from "./billing-model";
import { tabViewFor } from "./panel-view";
import styles from "./LogTab.module.css";

const COLUMNS: readonly DataTableColumn<BillingRow>[] = [
  { id: "time", header: billingLabels.time, kind: "time", value: (r) => r.atMs, render: (r) => (r.atMs === null ? "" : formatLocalTime(r.atMs)), weight: 1.1 },
  { id: "type", header: billingLabels.type, kind: "code", value: (r) => (r.kind === "SITE" ? billingLabels.siteKind : billingLabels.loading), weight: 0.9 },
  { id: "callSign", header: billingLabels.callSign, kind: "code", value: (r) => r.callSign, weight: 1 },
  { id: "site", header: billingLabels.site, kind: "text", value: (r) => r.site, weight: 2 },
  { id: "ticket", header: billingLabels.ticket, kind: "code", value: (r) => r.ticketId, weight: 0.9 },
  { id: "free", header: billingLabels.free, kind: "number", value: (r) => r.freeMinutes, render: (r) => <Num value={r.freeMinutes} unit="min" />, weight: 1.1 },
  { id: "wait", header: billingLabels.wait, kind: "number", value: (r) => r.waitSeconds, render: (r) => <Num value={formatWait(r.waitSeconds)} />, weight: 1.3 },
  { id: "excess", header: billingLabels.excess, kind: "number", value: (r) => r.excessMinutes, render: (r) => <Num value={r.excessMinutes} unit="min" />, weight: 1 },
  { id: "charge", header: billingLabels.charge, kind: "number", value: (r) => r.chargeCents, render: (r) => <Num value={formatMoney(r.chargeCents)} />, weight: 1.2 },
];

/**
 * `BILLING` tab of the logs panel: loading demurrage with its loading site, and Site Demurrage with the Ticket ID, the
 * job site name, the Site Free Time, the On-Site Wait, the excess minutes and the charge. A row with no charge is hidden
 * (Req 9.5, 9.8, 39.6). The shell owns the logs `Panel`, so this renders its own states (Req 46.9, 46.10, 46.11).
 */
export function BillingLog({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  const rows = useMemo(() => buildBillingRows(snapshot.demurrage), [snapshot.demurrage]);
  const view = tabViewFor(status, offline, rows.length > 0);
  if (view.state) return <PanelState panel="logs" tab="BILLING" state={view.state} lastUpdateMs={lastUpdateMs} />;
  return (
    <div className={styles.root}>
      {view.offlineLine ? <PanelState panel="logs" tab="BILLING" state="offline" lastUpdateMs={lastUpdateMs} /> : null}
      <div className={styles.list} data-wide="billing">
        <DataTable label={billingLabels.table} columns={COLUMNS} rows={rows} getRowId={(r) => r.key} />
      </div>
    </div>
  );
}
