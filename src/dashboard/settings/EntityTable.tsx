"use client";
// Table of the entries of a table part: Vehicle Classes, Call Signs, Sites and Return Reasons (ghostlink-admin-maps Req
// 5.3, 5.12, 6.1, 6.3, 7.1, 7.3, 10.3, 10.8). It is the shared `DataTable` (32 px rows at most, sortable, keyboard grid) with
// one column per descriptor field, a status column where the part retires entries, and the row actions. Enter on a row
// opens Edit. Remove shows only on an entry that nothing refers to, and Retire gives way to Restore on a retired entry.
import { useMemo } from "react";
import { formatCode } from "../../copy/format";
import { ENTITY_NOUN, formLabels as F } from "../../copy/settings-forms";
import { PART_COPY } from "../../copy/settings-parts";
import { Button } from "../../ui/Button";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { cellText, reasonCodeText, rowActions, sumCounts, type EntityRow, type RowAction, type TablePartId } from "./entity-model";
import { fieldLabel, type ClassKinds, type PartDescriptor } from "./parts";
import styles from "./EntityTable.module.css";

export interface EntityTableProps {
  part: PartDescriptor;
  rows: readonly EntityRow[];
  /** Kind of each vehicle class, for the unit of a call sign nominal volume (haul-cubic-yards Req 8.10). */
  classKinds?: ClassKinds;
  onAction: (action: RowAction, row: EntityRow, opener: HTMLElement) => void;
}

const VERB: Record<RowAction, string> = {
  edit: F.edit, remove: F.remove, retire: F.retire, restore: F.restore,
};

/** The number the References column shows: the rows that refer to the entry. A vehicle class counts its call signs. */
export function referenceCount(part: TablePartId, row: EntityRow): number | null {
  if (part === "sites") return null;
  if (part === "vehicleClasses") return row.refs?.cfg_call_signs ?? 0;
  return sumCounts(row.refs);
}

export function EntityTable({ part, rows, classKinds, onAction }: EntityTableProps) {
  const id = part.id as TablePartId;
  const noun = ENTITY_NOUN[id].one;
  const retires = part.actions?.includes("retire") === true;
  const copy = PART_COPY[part.id];

  const columns = useMemo<DataTableColumn<EntityRow>[]>(() => {
    const cols: DataTableColumn<EntityRow>[] = [
      {
        id: part.identity!.key,
        header: (copy.identityLabel ?? F.keyField).toUpperCase(),
        kind: id === "returnReasons" ? "number" : "code",
        value: (r) => (id === "returnReasons" ? Number(r.key) : r.key),
        render: (r) => (id === "returnReasons" ? reasonCodeText(r.key) : formatCode(r.key)),
        weight: 1.4,
      },
    ];
    for (const f of part.fields) {
      cols.push({
        id: f.key,
        header: fieldLabel(part.id, f.key).toUpperCase(),
        kind: f.input === "number" ? "number" : f.key === "vehicleClass" || f.key === "kind" ? "code" : "text",
        value: (r) => (f.input === "number" ? (typeof r.values[f.key] === "number" ? (r.values[f.key] as number) : null) : String(r.values[f.key] ?? "")),
        render: (r) => (f.input === "number" ? cellText(f, r.values[f.key], r.values, classKinds) : String(r.values[f.key] ?? "")),
        weight: f.key === "name" || f.key === "label" ? 2 : 1,
      });
    }
    if (retires) {
      cols.push({
        id: "status",
        header: F.status,
        kind: "text",
        value: (r) => (r.retired ? F.statusRetired : F.statusActive),
        weight: 0.9,
      });
    }
    if (id !== "sites") {
      cols.push({
        id: "references",
        header: id === "vehicleClasses" ? "CALL SIGNS" : "REFERENCES",
        kind: "number",
        value: (r) => referenceCount(id, r),
        render: (r) => String(referenceCount(id, r) ?? ""),
        weight: 0.9,
      });
    }
    cols.push({
      id: "actions",
      header: F.actions,
      kind: "text",
      sortable: false,
      value: () => "",
      render: (r) => (
        <span className={styles.actions}>
          {rowActions(part, r).map((a) => (
            <Button
              key={a}
              className={styles["row-action"]}
              data-action={a}
              aria-label={`${VERB[a]} ${noun} ${r.key}`}
              onClick={(e) => onAction(a, r, e.currentTarget)}
            >
              {VERB[a]}
            </Button>
          ))}
        </span>
      ),
      weight: 2.2,
    });
    return cols;
  }, [part, id, noun, retires, copy.identityLabel, classKinds, onAction]);

  return (
    <div className={styles.table} data-part="entity-table" data-entity={part.id}>
      <DataTable
        label={copy.label}
        columns={columns}
        rows={rows}
        getRowId={(r) => r.key}
        onActivate={(r) => {
          // Enter on a row opens Edit. The row holds focus, so focus returns to it when the dialog closes.
          const opener = document.activeElement;
          if (opener instanceof HTMLElement && rowActions(part, r).includes("edit")) onAction("edit", r, opener);
        }}
        initialSort={{ id: part.identity!.key }}
      />
    </div>
  );
}
