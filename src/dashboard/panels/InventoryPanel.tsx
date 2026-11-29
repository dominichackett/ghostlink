"use client";

import { inventoryLabels } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import { Panel } from "../../ui/Panel";
import type { AggregateName, InventoryRow, StockCell } from "./inventory-model";
import { panelStatusFor, type SlotStatus } from "./panel-view";
import { quantityParts } from "./quantity";
import type { ReactNode } from "react";
import styles from "./InventoryPanel.module.css";

export interface InventoryPanelProps {
  rows: readonly InventoryRow[];
  status: SlotStatus;
  offline: boolean;
  lastUpdateMs: number | null;
  /** Action of the error state, for example a retry button for a configuration that did not load. */
  stateAction?: ReactNode;
}

function Level({ cell }: { cell: StockCell | null }) {
  if (cell === null) return <span className={styles.none}>{inventoryLabels.noLevel}</span>;
  const p = quantityParts(cell.levelTenths, "yd³");
  // A low level is marked by an icon and the word LOW as well as by colour (Req 44.1, 8.4).
  return (
    <span className={styles.level} data-low={cell.low || undefined}>
      {cell.low ? (
        <span className={styles.low}>
          <Icon id="severity-warning" size="sm" />
          <span>{inventoryLabels.low}</span>
        </span>
      ) : null}
      <Num value={p.value} unit={p.unit} />
    </span>
  );
}

const level = (name: AggregateName) => (r: InventoryRow) => r[name]?.levelTenths ?? null;

const COLUMNS: readonly DataTableColumn<InventoryRow>[] = [
  { id: "plant", header: inventoryLabels.plant, kind: "text", value: (r) => r.plantName, weight: 1.43 },
  {
    id: "quartzite", header: inventoryLabels.quartzite, kind: "number", value: level("QUARTZITE"), weight: 1.485,
    render: (r) => <Level cell={r.QUARTZITE} />,
  },
  {
    id: "limestone", header: inventoryLabels.limestone, kind: "number", value: level("LIMESTONE"), weight: 1.485,
    render: (r) => <Level cell={r.LIMESTONE} />,
  },
];

/** Per-plant quartzite and limestone levels, in yd³, with the low-stock mark (Req 8.2, 8.3, 8.4). */
export function InventoryPanel({ rows, status, offline, lastUpdateMs, stateAction }: InventoryPanelProps) {
  return (
    <Panel panel="inventory" status={panelStatusFor(status, rows.length > 0)} offline={offline} lastUpdateMs={lastUpdateMs} stateAction={stateAction}>
      <DataTable label={inventoryLabels.table} columns={COLUMNS} rows={rows} getRowId={(r) => r.plantCode} />
    </Panel>
  );
}
