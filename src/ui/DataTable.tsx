"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  createSortedRowModel, flexRender, rowSortingFeature, sortFns, tableFeatures, useTable,
  type ColumnDef, type RowData, type SortingState,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { scale } from "../design/tokens";
import { formatCode } from "../copy/format";
import { Icon } from "./icons/Icon";
import { cx } from "./cx";
import styles from "./DataTable.module.css";

/** Column kind decides alignment and type. A `number` column is right-aligned by the component (Req 43.6). */
export type DataTableKind = "number" | "text" | "code" | "time";

export interface DataTableColumn<T extends RowData> {
  id: string;
  /** Header text. Shown as given, so pass the caps label. */
  header: string;
  kind: DataTableKind;
  /** Sort value and default cell text. */
  value: (row: T) => string | number | null | undefined;
  /** Custom cell content. Alignment still comes from `kind`. */
  render?: (row: T) => ReactNode;
  /** Defaults to true. */
  sortable?: boolean;
  /** Relative width, in `fr` units. Defaults to 1. */
  weight?: number;
}

export interface DataTableProps<T extends RowData> {
  /** Accessible name of the grid, for example `Fleet`. */
  label: string;
  columns: readonly DataTableColumn<T>[];
  rows: readonly T[];
  getRowId: (row: T) => string;
  selectedId?: string | null;
  onSelect?: (row: T) => void;
  /** Called on `Enter` for the active row. */
  onActivate?: (row: T) => void;
  initialSort?: { id: string; desc?: boolean };
  /**
   * Marks a row that needs attention: a warning edge and a raised background. The row also carries `data-tone`, and the
   * caller must show the reason in text in a cell, because colour alone does not convey it.
   */
  rowTone?: (row: T) => "attention" | undefined;
  /** Rows rendered before the first measurement, so server output and tests show rows. */
  initialVisibleRows?: number;
  className?: string;
}

const ROW_HEIGHT = scale.size.rowCompact;
const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel(), sortFns });

/** Sets a CSS custom property from a ref, because inline `style` is not allowed (Req 41.3). */
function setVar(el: HTMLElement | null, name: string, value: string): void {
  if (el) el.style.setProperty(name, value);
}

function cellText(v: string | number | null | undefined, kind: DataTableKind): string {
  if (v == null) return "";
  const s = String(v);
  return kind === "code" ? formatCode(s) : s;
}

/** Dense sortable, virtualised keyboard grid (Req 43.6, 46.4, 49.2). */
export function DataTable<T extends RowData>({
  label, columns, rows, getRowId, selectedId = null, onSelect, onActivate, initialSort, rowTone,
  initialVisibleRows = 24, className,
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>(
    initialSort ? [{ id: initialSort.id, desc: initialSort.desc ?? false }] : [],
  );
  const [active, setActive] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const focusPending = useRef(false);

  const columnDefs = useMemo<ColumnDef<typeof features, T>[]>(
    () =>
      columns.map((c) => ({
        id: c.id,
        accessorFn: (row: T) => c.value(row) ?? "",
        header: c.header,
        enableSorting: c.sortable ?? true,
        sortFn: c.kind === "number" ? "basic" : "text",
      })),
    [columns],
  );

  const table = useTable({
    features,
    columns: columnDefs,
    data: rows as T[],
    getRowId: (row) => getRowId(row),
    state: { sorting },
    onSortingChange: setSorting,
  });

  const sortedRows = table.getRowModel().rows;
  const count = sortedRows.length;
  const gridCols = columns.map((c) => `${c.weight ?? 1}fr`).join(" ");

  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect: { width: 0, height: initialVisibleRows * ROW_HEIGHT },
  });
  const items = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();

  const activeIndex = Math.min(active, Math.max(count - 1, 0));

  const moveTo = useCallback(
    (index: number) => {
      if (count === 0) return;
      const next = Math.max(0, Math.min(count - 1, index));
      focusPending.current = true;
      setActive(next);
      virtualizer.scrollToIndex(next);
    },
    [count, virtualizer],
  );

  // Focus follows the roving tabindex after a keyboard move, once the row is rendered.
  useEffect(() => {
    if (!focusPending.current) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    if (el) {
      focusPending.current = false;
      el.focus();
    }
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // A menu or dialog opened from a cell renders in a portal, but its key events still bubble through React.
    if (!e.currentTarget.contains(e.target as Node)) return;
    if ((e.target as HTMLElement).closest("button") && e.key === "Enter") return;
    switch (e.key) {
      case "ArrowDown": moveTo(activeIndex + 1); break;
      case "ArrowUp": moveTo(activeIndex - 1); break;
      case "Home": moveTo(0); break;
      case "End": moveTo(count - 1); break;
      case "Enter": {
        const row = sortedRows[activeIndex];
        if (!row) return;
        onSelect?.(row.original);
        onActivate?.(row.original);
        break;
      }
      default: return;
    }
    e.preventDefault();
  };

  return (
    <div
      className={cx(styles.table, className)}
      role="grid"
      aria-label={label}
      aria-rowcount={count + 1}
      aria-colcount={columns.length}
      onKeyDown={onKeyDown}
    >
      <div className={styles.scroll} ref={scrollRef}>
        <div className={styles.header} role="row" ref={(el) => setVar(el, "--cols", gridCols)}>
          {table.getHeaderGroups()[0]?.headers.map((header) => {
            const col = columns.find((c) => c.id === header.column.id)!;
            const dir = header.column.getIsSorted();
            const sortable = header.column.getCanSort();
            return (
              <div
                key={header.id}
                role="columnheader"
                className={styles["head-cell"]}
                data-kind={col.kind}
                aria-sort={sortable ? (dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none") : undefined}
              >
                {sortable ? (
                  <button type="button" className={styles["sort-button"]} onClick={header.column.getToggleSortingHandler()}>
                    <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                    <span className={styles.chevron} aria-hidden="true">
                      {dir ? <Icon id={dir === "asc" ? "chevron-up" : "chevron-down"} size="sm" /> : null}
                    </span>
                  </button>
                ) : (
                  <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                )}
              </div>
            );
          })}
        </div>
        <div className={styles.body} ref={(el) => { bodyRef.current = el; setVar(el, "--total", `${total}px`); }}>
          {items.map((item) => {
            const row = sortedRows[item.index];
            if (!row) return null;
            const id = row.id;
            const selected = id === selectedId;
            return (
              <div
                key={id}
                role="row"
                className={styles.row}
                data-index={item.index}
                data-selected={selected ? "true" : undefined}
                data-tone={rowTone?.(row.original)}
                aria-selected={selected}
                aria-rowindex={item.index + 2}
                tabIndex={item.index === activeIndex ? 0 : -1}
                ref={(el) => {
                  setVar(el, "--cols", gridCols);
                  setVar(el, "--row-y", `${item.start}px`);
                }}
                onFocus={() => setActive(item.index)}
                onClick={() => {
                  setActive(item.index);
                  onSelect?.(row.original);
                }}
              >
                {columns.map((c) => (
                  <div key={c.id} role="gridcell" className={styles.cell} data-kind={c.kind}>
                    {c.render ? c.render(row.original) : cellText(c.value(row.original), c.kind)}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
