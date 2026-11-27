"use client";

import { useState, type ReactNode } from "react";
import { volumeLabels as L } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Num } from "../../ui/Num";
import { Panel } from "../../ui/Panel";
import { Tabs } from "../../ui/primitives/Tabs";
import { panelStatusFor, type SlotStatus } from "./panel-view";
import { quantityParts } from "./quantity";
import type { VolumeView, VolumeViewRow } from "./volume-model";
import styles from "./VolumeSummaryPanel.module.css";

export interface VolumeSummaryPanelProps {
  view: VolumeView;
  status: SlotStatus;
  offline: boolean;
  lastUpdateMs: number | null;
  /** Action of the error state, for example a retry button for a configuration that did not load. */
  stateAction?: ReactNode;
}

type Grouping = "plant" | "customer";

const volume = (tenths: number) => {
  const p = quantityParts(tenths, "m³");
  return <Num value={p.value} unit={p.unit} />;
};

/** The three sums are number columns, so the table right-aligns them with tabular figures (Req 43.6, 39.4). */
function columns(first: string): readonly DataTableColumn<VolumeViewRow>[] {
  return [
    { id: "key", header: first, kind: "text", value: (r) => r.label, weight: 1.5 },
    { id: "ordered", header: L.ordered, kind: "number", value: (r) => r.orderedTenths, render: (r) => volume(r.orderedTenths), weight: 1 },
    { id: "poured", header: L.poured, kind: "number", value: (r) => r.pouredTenths, render: (r) => volume(r.pouredTenths), weight: 1 },
    { id: "returned", header: L.returned, kind: "number", value: (r) => r.returnedTenths, render: (r) => volume(r.returnedTenths), weight: 1 },
  ];
}

const PLANT_COLUMNS = columns(L.plant);
const CUSTOMER_COLUMNS = columns(L.customer);

/**
 * Daily volume summary of the operational day: the sums of the ordered volume, Volume Poured and Volume Returned of the
 * Pour Records completed in the day, per Batching Plant (`UNASSIGNED` when a ticket has none) and per customer name
 * (Req 39.2, 39.3, 39.4). The panel is half the width of the bottom row in the wide profile, which fits one table of four
 * columns, so a PLANT and CUSTOMER tab group switches between the two tables and each uses the whole panel.
 */
export function VolumeSummaryPanel({ view, status, offline, lastUpdateMs, stateAction }: VolumeSummaryPanelProps) {
  const [grouping, setGrouping] = useState<Grouping>("plant");
  return (
    <Panel panel="volumes" status={panelStatusFor(status, view.hasData)} offline={offline} lastUpdateMs={lastUpdateMs} stateAction={stateAction}>
      <div className={styles.root}>
        <Tabs
          label={L.groupTabs}
          value={grouping}
          onValueChange={(id) => setGrouping(id === "customer" ? "customer" : "plant")}
          tabs={[
            {
              id: "plant", label: L.plantTab,
              content: (
                <DataTable
                  label={L.tablePlant} columns={PLANT_COLUMNS} rows={view.byPlant} getRowId={(r) => r.key}
                  initialSort={{ id: "key" }}
                />
              ),
            },
            {
              id: "customer", label: L.customerTab,
              content: (
                <DataTable
                  label={L.tableCustomer} columns={CUSTOMER_COLUMNS} rows={view.byCustomer} getRowId={(r) => r.key}
                  initialSort={{ id: "key" }}
                />
              ),
            },
          ]}
        />
      </div>
    </Panel>
  );
}
